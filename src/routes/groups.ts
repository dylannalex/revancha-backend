import { and, asc, eq, isNull, ne, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import { Hono } from 'hono';
import { z } from 'zod';
import type { Database } from '../db/client';
import { claims, friendships, groups, matches, matchPlayers, players, user } from '../db/schema';
import type { AppEnv } from '../env';
import { ApiError, forbidden, notFound } from '../errors';
import { newCode, newId } from '../ids';
import {
  joinGroup,
  type Membership,
  requireAdmin,
  requireMembership,
  whereFriendship,
} from '../membership';
import { groupBy, rank } from '../stats';
import { nameSchema, readBody } from '../validation';

export const groupRoutes = new Hono<AppEnv>();

const findPlayer = async (db: Database, groupId: string, playerId: string) => {
  const [player] = await db
    .select()
    .from(players)
    .where(and(eq(players.id, playerId), eq(players.groupId, groupId)));
  if (!player) throw notFound();
  return player;
};

const findOpenGuest = async (db: Database, groupId: string, guestId: string) => {
  const guest = await findPlayer(db, groupId, guestId);
  if (guest.role !== 'guest' || guest.status !== 'active') throw notFound();
  if (guest.linkedToPlayerId) throw new ApiError(409, 'ALREADY_LINKED');
  return guest;
};

const assertNeverPlayedTogether = async (db: Database, guestId: string, playerId: string) => {
  const guestSide = alias(matchPlayers, 'guest_side');
  const memberSide = alias(matchPlayers, 'member_side');
  const memberPlayer = alias(players, 'member_player');
  const conflicts = await db
    .select({ matchId: guestSide.matchId })
    .from(guestSide)
    .innerJoin(memberSide, eq(memberSide.matchId, guestSide.matchId))
    .innerJoin(memberPlayer, eq(memberPlayer.id, memberSide.playerId))
    .where(
      and(
        eq(guestSide.playerId, guestId),
        or(eq(memberPlayer.id, playerId), eq(memberPlayer.linkedToPlayerId, playerId)),
      ),
    )
    .limit(1);
  if (conflicts.length > 0) throw new ApiError(409, 'PLAYED_TOGETHER');
};

const linkGuest = async (db: Database, groupId: string, guestId: string, playerId: string) => {
  await findOpenGuest(db, groupId, guestId);
  const player = await findPlayer(db, groupId, playerId);
  if (player.role === 'guest' || player.status !== 'active') throw notFound();
  await assertNeverPlayedTogether(db, guestId, playerId);
  await db.batch([
    db.update(players).set({ linkedToPlayerId: playerId }).where(eq(players.id, guestId)),
    db.delete(claims).where(eq(claims.guestId, guestId)),
  ]);
};

const assertAnotherAdmin = async (db: Database, { groupId, playerId, role }: Membership) => {
  if (role !== 'admin') return;
  const others = await db
    .select({ role: players.role })
    .from(players)
    .where(
      and(
        eq(players.groupId, groupId),
        eq(players.status, 'active'),
        ne(players.role, 'guest'),
        ne(players.id, playerId),
      ),
    );
  if (others.length > 0 && !others.some((other) => other.role === 'admin')) {
    throw new ApiError(409, 'ONLY_ADMIN');
  }
};

const removeFromGroup = (db: Database, playerId: string) =>
  db.batch([
    db.update(players).set({ status: 'left', role: 'member' }).where(eq(players.id, playerId)),
    db.delete(claims).where(eq(claims.playerId, playerId)),
  ]);

groupRoutes.get('/groups', async (c) => {
  const rows = await c.var.db.all<{
    id: string;
    name: string;
    role: string;
    members: number;
    matches: number;
    lastPlayedOn: string | null;
  }>(sql`
    SELECT g.id, g.name, me.role,
      (SELECT COUNT(*) FROM players p
        WHERE p.group_id = g.id AND p.status = 'active' AND p.linked_to_player_id IS NULL) AS members,
      (SELECT COUNT(*) FROM matches m WHERE m.group_id = g.id AND m.deleted_at IS NULL) AS matches,
      (SELECT MAX(m.played_on) FROM matches m
        WHERE m.group_id = g.id AND m.deleted_at IS NULL) AS lastPlayedOn
    FROM groups g
    JOIN players me ON me.group_id = g.id
    WHERE me.user_id = ${c.var.user.id} AND me.status = 'active'
    ORDER BY COALESCE(lastPlayedOn, '') DESC, g.created_at DESC`);
  return c.json(rows);
});

groupRoutes.post('/groups', async (c) => {
  const { name } = await readBody(c, z.object({ name: nameSchema }));
  const { db } = c.var;
  const id = newId();
  await db.batch([
    db.insert(groups).values({ id, name }),
    db.insert(players).values({ groupId: id, userId: c.var.user.id, role: 'admin' }),
  ]);
  return c.json({ id }, 201);
});

groupRoutes.get('/groups/:groupId', async (c) => {
  const { db } = c.var;
  const groupId = c.req.param('groupId');
  const me = await requireMembership(db, groupId, c.var.user.id);
  const [[group], roster, pendingClaims] = await Promise.all([
    db.select().from(groups).where(eq(groups.id, groupId)),
    db
      .select({
        id: players.id,
        userId: players.userId,
        name: sql<string>`COALESCE(${user.name}, ${players.guestName}, '')`,
        image: user.image,
        role: players.role,
        status: players.status,
        linkedToPlayerId: players.linkedToPlayerId,
        matches: sql<number>`(SELECT COUNT(*) FROM match_players mp
          JOIN players source ON source.id = mp.player_id
          JOIN matches m ON m.id = mp.match_id
          WHERE COALESCE(source.linked_to_player_id, source.id) = players.id
            AND m.deleted_at IS NULL)`,
      })
      .from(players)
      .leftJoin(user, eq(user.id, players.userId))
      .where(eq(players.groupId, groupId))
      .orderBy(asc(players.createdAt)),
    db
      .select({ id: claims.id, guestId: claims.guestId, playerId: claims.playerId })
      .from(claims)
      .where(eq(claims.groupId, groupId)),
  ]);
  if (!group) throw notFound();
  return c.json({
    id: group.id,
    name: group.name,
    inviteCode: group.inviteCode,
    me: { playerId: me.playerId, role: me.role },
    players: roster,
    claims: me.role === 'admin' ? pendingClaims : pendingClaims.filter((claim) => claim.playerId === me.playerId),
  });
});

groupRoutes.patch('/groups/:groupId', async (c) => {
  const { name } = await readBody(c, z.object({ name: nameSchema }));
  const { groupId } = await requireAdmin(c.var.db, c.req.param('groupId'), c.var.user.id);
  await c.var.db.update(groups).set({ name }).where(eq(groups.id, groupId));
  return c.body(null, 204);
});

groupRoutes.post('/groups/:groupId/invite-code', async (c) => {
  const { groupId } = await requireAdmin(c.var.db, c.req.param('groupId'), c.var.user.id);
  const inviteCode = newCode();
  await c.var.db.update(groups).set({ inviteCode }).where(eq(groups.id, groupId));
  return c.json({ inviteCode });
});

const findInvitation = async (db: Database, code: string) => {
  const [group] = await db
    .select({ id: groups.id, name: groups.name })
    .from(groups)
    .where(eq(groups.inviteCode, code));
  if (!group) throw new ApiError(404, 'INVALID_INVITE');
  return group;
};

groupRoutes.get('/invites/:code', async (c) => {
  const group = await findInvitation(c.var.db, c.req.param('code'));
  const [player] = await c.var.db
    .select({ id: players.id })
    .from(players)
    .where(
      and(
        eq(players.groupId, group.id),
        eq(players.userId, c.var.user.id),
        eq(players.status, 'active'),
      ),
    );
  return c.json({ ...group, isMember: Boolean(player) });
});

groupRoutes.post('/invites/:code', async (c) => {
  const group = await findInvitation(c.var.db, c.req.param('code'));
  await joinGroup(c.var.db, group.id, c.var.user.id);
  return c.json({ id: group.id });
});

groupRoutes.post('/groups/:groupId/members', async (c) => {
  const { userId } = await readBody(c, z.object({ userId: z.string() }));
  const { db } = c.var;
  const { groupId } = await requireMembership(db, c.req.param('groupId'), c.var.user.id);
  const [friendship] = await db
    .select()
    .from(friendships)
    .where(whereFriendship(c.var.user.id, userId));
  if (!friendship?.acceptedAt) throw forbidden();
  await joinGroup(db, groupId, userId);
  return c.body(null, 204);
});

groupRoutes.patch('/groups/:groupId/members/:playerId', async (c) => {
  const { role } = await readBody(c, z.object({ role: z.enum(['admin', 'member']) }));
  const { db } = c.var;
  const me = await requireAdmin(db, c.req.param('groupId'), c.var.user.id);
  const target = await findPlayer(db, me.groupId, c.req.param('playerId'));
  if (target.role === 'guest' || target.status !== 'active') throw notFound();
  if (target.id === me.playerId && role === 'member') await assertAnotherAdmin(db, me);
  await db.update(players).set({ role }).where(eq(players.id, target.id));
  return c.body(null, 204);
});

groupRoutes.delete('/groups/:groupId/members/:playerId', async (c) => {
  const { db } = c.var;
  const me = await requireMembership(db, c.req.param('groupId'), c.var.user.id);
  const target = await findPlayer(db, me.groupId, c.req.param('playerId'));
  if (target.role === 'guest' || target.status !== 'active') throw notFound();
  if (target.id === me.playerId) await assertAnotherAdmin(db, me);
  else if (me.role !== 'admin') throw forbidden();
  await removeFromGroup(db, target.id);
  return c.body(null, 204);
});

groupRoutes.post('/groups/:groupId/guests', async (c) => {
  const { name } = await readBody(c, z.object({ name: nameSchema }));
  const { db } = c.var;
  const { groupId } = await requireMembership(db, c.req.param('groupId'), c.var.user.id);
  const [repeated] = await db
    .select({ id: players.id })
    .from(players)
    .where(
      and(
        eq(players.groupId, groupId),
        eq(players.role, 'guest'),
        eq(players.status, 'active'),
        isNull(players.linkedToPlayerId),
        sql`lower(${players.guestName}) = lower(${name})`,
      ),
    );
  if (repeated) throw new ApiError(409, 'GUEST_NAME_TAKEN');
  const id = newId();
  await db.insert(players).values({ id, groupId, guestName: name, role: 'guest' });
  return c.json({ id }, 201);
});

groupRoutes.post('/groups/:groupId/claims', async (c) => {
  const { guestId } = await readBody(c, z.object({ guestId: z.string() }));
  const { db } = c.var;
  const me = await requireMembership(db, c.req.param('groupId'), c.var.user.id);
  if (me.role === 'admin') {
    await linkGuest(db, me.groupId, guestId, me.playerId);
    return c.json({ linked: true });
  }
  await findOpenGuest(db, me.groupId, guestId);
  await assertNeverPlayedTogether(db, guestId, me.playerId);
  await db
    .insert(claims)
    .values({ groupId: me.groupId, guestId, playerId: me.playerId })
    .onConflictDoNothing();
  return c.json({ linked: false }, 201);
});

const findClaim = async (db: Database, groupId: string, claimId: string) => {
  const [claim] = await db
    .select()
    .from(claims)
    .where(and(eq(claims.id, claimId), eq(claims.groupId, groupId)));
  if (!claim) throw notFound();
  return claim;
};

groupRoutes.post('/groups/:groupId/claims/:claimId/approve', async (c) => {
  const { db } = c.var;
  const { groupId } = await requireAdmin(db, c.req.param('groupId'), c.var.user.id);
  const claim = await findClaim(db, groupId, c.req.param('claimId'));
  await linkGuest(db, groupId, claim.guestId, claim.playerId);
  return c.body(null, 204);
});

groupRoutes.delete('/groups/:groupId/claims/:claimId', async (c) => {
  const { db } = c.var;
  const me = await requireMembership(db, c.req.param('groupId'), c.var.user.id);
  const claim = await findClaim(db, me.groupId, c.req.param('claimId'));
  if (me.role !== 'admin' && claim.playerId !== me.playerId) throw forbidden();
  await db.delete(claims).where(eq(claims.id, claim.id));
  return c.body(null, 204);
});

groupRoutes.put('/groups/:groupId/guests/:guestId/link', async (c) => {
  const { playerId } = await readBody(c, z.object({ playerId: z.string() }));
  const { db } = c.var;
  const { groupId } = await requireAdmin(db, c.req.param('groupId'), c.var.user.id);
  await linkGuest(db, groupId, c.req.param('guestId'), playerId);
  return c.body(null, 204);
});

groupRoutes.delete('/groups/:groupId/guests/:guestId/link', async (c) => {
  const { db } = c.var;
  const { groupId } = await requireAdmin(db, c.req.param('groupId'), c.var.user.id);
  const guest = await findPlayer(db, groupId, c.req.param('guestId'));
  if (guest.status !== 'active') throw notFound();
  await db.update(players).set({ linkedToPlayerId: null }).where(eq(players.id, guest.id));
  return c.body(null, 204);
});

groupRoutes.get('/groups/:groupId/rankings', async (c) => {
  const { db } = c.var;
  const { groupId } = await requireMembership(db, c.req.param('groupId'), c.var.user.id);
  const rows = await db
    .select({
      gameId: matches.gameId,
      playerId: sql<string>`COALESCE(${players.linkedToPlayerId}, ${players.id})`,
      score: matchPlayers.score,
      isWinner: matchPlayers.isWinner,
    })
    .from(matches)
    .innerJoin(matchPlayers, eq(matchPlayers.matchId, matches.id))
    .innerJoin(players, eq(players.id, matchPlayers.playerId))
    .where(and(eq(matches.groupId, groupId), isNull(matches.deletedAt)))
    .orderBy(asc(matches.playedOn), asc(matches.createdAt));
  return c.json(
    Object.fromEntries(
      [...groupBy(rows, (row) => row.gameId)].map(([gameId, appearances]) => [
        gameId,
        rank(appearances),
      ]),
    ),
  );
});
