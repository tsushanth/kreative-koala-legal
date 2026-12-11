// /v1/ext-ping: a once-a-day, anonymous usage count for our Chrome extensions.
//
//   POST  body (text/plain, so the browser sends no preflight): {"ext":"simplyapply","version":"1.6.7","lang":"en-US"}
//   GET   /v1/ext-ping?ext=simplyapply&version=1.6.7&lang=en-US     (same three fields, nothing else allowed)
//
// What is stored: ONE counter per (day, ext, version, lang) in D1 table ext_daily. Nothing else. No IP address, no
// user agent, no identifier, no time finer than the UTC day, no URL. The caller's address is used only as the key of
// the platform rate limiter (it lives in the limiter's memory, never in our data) and nothing is logged here.
// Anything that is not exactly the three allowed fields with allowed values is rejected (400) and not counted.
// Answers: 204 counted | 400 rejected | 405 wrong method | 413 too large | 429 rate limited. Always CORS "*" so an
// extension service worker can call it without any host permission.
//
// Pure Web APIs only. Schema: docs/ext-ping/schema.sql. Reading the counts: docs/ext-ping/README.md.

export const EXTENSIONS = new Set(['hookshelf', 'dayanchor', 'inbox-drawer', 'voxkey', 'simplyapply']);
export const VERSION_RE = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
// Chrome's UI language: en, en-US, pt-BR, zh-CN, es-419, sr-Latn-RS.
export const LANG_RE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}$/;
export const MAX_BODY_BYTES = 256;
export const MAX_ROWS_PER_DAY = 2000;
export const FIELDS = ['ext', 'version', 'lang'];

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400',
  'Cache-Control': 'no-store',
};

export const isExtPingPath = (pathname) => pathname === '/v1/ext-ping' || pathname === '/v1/ext-ping/';

const reply = (status, extra) => new Response(null, { status, headers: { ...CORS, ...extra } });

/** Pure: the three fields, or null when anything is missing, extra, mistyped or outside the allowlists. */
export function validate(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const keys = Object.keys(input);
  if (keys.length !== FIELDS.length || !FIELDS.every((k) => keys.includes(k))) return null;
  const { ext, version, lang } = input;
  if (typeof ext !== 'string' || typeof version !== 'string' || typeof lang !== 'string') return null;
  if (!EXTENSIONS.has(ext) || !VERSION_RE.test(version) || lang.length > 16 || !LANG_RE.test(lang)) return null;
  return { ext, version, lang };
}

/** UTC calendar day, YYYY-MM-DD. */
export const utcDay = (date) => date.toISOString().slice(0, 10);

// One statement: count a hit, but only open a NEW (ext, version, lang) row while the day is under the row cap, so a
// flood of made-up (valid-looking) versions or languages cannot grow the table. Existing rows always count.
export const UPSERT_SQL = `INSERT INTO ext_daily (day, ext, version, lang, n)
SELECT ?1, ?2, ?3, ?4, 1
WHERE (SELECT COUNT(*) FROM ext_daily WHERE day = ?1) < ?5
   OR EXISTS (SELECT 1 FROM ext_daily WHERE day = ?1 AND ext = ?2 AND version = ?3 AND lang = ?4)
ON CONFLICT (day, ext, version, lang) DO UPDATE SET n = n + 1`;

async function readFields(request, url) {
  if (request.method === 'GET') {
    const names = [...url.searchParams.keys()];
    if (names.length !== FIELDS.length || new Set(names).size !== names.length) return null;
    return validate(Object.fromEntries(url.searchParams));
  }
  const declared = Number(request.headers.get('content-length') || 0);
  if (declared > MAX_BODY_BYTES) return 'too-large';
  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) return 'too-large';
  try {
    return validate(JSON.parse(text));
  } catch {
    return null;
  }
}

/** The route. env.DB is a D1 database; env.EXT_PING_RL is the optional platform rate limiter binding. */
export async function handleExtPing(request, env, { now = () => new Date() } = {}) {
  const url = new URL(request.url);
  if (request.method === 'OPTIONS') return reply(204);
  if (request.method !== 'GET' && request.method !== 'POST') return reply(405, { Allow: 'GET, POST, OPTIONS' });

  if (env.EXT_PING_RL) {
    // The address is only the limiter's key; it is not stored or logged by this code.
    const key = request.headers.get('CF-Connecting-IP') || 'unknown';
    let allowed = true;
    try { allowed = (await env.EXT_PING_RL.limit({ key })).success; } catch { allowed = true; }
    if (!allowed) return reply(429, { 'Retry-After': '60' });
  }

  const fields = await readFields(request, url);
  if (fields === 'too-large') return reply(413);
  if (!fields) return reply(400);

  try {
    await env.DB.prepare(UPSERT_SQL)
      .bind(utcDay(now()), fields.ext, fields.version, fields.lang, MAX_ROWS_PER_DAY)
      .run();
  } catch {
    // The caller is an extension that ignores the answer; a storage hiccup must never surface as a failure page.
    return reply(204);
  }
  return reply(204);
}
