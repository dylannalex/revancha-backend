import { asc, eq, inArray } from 'drizzle-orm';
import type { Database } from './db/client';
import { type MatchChange, matchPlayers, matches, players } from './db/schema';
import type { Result } from './games';

export type StoredMatch = typeof matches.$inferSelect;

export type StoredResult = Result & { storedPlayerId: string };

export type MatchView = {
  id: string;
  groupId: string;
  gameId: string;
  playedOn: string;
  durationMinutes: number | null;
  note: string | null;
  startingPlayerId: string | null;
  createdByPlayerId: string;
  createdAt: Date;
  version: number;
  deleted: boolean;
  results: Result[];
};

export const loadPlayerLinks = async (db: Database, groupId: string) => {
  const rows = await db
    .select({ id: players.id, linkedToPlayerId: players.linkedToPlayerId })
    .from(players)
    .where(eq(players.groupId, groupId));
  const links = new Map(rows.map((row) => [row.id, row.linkedToPlayerId ?? row.id]));
  return (playerId: string) => links.get(playerId) ?? playerId;
};

export const loadResults = async (
  db: Database,
  matchIds: string[],
  resolve: (playerId: string) => string,
) => {
  const resultsByMatch = new Map<string, StoredResult[]>(matchIds.map((id) => [id, []]));
  if (matchIds.length === 0) return resultsByMatch;
  const rows = await db
    .select()
    .from(matchPlayers)
    .where(inArray(matchPlayers.matchId, matchIds))
    .orderBy(asc(matchPlayers.position));
  for (const row of rows) {
    resultsByMatch.get(row.matchId)?.push({
      storedPlayerId: row.playerId,
      playerId: resolve(row.playerId),
      score: row.score,
      isWinner: row.isWinner,
      color: row.color,
      breakdown: row.breakdown,
    });
  }
  return resultsByMatch;
};

export const toMatchView = (
  match: StoredMatch,
  results: StoredResult[],
  resolve: (playerId: string) => string,
): MatchView => ({
  id: match.id,
  groupId: match.groupId,
  gameId: match.gameId,
  playedOn: match.playedOn,
  durationMinutes: match.durationMinutes,
  note: match.note,
  startingPlayerId: match.startingPlayerId && resolve(match.startingPlayerId),
  createdByPlayerId: match.createdByPlayerId,
  createdAt: match.createdAt,
  version: match.version,
  deleted: match.deletedAt !== null,
  results: results.map(({ playerId, score, isWinner, color, breakdown }) => ({
    playerId,
    score,
    isWinner,
    color,
    breakdown,
  })),
});

type ComparableMatch = Pick<
  MatchView,
  'playedOn' | 'durationMinutes' | 'note' | 'startingPlayerId'
> & { results: Result[] };

const isSame = (a: unknown, b: unknown) => canonical(a) === canonical(b);

const canonical = (value: unknown): string =>
  value !== null && typeof value === 'object'
    ? JSON.stringify(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
    : JSON.stringify(value ?? null);

export const diffMatches = (before: ComparableMatch, after: ComparableMatch): MatchChange[] => {
  const details = (['playedOn', 'durationMinutes', 'note', 'startingPlayerId'] as const)
    .filter((field) => !isSame(before[field], after[field]))
    .map((field) => ({ field, from: before[field], to: after[field] }));

  const previous = new Map(before.results.map((result) => [result.playerId, result]));
  const next = new Map(after.results.map((result) => [result.playerId, result]));

  const removed = before.results
    .filter(({ playerId }) => !next.has(playerId))
    .map(({ playerId, score }) => ({ field: 'player', playerId, from: score, to: null }));

  const addedOrChanged = after.results.flatMap((result): MatchChange[] => {
    const { playerId } = result;
    const old = previous.get(playerId);
    if (!old) return [{ field: 'player', playerId, from: null, to: result.score }];
    return (['score', 'isWinner', 'color', 'breakdown'] as const)
      .filter((field) => !isSame(old[field], result[field]))
      .map((field) => ({ field, playerId, from: old[field], to: result[field] }));
  });

  return [...details, ...removed, ...addedOrChanged];
};
