import type { Database } from './db/client';

export type Bindings = {
  DB: D1Database;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  DEV_LOGIN?: string;
};

export type SessionUser = { id: string; name: string; image: string | null };

export type AppEnv = {
  Bindings: Bindings;
  Variables: { db: Database; user: SessionUser };
};
