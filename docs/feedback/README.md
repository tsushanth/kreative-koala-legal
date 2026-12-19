# In-app feedback (`/api/feedback`)

The shared "Enjoying <App>? Yes / No" card in our Android apps (on No: "What could be better?") posts here.
Code: `src/feedback.mjs`, wired in `worker.js`. Tests: `test/feedback.test.mjs`.

## Contract

```
POST https://kreativekoala.llc/api/feedback
Content-Type: application/json
{"package": str, "versionName": str, "versionCode": int, "locale": str, "answer": "yes"|"no", "text": str|null}
```

| Status | When |
|---|---|
| 204 | stored |
| 400 | not JSON / not `application/json`, package not allowed, a field missing or of the wrong type or shape |
| 405 | not POST |
| 413 | body over 16 KB |
| 429 | more than 10 requests a minute from one caller (any outcome counts), or 5,000 rows already stored this UTC day across all apps (`DAILY_CAP`; `Retry-After` = seconds to UTC midnight) |
| 503 | storage not configured or Supabase refused the insert |

Apps fire and forget. No CORS (apps are not browsers). Unknown extra fields are ignored.

Rules: package must match `com.kreativekoala.*`, `com.listenai*`, `com.appfactory.*`, `ai.simplyappl*` or be one of
`com.voxkey.ime`, `com.securevox.app`, `com.leanhealthmd.leanhealth`, `com.launcher.ai` (a test checks every
`changelog/*.json` package is allowed; add new ids to `PACKAGE_EXACT`/`PACKAGE_PREFIXES`). `text` has control
characters (except newline and tab) and bidi overrides removed, is trimmed, cut to 2000 characters, and empty becomes null.

## Storage

Table `public.app_feedback` in Supabase project `mlofjzlmncgnhxbiuemf` (outreach / SummaryAI, the same project
`/unsubscribe` writes to). Schema: `schema.sql`. RLS on with no policies; anon and authenticated have no grants.

The Worker writes with the existing secrets `SUPABASE_URL` + `SUPABASE_SERVICE_KEY` (already used by `/unsubscribe`).
The raw IP is never stored: `ip_hash` = first 32 hex chars of HMAC-SHA256(`FEEDBACK_IP_SALT`, "feedback|" + IP).
`FEEDBACK_IP_SALT` is a Worker secret (random 32 bytes, added 2026-12-19, value not recorded anywhere). The same hash
is the key for the platform rate limiter binding `FEEDBACK_RL` (wrangler.toml, 10 a minute).

Daily cap: before each insert the Worker asks Supabase for the number of rows created since 00:00 UTC
(HEAD + `Prefer: count=exact`, index `app_feedback_created_idx`, added 2026-12-19). At 5,000 or more it returns 429
and stores nothing. It is a soft cap (simultaneous posts can overshoot by a few); if the count request fails the
insert is still tried.

Retention: the privacy policy (section 31, "Enjoying the app?" card) says answers are kept for up to 24 months. Nothing
deletes old rows automatically yet (pg_cron is not enabled in this project and the Worker has no cron trigger). Before
2028-12-19 add a purge, e.g. `delete from public.app_feedback where created_at < now() - interval '24 months'`.
Deletion requests by email: find the row by package, day and text, then delete it by id.

## Reading

- `node scripts/feedback.mjs [--days 7] [--package <id>] [--all] [--json]`: per-app yes/no counts and the "No" texts.
  Key from the macOS Keychain entry `OUTREACH_SUPABASE_KEY` (or that env var); never printed.
- Supabase dashboard: project mlofjzlmncgnhxbiuemf > Table Editor > `app_feedback`.
