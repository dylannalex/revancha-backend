import { and, eq, sql } from 'drizzle-orm';
import type { Database } from './db/client';
import { friendships, players } from './db/schema';
import { forbidden, notFound } from './errors';

export type Membership = { playerId: string; groupId: string; role: 'admin' | 'member' };

export const requireMembership = async (
  db: Database,
  groupId: string,
  userId: string,
): Promise<Membership> => {
  const [player] = await db
    .select()
    .from(players)
    .where(
      and(eq(players.groupId, groupId), eq(players.userId, userId), eq(players.status, 'active')),
    );
  if (!player || player.role === 'guest') throw notFound();
  return { playerId: player.id, groupId, role: player.role };
};

export const requireAdmin = async (db: Database, groupId: string, userId: string) => {
  const membership = await requireMembership(db, groupId, userId);
  if (membership.role !== 'admin') throw forbidden();
  return membership;
};

export const joinGroup = async (db: Database, groupId: string, userId: string) => {
  const roleForNewcomer = sql<'admin' | 'member'>`CASE WHEN EXISTS (
    SELECT 1 FROM players p WHERE p.group_id = ${groupId} AND p.role = 'admin' AND p.status = 'active'
  ) THEN 'member' ELSE 'admin' END`;
  await db
    .insert(players)
    .values({ groupId, userId, role: roleForNewcomer as unknown as 'member' })
    .onConflictDoUpdate({
      target: [players.groupId, players.userId],
      set: { status: 'active', role: roleForNewcomer },
      setWhere: eq(players.status, 'left'),
    });
};

export const friendshipKey = (a: string, b: string) =>
  a < b ? { lowUserId: a, highUserId: b } : { lowUserId: b, highUserId: a };

export const whereFriendship = (a: string, b: string) => {
  const { lowUserId, highUserId } = friendshipKey(a, b);
  return and(eq(friendships.lowUserId, lowUserId), eq(friendships.highUserId, highUserId));
};

export type Relation = 'self' | 'friend' | 'requested' | 'received' | 'none';

export const relationBetween = async (
  db: Database,
  viewerId: string,
  otherId: string,
): Promise<Relation> => {
  if (viewerId === otherId) return 'self';
  const [friendship] = await db.select().from(friendships).where(whereFriendship(viewerId, otherId));
  if (!friendship) return 'none';
  if (friendship.acceptedAt) return 'friend';
  return friendship.requestedBy === viewerId ? 'requested' : 'received';
};

export const shareGroup = async (db: Database, a: string, b: string) => {
  const rows = await db.all(sql`
    SELECT 1 FROM players mine
    JOIN players theirs ON theirs.group_id = mine.group_id
    WHERE mine.user_id = ${a} AND mine.status = 'active'
      AND theirs.user_id = ${b} AND theirs.status = 'active'
    LIMIT 1`);
  return rows.length > 0;
};
