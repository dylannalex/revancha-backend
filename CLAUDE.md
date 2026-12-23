# revancha-backend

## Secrets: the rule that has no exceptions

**NEVER commit a secret or an environment variable value. Environment files are ALWAYS gitignored.** This repo is meant to be public.

- `.env`, `.env.*`, `.dev.vars` and `.dev.vars.*` never enter git, not even as examples. Document variable names in the README, without values.
- Production secrets live only in Cloudflare (`wrangler secret put`) and GitHub Actions secrets.
- `node scripts/check-secrets.mjs` runs in CI and before each commit. Never bypass it.
- If a secret is ever committed, revoke it first. Removing it from history is not enough.

## Rules

- Code, commits and docs are in English. The API returns error codes, never copy.
- Every behaviour change comes with a test in `test/`.
- D1 has no interactive transactions: writes that belong together go in one `db.batch`.
- Results store the raw `player` id. Always resolve `linked_to_player_id` when reading, and keep the stored id when editing.
- Never return an email.
- `match_events` is append-only; triggers enforce it.
- Applied migrations are never edited. Add a new one.
