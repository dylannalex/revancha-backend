import { and, eq, inArray, or, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import type { Database } from '../db/client';
import { claims, friendships, players, user } from '../db/schema';
import type { AppEnv } from '../env';
import { ApiError, notFound } from '../errors';
import { friendshipKey, relationBetween, shareGroup, whereFriendship } from '../membership';
import { type Appearance, groupBy, summarize } from '../stats';
import { readBody } from '../validation';

export const peopleRoutes = new Hono<AppEnv>();

const publicUser = { id: user.id, name: user.name, image: user.image };

const findUser = async (db: Database, userId: string) => {
  const [found] = await db.select(publicUser).from(user).where(eq(user.id, userId));
  if (!found) throw notFound();
  return found;
};

type AppearanceRow = { matchId: string; gameId: string; score: number; isWinner: number };

const loadAppearances = async (db: Database, userId: string) => {
  const rows = await db.all<AppearanceRow>(sql`
    SELECT m.id AS matchId, m.game_id AS gameId, mp.score AS score, mp.is_winner AS isWinner
    FROM players identity
    JOIN players source ON source.id = identity.id OR source.linked_to_player_id = identity.id
    JOIN match_players mp ON mp.player_id = source.id
    JOIN matches m ON m.id = mp.match_id
    WHERE identity.user_id = ${userId} AND m.deleted_at IS NULL
    ORDER BY m.played_on, m.created_at`);
  return rows.map((row) => ({ ...row, isWinner: Boolean(row.isWinner) }));
};

const statsByGame = (appearances: (Appearance & { gameId: string })[]) =>
  Object.fromEntries(
    [...groupBy(appearances, (item) => item.gameId)].map(([gameId, items]) => [
      gameId,
      summarize(items),
    ]),
  );

const compare = (
  mine: Awaited<ReturnType<typeof loadAppearances>>,
  theirs: Awaited<ReturnType<typeof loadAppearances>>,
) => {
  const theirsByMatch = new Map(theirs.map((item) => [item.matchId, item]));
  const shared = mine.flatMap((item) => {
    const other = theirsByMatch.get(item.matchId);
    return other ? [{ gameId: item.gameId, mine: item, theirs: other }] : [];
  });
  return Object.fromEntries(
    [...groupBy(shared, (item) => item.gameId)].map(([gameId, items]) => [
      gameId,
      {
        matches: items.length,
        myWins: items.filter((item) => item.mine.isWinner).length,
        theirWins: items.filter((item) => item.theirs.isWinner).length,
      },
    ]),
  );
};

peopleRoutes.get('/users/:userId', async (c) => {
  const { db } = c.var;
  const viewerId = c.var.user.id;
  const userId = c.req.param('userId');
  const relation = await relationBetween(db, viewerId, userId);
  const isVisible =
    relation === 'self' || relation === 'friend' || (await shareGroup(db, viewerId, userId));
  if (!isVisible) throw notFound();
  const [profile, theirs, mine] = await Promise.all([
    findUser(db, userId),
    loadAppearances(db, userId),
    relation === 'self' ? [] : loadAppearances(db, viewerId),
  ]);
  return c.json({ ...profile, relation, stats: statsByGame(theirs), versus: compare(mine, theirs) });
});

peopleRoutes.get('/friends', async (c) => {
  const { db } = c.var;
  const userId = c.var.user.id;
  const [[me], rows] = await Promise.all([
    db.select({ friendCode: user.friendCode }).from(user).where(eq(user.id, userId)),
    db
      .select({
        ...publicUser,
        requestedBy: friendships.requestedBy,
        acceptedAt: friendships.acceptedAt,
      })
      .from(friendships)
      .innerJoin(
        user,
        sql`${user.id} = CASE WHEN ${friendships.lowUserId} = ${userId}
          THEN ${friendships.highUserId} ELSE ${friendships.lowUserId} END`,
      )
      .where(or(eq(friendships.lowUserId, userId), eq(friendships.highUserId, userId)))
      .orderBy(user.name),
  ]);
  const people = (matching: (row: (typeof rows)[number]) => boolean) =>
    rows.filter(matching).map(({ id, name, image }) => ({ id, name, image }));
  return c.json({
    friendCode: me?.friendCode,
    friends: people((row) => row.acceptedAt !== null),
    received: people((row) => row.acceptedAt === null && row.requestedBy !== userId),
    requested: people((row) => row.acceptedAt === null && row.requestedBy === userId),
  });
});

const findByFriendCode = async (db: Database, code: string) => {
  const [found] = await db.select(publicUser).from(user).where(eq(user.friendCode, code));
  if (!found) throw new ApiError(404, 'INVALID_FRIEND_CODE');
  return found;
};

peopleRoutes.get('/friend-codes/:code', async (c) => {
  const found = await findByFriendCode(c.var.db, c.req.param('code'));
  return c.json({ ...found, relation: await relationBetween(c.var.db, c.var.user.id, found.id) });
});

const requestFriendship = async (db: Database, fromUserId: string, toUserId: string) => {
  const relation = await relationBetween(db, fromUserId, toUserId);
  if (relation === 'self') throw new ApiError(400, 'OWN_FRIEND_CODE');
  if (relation === 'none') {
    await db
      .insert(friendships)
      .values({ ...friendshipKey(fromUserId, toUserId), requestedBy: fromUserId })
      .onConflictDoNothing();
  }
  if (relation === 'received') {
    await db
      .update(friendships)
      .set({ acceptedAt: new Date() })
      .where(whereFriendship(fromUserId, toUserId));
  }
};

peopleRoutes.post('/friend-codes/:code', async (c) => {
  const found = await findByFriendCode(c.var.db, c.req.param('code'));
  await requestFriendship(c.var.db, c.var.user.id, found.id);
  return c.body(null, 204);
});

peopleRoutes.post('/friends', async (c) => {
  const { userId } = await readBody(c, z.object({ userId: z.string() }));
  const { db } = c.var;
  const relation = await relationBetween(db, c.var.user.id, userId);
  if (relation === 'none' && !(await shareGroup(db, c.var.user.id, userId))) throw notFound();
  await requestFriendship(db, c.var.user.id, userId);
  return c.body(null, 204);
});

peopleRoutes.delete('/friends/:userId', async (c) => {
  await c.var.db
    .delete(friendships)
    .where(whereFriendship(c.var.user.id, c.req.param('userId')));
  return c.body(null, 204);
});

peopleRoutes.delete('/me', async (c) => {
  const { db } = c.var;
  const userId = c.var.user.id;
  const blocking = await db.all<{ name: string }>(sql`
    SELECT g.name FROM players me JOIN groups g ON g.id = me.group_id
    WHERE me.user_id = ${userId} AND me.status = 'active' AND me.role = 'admin'
      AND EXISTS (SELECT 1 FROM players p WHERE p.group_id = me.group_id AND p.id <> me.id
        AND p.status = 'active' AND p.role = 'member')
      AND NOT EXISTS (SELECT 1 FROM players p WHERE p.group_id = me.group_id AND p.id <> me.id
        AND p.status = 'active' AND p.role = 'admin')`);
  if (blocking.length > 0) {
    throw new ApiError(409, 'ONLY_ADMIN', { groups: blocking.map((group) => group.name) });
  }
  const mine = db.select({ id: players.id }).from(players).where(eq(players.userId, userId));
  await db.batch([
    db.delete(claims).where(inArray(claims.playerId, mine)),
    db
      .update(players)
      .set({ status: 'deleted', guestName: null })
      .where(and(eq(players.role, 'guest'), inArray(players.linkedToPlayerId, mine))),
    db
      .update(players)
      .set({ status: 'deleted', role: 'member' })
      .where(eq(players.userId, userId)),
    db.delete(user).where(eq(user.id, userId)),
  ]);
  return c.body(null, 204);
});
