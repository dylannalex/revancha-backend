import { and, asc, desc, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import { Hono } from 'hono';
import type { Database } from '../db/client';
import { matchEvents, matches, matchPlayers, players } from '../db/schema';
import type { AppEnv } from '../env';
import { ApiError, forbidden, notFound } from '../errors';
import { evaluateResults, findGame, type Game, type Result } from '../games';
import { newId } from '../ids';
import {
  diffMatches,
  loadPlayerLinks,
  loadResults,
  type StoredMatch,
  type StoredResult,
  toMatchView,
} from '../matches';
import { type Membership, requireMembership } from '../membership';
import { type MatchDetails, matchDetailsSchema, readBody } from '../validation';
import { z } from 'zod';

const pageSize = 30;

export const matchRoutes = new Hono<AppEnv>();

const evaluate = (game: Game, details: MatchDetails) => {
  const evaluation = evaluateResults(game, details.results);
  if (!evaluation.ok) throw new ApiError(400, evaluation.error);
  if (evaluation.warnings.length > 0 && !details.confirmWarnings) {
    throw new ApiError(422, 'NEEDS_CONFIRMATION', { warnings: evaluation.warnings });
  }
  const { startingPlayerId } = details;
  if (startingPlayerId && !details.results.some((r) => r.playerId === startingPlayerId)) {
    throw new ApiError(400, 'INVALID_STARTING_PLAYER');
  }
  return evaluation.results;
};

const assertSelectable = async (db: Database, groupId: string, playerIds: string[]) => {
  if (playerIds.length === 0) return;
  const selectable = await db
    .select({ id: players.id })
    .from(players)
    .where(
      and(
        inArray(players.id, playerIds),
        eq(players.groupId, groupId),
        eq(players.status, 'active'),
        isNull(players.linkedToPlayerId),
      ),
    );
  if (selectable.length !== playerIds.length) throw new ApiError(400, 'INVALID_PLAYER');
};

const toRows = (matchId: string, results: Result[], storedId: (playerId: string) => string) =>
  results.map((result, position) => ({
    ...result,
    matchId,
    position,
    playerId: storedId(result.playerId),
  }));

const detailColumns = (details: MatchDetails) => ({
  playedOn: details.playedOn,
  durationMinutes: details.durationMinutes ?? null,
  note: details.note || null,
  startingPlayerId: details.startingPlayerId ?? null,
});

const withConflictDetection = async (write: () => Promise<unknown>) => {
  try {
    await write();
  } catch (error) {
    const messages = [error, (error as Error).cause].map(String).join(' ');
    if (messages.includes('match_events.version')) throw new ApiError(409, 'STALE_MATCH');
    throw error;
  }
};

type LoadedMatch = {
  match: StoredMatch;
  me: Membership;
  results: StoredResult[];
  resolve: (playerId: string) => string;
};

const loadMatch = async (db: Database, matchId: string, userId: string): Promise<LoadedMatch> => {
  const [match] = await db.select().from(matches).where(eq(matches.id, matchId));
  if (!match) throw notFound();
  const me = await requireMembership(db, match.groupId, userId);
  const resolve = await loadPlayerLinks(db, match.groupId);
  const results = (await loadResults(db, [match.id], resolve)).get(match.id) ?? [];
  return { match, me, results, resolve };
};

matchRoutes.get('/groups/:groupId/matches', async (c) => {
  const { db } = c.var;
  const { groupId } = await requireMembership(db, c.req.param('groupId'), c.var.user.id);
  const offset = Math.max(0, Math.trunc(Number(c.req.query('offset'))) || 0);
  const wantsDeleted = c.req.query('deleted') === 'true';
  const rows = await db
    .select()
    .from(matches)
    .where(
      and(
        eq(matches.groupId, groupId),
        wantsDeleted ? isNotNull(matches.deletedAt) : isNull(matches.deletedAt),
      ),
    )
    .orderBy(desc(matches.playedOn), desc(matches.createdAt))
    .limit(pageSize + 1)
    .offset(offset);
  const page = rows.slice(0, pageSize);
  const resolve = await loadPlayerLinks(db, groupId);
  const results = await loadResults(db, page.map((match) => match.id), resolve);
  return c.json({
    matches: page.map((match) => toMatchView(match, results.get(match.id) ?? [], resolve)),
    nextOffset: rows.length > pageSize ? offset + pageSize : null,
  });
});

matchRoutes.post('/groups/:groupId/matches', async (c) => {
  const { db } = c.var;
  const me = await requireMembership(db, c.req.param('groupId'), c.var.user.id);
  const details = await readBody(c, matchDetailsSchema.extend({ gameId: z.string() }));
  const game = findGame(details.gameId);
  if (!game) throw new ApiError(400, 'UNKNOWN_GAME');
  const results = evaluate(game, details);
  await assertSelectable(db, me.groupId, results.map((result) => result.playerId));
  const id = newId();
  await db.batch([
    db.insert(matches).values({
      id,
      groupId: me.groupId,
      gameId: game.id,
      createdByPlayerId: me.playerId,
      ...detailColumns(details),
    }),
    db.insert(matchPlayers).values(toRows(id, results, (playerId) => playerId)),
    db.insert(matchEvents).values({
      matchId: id,
      version: 1,
      type: 'created',
      actorPlayerId: me.playerId,
      changes: [],
    }),
  ]);
  return c.json({ id }, 201);
});

matchRoutes.get('/matches/:matchId', async (c) => {
  const { db } = c.var;
  const { match, me, results, resolve } = await loadMatch(
    db,
    c.req.param('matchId'),
    c.var.user.id,
  );
  const events = await db
    .select()
    .from(matchEvents)
    .where(eq(matchEvents.matchId, match.id))
    .orderBy(asc(matchEvents.version));
  const resolveValue = (value: unknown) => (typeof value === 'string' ? resolve(value) : value);
  return c.json({
    ...toMatchView(match, results, resolve),
    canDelete: me.role === 'admin' || match.createdByPlayerId === me.playerId,
    history: events.map((event) => ({
      version: event.version,
      type: event.type,
      actorPlayerId: event.actorPlayerId,
      createdAt: event.createdAt,
      changes: event.changes.map((change) => ({
        ...change,
        ...(change.playerId ? { playerId: resolve(change.playerId) } : {}),
        ...(change.field === 'startingPlayerId'
          ? { from: resolveValue(change.from), to: resolveValue(change.to) }
          : {}),
      })),
    })),
  });
});

matchRoutes.put('/matches/:matchId', async (c) => {
  const { db } = c.var;
  const loaded = await loadMatch(db, c.req.param('matchId'), c.var.user.id);
  const { match, me, resolve } = loaded;
  const details = await readBody(c, matchDetailsSchema.extend({ version: z.number().int() }));
  if (match.deletedAt) throw new ApiError(409, 'MATCH_DELETED');
  if (details.version !== match.version) throw new ApiError(409, 'STALE_MATCH');
  const game = findGame(match.gameId);
  if (!game) throw new ApiError(400, 'UNKNOWN_GAME');
  const results = evaluate(game, details);

  const storedIds = new Map(loaded.results.map((r) => [r.playerId, r.storedPlayerId]));
  const storedId = (playerId: string) => storedIds.get(playerId) ?? playerId;
  const newcomers = results.map((r) => r.playerId).filter((id) => !storedIds.has(id));
  await assertSelectable(db, me.groupId, newcomers);

  const columns = detailColumns(details);
  const changes = diffMatches(toMatchView(match, loaded.results, resolve), { ...columns, results });
  if (changes.length === 0) return c.body(null, 204);
  const version = match.version + 1;
  await withConflictDetection(() =>
    db.batch([
      db.insert(matchEvents).values({
        matchId: match.id,
        version,
        type: 'edited',
        actorPlayerId: me.playerId,
        changes,
      }),
      db
        .update(matches)
        .set({
          ...columns,
          startingPlayerId: columns.startingPlayerId && storedId(columns.startingPlayerId),
          version,
        })
        .where(eq(matches.id, match.id)),
      db.delete(matchPlayers).where(eq(matchPlayers.matchId, match.id)),
      db.insert(matchPlayers).values(toRows(match.id, results, storedId)),
    ]),
  );
  return c.body(null, 204);
});

const setDeleted = async (
  db: Database,
  { match, me }: LoadedMatch,
  type: 'deleted' | 'restored',
) => {
  if (me.role !== 'admin' && match.createdByPlayerId !== me.playerId) throw forbidden();
  const shouldBeDeleted = type === 'deleted';
  if (shouldBeDeleted === (match.deletedAt !== null)) return;
  const version = match.version + 1;
  await withConflictDetection(() =>
    db.batch([
      db
        .insert(matchEvents)
        .values({ matchId: match.id, version, type, actorPlayerId: me.playerId, changes: [] }),
      db
        .update(matches)
        .set({ deletedAt: shouldBeDeleted ? new Date() : null, version })
        .where(eq(matches.id, match.id)),
    ]),
  );
};

matchRoutes.delete('/matches/:matchId', async (c) => {
  const loaded = await loadMatch(c.var.db, c.req.param('matchId'), c.var.user.id);
  await setDeleted(c.var.db, loaded, 'deleted');
  return c.body(null, 204);
});

matchRoutes.post('/matches/:matchId/restore', async (c) => {
  const loaded = await loadMatch(c.var.db, c.req.param('matchId'), c.var.user.id);
  await setDeleted(c.var.db, loaded, 'restored');
  return c.body(null, 204);
});
