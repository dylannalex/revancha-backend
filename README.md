# revancha-backend

API of Revancha: Hono on Cloudflare Workers, Drizzle over D1 (SQLite) and Better Auth. Product rules and shared decisions live in `revancha-workspace`.

## Run

The workspace's `setup.sh` creates `.dev.vars`. Then:

```bash
npm run dev
```

It applies the migrations to a local database and serves http://localhost:8787. Use the app through the frontend at http://localhost:5173, because writes from any other origin are rejected.

## Variables

Values never enter git. Locally they live in `.dev.vars`; in production, in Cloudflare secrets.

| Name | Purpose |
| --- | --- |
| `BETTER_AUTH_SECRET` | Signs sessions. 32 random bytes |
| `BETTER_AUTH_URL` | Public address of the frontend |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google sign-in |
| `DEV_LOGIN` | `true` enables the name-only sign-in. Ignored unless `BETTER_AUTH_URL` is localhost |

## Layout

- `src/games.ts`: every game, its players, pieces and victory rule. Adding a game starts and ends here, plus its texts and board art in the frontend
- `src/stats.ts`: ranking and statistics, without database access
- `src/routes/`: endpoints
- `src/db/schema.ts`: tables. After changing it run `npm run db:generate`
- `test/`: runs against a real local D1

## Checks

```bash
npm run lint && npm run typecheck && npm test
```
