import {
  type AnySQLiteColumn,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import { newCode, newId } from '../ids';

const id = () => text('id').primaryKey().$defaultFn(newId);
const timestamp = (name: string) => integer(name, { mode: 'timestamp_ms' });
const createdAt = () =>
  timestamp('created_at')
    .notNull()
    .$defaultFn(() => new Date());
const updatedAt = () =>
  timestamp('updated_at')
    .notNull()
    .$defaultFn(() => new Date());

export const user = sqliteTable('user', {
  id: id(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: integer('email_verified', { mode: 'boolean' }).notNull().default(false),
  image: text('image'),
  friendCode: text('friend_code').notNull().unique().$defaultFn(newCode),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const session = sqliteTable(
  'session',
  {
    id: id(),
    token: text('token').notNull().unique(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at').notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index('session_user').on(table.userId)],
);

export const account = sqliteTable(
  'account',
  {
    id: id(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at'),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at'),
    scope: text('scope'),
    password: text('password'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index('account_user').on(table.userId)],
);

export const verification = sqliteTable(
  'verification',
  {
    id: id(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index('verification_identifier').on(table.identifier)],
);

export const groups = sqliteTable('groups', {
  id: id(),
  name: text('name').notNull(),
  inviteCode: text('invite_code').notNull().unique().$defaultFn(newCode),
  createdAt: createdAt(),
});

export const players = sqliteTable(
  'players',
  {
    id: id(),
    groupId: text('group_id')
      .notNull()
      .references(() => groups.id, { onDelete: 'cascade' }),
    userId: text('user_id').references(() => user.id, { onDelete: 'set null' }),
    guestName: text('guest_name'),
    role: text('role', { enum: ['admin', 'member', 'guest'] }).notNull(),
    status: text('status', { enum: ['active', 'left', 'deleted'] })
      .notNull()
      .default('active'),
    linkedToPlayerId: text('linked_to_player_id').references((): AnySQLiteColumn => players.id),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex('players_group_user').on(table.groupId, table.userId),
    index('players_user').on(table.userId),
    index('players_linked').on(table.linkedToPlayerId),
  ],
);

export const claims = sqliteTable(
  'claims',
  {
    id: id(),
    groupId: text('group_id')
      .notNull()
      .references(() => groups.id, { onDelete: 'cascade' }),
    guestId: text('guest_id')
      .notNull()
      .references(() => players.id, { onDelete: 'cascade' }),
    playerId: text('player_id')
      .notNull()
      .references(() => players.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex('claims_guest_player').on(table.guestId, table.playerId),
    index('claims_group').on(table.groupId),
  ],
);

export const matches = sqliteTable(
  'matches',
  {
    id: id(),
    groupId: text('group_id')
      .notNull()
      .references(() => groups.id, { onDelete: 'cascade' }),
    gameId: text('game_id').notNull(),
    playedOn: text('played_on').notNull(),
    durationMinutes: integer('duration_minutes'),
    note: text('note'),
    startingPlayerId: text('starting_player_id').references(() => players.id),
    createdByPlayerId: text('created_by_player_id')
      .notNull()
      .references(() => players.id),
    version: integer('version').notNull().default(1),
    createdAt: createdAt(),
    deletedAt: timestamp('deleted_at'),
  },
  (table) => [index('matches_group_date').on(table.groupId, table.playedOn, table.createdAt)],
);

export const matchPlayers = sqliteTable(
  'match_players',
  {
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    playerId: text('player_id')
      .notNull()
      .references(() => players.id),
    position: integer('position').notNull(),
    score: integer('score').notNull(),
    isWinner: integer('is_winner', { mode: 'boolean' }).notNull(),
    color: text('color'),
    breakdown: text('breakdown', { mode: 'json' }).$type<Record<string, number>>(),
  },
  (table) => [
    primaryKey({ columns: [table.matchId, table.playerId] }),
    index('match_players_player').on(table.playerId),
  ],
);

export type MatchChange = {
  field: string;
  playerId?: string;
  from: unknown;
  to: unknown;
};

export const matchEvents = sqliteTable(
  'match_events',
  {
    id: id(),
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id),
    version: integer('version').notNull(),
    type: text('type', { enum: ['created', 'edited', 'deleted', 'restored'] }).notNull(),
    actorPlayerId: text('actor_player_id')
      .notNull()
      .references(() => players.id),
    changes: text('changes', { mode: 'json' }).$type<MatchChange[]>().notNull(),
    createdAt: createdAt(),
  },
  (table) => [uniqueIndex('match_events_version').on(table.matchId, table.version)],
);

export const friendships = sqliteTable(
  'friendships',
  {
    lowUserId: text('low_user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    highUserId: text('high_user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    requestedBy: text('requested_by').notNull(),
    acceptedAt: timestamp('accepted_at'),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.lowUserId, table.highUserId] }),
    index('friendships_high').on(table.highUserId),
  ],
);
