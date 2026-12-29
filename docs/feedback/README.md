# In-app feedback (`/api/feedback`)

The shared "Enjoying <App>? Yes / No" card in our Android apps (on No: "What could be better?") posts here.
Code: `src/feedback.mjs` (route) and `src/feedback-purge.mjs` (daily retention purge), wired in `worker.js`. Tests: `test/feedback.test.mjs`, `test/feedback-purge.test.mjs`.

## Contract

```
POST https://kreativekoala.llc/api/feedback
Content-Type: application/json
{"package": str, "versionName": str, "versionCode": int, "locale": str, "answer": "yes"|"no"|"uninstall", "text": str|null, "placement": str, "reasons": [str]}
```

### Chrome extension uninstall page (added 2026-12-19)

Each published Chrome extension calls `chrome.runtime.setUninstallURL("https://kreativekoala.llc/uninstalled?p=<CWS item id>&v=<version>")`
on install and startup. Chrome opens that page after the extension is removed. `uninstalled.html` + `uninstalled.js`
(static, no inline script) show "Sorry to see you go. What went wrong?", six checkboxes and an optional note (2000
characters), and post only on Send: `{"package": <p>, "versionName": <v>, "versionCode": 0, "locale": navigator.language,
"answer": "uninstall", "placement": "uninstall", "reasons": [...], "text": ...}`. The 19 CWS item ids are in
`EXTENSION_IDS` (src/feedback.mjs) and the page's name map (a test keeps both in sync). Reason ids (`REASONS`):
`didnt_work_on_site`, `too_slow`, `missing_feature`, `found_better`, `privacy_concern`, `only_needed_once`. `reasons` is
optional and never causes a 400: unknown ids and duplicates are dropped, a missing, empty or non-array value is stored as
null. Column `reasons text[]` and the widened `answer` check: migration `app_feedback_reasons`. Privacy: section 31,
end of the "Enjoying the app?" card paragraph. A new extension needs its id in both lists before it ships the URL.

`placement` (optional, added 2026-12-19) says where in the app the question was shown, e.g. `after_export` or
`settings`: lowercase letters, digits and `_`, 1 to 40 characters. It never causes a 400: missing or null is stored as
null (app versions sent before placement existed), any other invalid value is stored as `unknown`.

| Status | When |
|---|---|
| 204 | stored |
| 400 | not JSON / not `application/json`, package not allowed, a field missing or of the wrong type or shape |
| 405 | not POST |
| 413 | body over 16 KB |
| 429 | more than 10 requests a minute from one caller (any outcome counts), or 5,000 rows already stored this UTC day across all apps (`DAILY_CAP`; `Retry-After` = seconds to UTC midnight) |
| 503 | storage not configured or Supabase refused the insert |

BabyChrono, Moments of Expectancy, NutriWise and ScanSwift Pro use email drafts for feedback.
Keep their four package IDs outside the HTTP allowlist. The coverage test checks those exclusions and requires
every other changelog package to be allowed. Review the feedback destination before adding a new package.

Apps using HTTP fire and forget. No CORS (apps are not browsers). Unknown extra fields are ignored.

Rules: package must match `com.kreativekoala.*`, `com.listenai*`, `com.appfactory.*`, `ai.simplyappl*` or be one of
`com.voxkey.ime`, `com.securevox.app`, `com.leanhealthmd.leanhealth`, `com.launcher.ai`, or one of the 19 Chrome Web Store ids in `EXTENSION_IDS` (see the coverage test). `text` has control
characters (except newline and tab) and bidi overrides removed, is trimmed, cut to 2000 characters, and empty becomes null.

### Answer context (`ctx`, added 2026-12-29)

RatingKit-Android `:enjoy` apps that register a context provider (`SessionTrail`) add `"ctx": {...}` to the Yes / No tap post:
`last_action`, `last_outcome` (ok/failed/cancelled), `last_error_code`, `last_duration_s`, `slowest_wait_s_session`,
`failures_session`, `actions_session`, `secs_since_last_action`, `mins_since_install`, `session_n`, `network`, `app_build`,
`install_hash`, `recent_actions`. Ids, outcomes, counts and timings only. Never a reason for a 400: keys must match
`^[a-z][a-z0-9_]{0,39}$`, values are strings or numbers (stored as strings, cut to 100 chars), at most 25 keys, the rest is
dropped. Stored in `ctx jsonb`; a valid `ctx.install_hash` (32 hex: sha256 of a random id made on the phone) also goes to
column `install_hash` (indexed) to join an install's answers with its failures. Only written when present, so the Send merge
never blanks it. If the Send post reaches the endpoint before the tap post (a retry), the tap's ctx is not stored (the tap is
insert-or-nothing). Migration: `migrations/20261229_app_feedback_ctx.sql` (also rebuilds `app_feedback_real`), rollback next to it.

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

Retention: the privacy policy (section 31, "Enjoying the app?" card) says answers are kept for up to 24 months. The
purge is automatic (since 2026-12-19): the Worker's cron trigger `17 9 * * *` (daily 09:17 UTC, `wrangler.toml`
`[triggers]`) runs the `scheduled` handler in `worker.js`, which calls `src/feedback-purge.mjs`:
`DELETE /rest/v1/app_feedback?created_at=lt.<now minus 24 calendar months>` with the same `SUPABASE_URL` +
`SUPABASE_SERVICE_KEY` secrets (pg_cron is not enabled in this project, so the purge lives in the Worker). It logs
`feedback-purge: deleted N row(s) older than <cutoff>` (Workers Logs / `npx wrangler tail`); a failed run throws, so it
shows as an error under the Worker's Cron events, and the next day's run retries. Tests: `test/feedback-purge.test.mjs`.
If more crons are added, put them in the same `crons` list and branch on `controller.cron` in `scheduled`.
Deletion requests by email: find the row by package, day and text, then delete it by id.

## Reading

- `node scripts/feedback.mjs [--days 7] [--package <id>] [--placement <name>] [--all] [--json]`: yes/no/uninstall counts
  per app and placement, uninstall reason counts per extension, and the texts with their placement and reasons. `--placement none` shows rows without one.
  Key from the macOS Keychain entry `OUTREACH_SUPABASE_KEY` (or that env var); never printed.
- Supabase dashboard: project mlofjzlmncgnhxbiuemf > Table Editor > `app_feedback`.

## prompt_id (2026-12-23)

RatingKit-Android `:enjoy` (from the 2026-12-23 library change) posts a No the moment it is tapped, with `text` null, and,
if the person then sends text, posts again with the same `prompt_id` (random UUID per showing of the card, never a user or
install id). Column `prompt_id uuid` with unique index `app_feedback_prompt_id_key` (migration `app_feedback_prompt_id`,
applied before the Worker change). The Worker upserts on it: no text = insert or nothing (`resolution=ignore-duplicates`),
text = insert or merge (`resolution=merge-duplicates`), so one row per prompt whatever order the posts arrive in. Posts
without a valid `prompt_id` (older app versions, extensions, the uninstall page) are plain inserts as before.
