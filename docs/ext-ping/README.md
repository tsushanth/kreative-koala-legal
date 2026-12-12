# Extension usage count (`/v1/ext-ping`)

An anonymous once-a-day count of how many people use our Chrome extensions. Owner approved the wording and the count on 2026-12-11:
"Once a day the extension sends its name, its version number and your browser language to our server so we can count how many people use it.
It sends no browsing history, no page content and no personal information, and it uses no identifier that follows you from one day to the next."

## Request

```
POST https://kreativekoala.llc/v1/ext-ping        Content-Type: text/plain;charset=UTF-8   (no preflight)
{"ext":"simplyapply","version":"1.6.7","lang":"en-US"}
GET  https://kreativekoala.llc/v1/ext-ping?ext=simplyapply&version=1.6.7&lang=en-US
```

Exactly those three fields. `ext` must be one of hookshelf, dayanchor, inbox-drawer, voxkey, simplyapply; `version` is `N.N.N`; `lang` is a language
code such as `en`, `en-US`, `pt-BR`, `es-419`. Anything else is rejected with 400 and not counted. Answers: 204 counted, 400 rejected, 405 other method,
413 body over 256 bytes, 429 rate limited (30 requests a minute per caller, platform limiter), always `Access-Control-Allow-Origin: *`, so an extension
service worker needs NO host permission to call it. Adding another extension = add its name to `EXTENSIONS` in `src/extping.mjs`.

## What is stored

D1 database `ext-usage` (id ae491926-062a-4707-9f14-653c9abd0a4c), table `ext_daily(day, ext, version, lang, n)`, primary key
`(day, ext, version, lang)`: one counter per UTC day, extension, version and language. No address, no user agent, no identifier, no time finer than the
day. The caller's address is only the key of the rate limiter (in the limiter, not in our data). The code logs nothing, and the Worker has no
`[observability]` block. At most 2000 distinct (ext, version, lang) rows are opened per day; existing rows always keep counting.
Because an extension asks at most once per UTC day, `n` is approximately the number of installs that were active that day (not exact: a browser that is
never opened that day is not counted, and the endpoint cannot tell a person from a script).

## Reading the counts (owner's Mac, wrangler logged in)

```
cd ~/Documents/GitHub/kreative-koala-legal
wrangler d1 execute ext-usage --remote --command "SELECT day, ext, SUM(n) AS active FROM ext_daily WHERE day >= date('now','-14 day') GROUP BY day, ext ORDER BY day DESC, ext"
wrangler d1 execute ext-usage --remote --command "SELECT ext, version, SUM(n) AS active FROM ext_daily WHERE day = date('now','-1 day') GROUP BY ext, version ORDER BY ext, version DESC"
wrangler d1 execute ext-usage --remote --command "SELECT ext, lang, SUM(n) AS active FROM ext_daily WHERE day = date('now','-1 day') GROUP BY ext, lang ORDER BY active DESC LIMIT 30"
```

## Deploy

Config: `[[d1_databases]] DB` and `[[ratelimits]] EXT_PING_RL` in `wrangler.toml`. Schema: `docs/ext-ping/schema.sql` (idempotent;
`wrangler d1 execute ext-usage --remote --file=docs/ext-ping/schema.sql`). Deploy from a clean clone of main with `wrangler deploy`, then record it in
`docs/DEPLOYED.md`. Rollback: `wrangler rollback <previous version id>` (the table can stay). Tests: `node --test test/`.
