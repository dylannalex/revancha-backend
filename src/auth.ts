import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import type { Database } from './db/client';
import * as schema from './db/schema';
import type { Bindings } from './env';

const localHosts = new Set(['localhost', '127.0.0.1']);

export const isDevLoginEnabled = (env: Bindings) =>
  env.DEV_LOGIN === 'true' && localHosts.has(new URL(env.BETTER_AUTH_URL).hostname);

export const isGoogleEnabled = (env: Bindings) =>
  Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);

export const createAuth = (env: Bindings, db: Database) =>
  betterAuth({
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    basePath: '/api/auth',
    database: drizzleAdapter(db, { provider: 'sqlite', schema }),
    emailAndPassword: { enabled: isDevLoginEnabled(env) },
    socialProviders:
      env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
        ? {
            google: {
              clientId: env.GOOGLE_CLIENT_ID,
              clientSecret: env.GOOGLE_CLIENT_SECRET,
            },
          }
        : {},
    telemetry: { enabled: false },
  });
