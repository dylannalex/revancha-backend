import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { createAuth, isDevLoginEnabled, isGoogleEnabled } from './auth';
import { createDatabase } from './db/client';
import type { AppEnv } from './env';
import { ApiError } from './errors';
import { games } from './games';
import { groupRoutes } from './routes/groups';
import { matchRoutes } from './routes/matches';
import { peopleRoutes } from './routes/people';
import { RANKING_MINIMUM_MATCHES } from './stats';

const withDatabase = createMiddleware<AppEnv>(async (c, next) => {
  c.set('db', createDatabase(c.env.DB));
  await next();
});

const readOnlyMethods = new Set(['GET', 'HEAD', 'OPTIONS']);

const sameOriginWrites = createMiddleware<AppEnv>(async (c, next) => {
  const isWrite = !readOnlyMethods.has(c.req.method);
  if (isWrite && c.req.header('origin') !== new URL(c.env.BETTER_AUTH_URL).origin) {
    throw new ApiError(403, 'FORBIDDEN_ORIGIN');
  }
  await next();
});

const signedIn = createMiddleware<AppEnv>(async (c, next) => {
  const session = await createAuth(c.env, c.var.db).api.getSession({ headers: c.req.raw.headers });
  if (!session) throw new ApiError(401, 'UNAUTHENTICATED');
  const { id, name, image } = session.user;
  c.set('user', { id, name, image: image ?? null });
  await next();
});

const app = new Hono<AppEnv>().basePath('/api');

app.onError((error, c) => {
  if (error instanceof ApiError) {
    return c.json({ error: { code: error.code, ...error.details } }, error.status);
  }
  console.error(error);
  return c.json({ error: { code: 'INTERNAL' } }, 500);
});
app.notFound((c) => c.json({ error: { code: 'NOT_FOUND' } }, 404));

app.use(withDatabase);

app.on(['GET', 'POST'], '/auth/*', (c) => createAuth(c.env, c.var.db).handler(c.req.raw));

app.get('/config', (c) =>
  c.json({
    signIn: { google: isGoogleEnabled(c.env), dev: isDevLoginEnabled(c.env) },
    games,
    rankingMinimumMatches: RANKING_MINIMUM_MATCHES,
  }),
);

app.use(sameOriginWrites, signedIn);
app.get('/me', (c) => c.json(c.var.user));
app.route('/', groupRoutes);
app.route('/', matchRoutes);
app.route('/', peopleRoutes);

export default app;
