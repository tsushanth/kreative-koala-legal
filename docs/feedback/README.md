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
| 429 | more than 10 requests a minute from one caller (any outcome counts) |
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

## Reading

- `node scripts/feedback.mjs [--days 7] [--package <id>] [--all] [--json]`: per-app yes/no counts and the "No" texts.
  Key from the macOS Keychain entry `OUTREACH_SUPABASE_KEY` (or that env var); never printed.
- Supabase dashboard: project mlofjzlmncgnhxbiuemf > Table Editor > `app_feedback`.
