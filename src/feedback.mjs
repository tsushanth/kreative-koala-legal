// /api/feedback: the shared in-app "Enjoying <App>? Yes / No" answer from our Android apps (and, on No, the optional
// "What could be better?" text).
//
//   POST application/json {"package": str, "versionName": str, "versionCode": int, "locale": str,
//                          "answer": "yes"|"no", "text": str|null}
//
// Answers: 204 stored | 400 bad input | 405 wrong method | 413 too large | 429 rate limited | 503 storage failed.
// Apps fire and forget, so the status codes are for us (tests, monitoring), not for them. No CORS: apps aren't browsers.
//
// Stored: one row in public.app_feedback (Supabase, outreach / SummaryAI project, the same one /unsubscribe writes to)
// via env.SUPABASE_URL + env.SUPABASE_SERVICE_KEY. The caller's IP is never stored: ip_hash is
// HMAC-SHA256(FEEDBACK_IP_SALT, ip), cut to 32 hex chars, and is also the rate-limit key (about 10 a minute).
// Unknown extra fields are ignored so a newer library cannot lose answers; the six contract fields are validated.
// Reading: scripts/feedback.mjs, or the Supabase table editor. Docs: docs/feedback/README.md.

export const MAX_BODY_BYTES = 16 * 1024;
export const MAX_TEXT_CHARS = 2000;
export const RATE_LIMIT_PER_MIN = 10;
export const TABLE = 'app_feedback';

// Package allowlist: exact ids and prefixes. Every changelog/*.json package must match (test/feedback.test.mjs).
export const PACKAGE_PREFIXES = ['com.kreativekoala.', 'com.listenai', 'com.appfactory.', 'ai.simplyappl'];
export const PACKAGE_EXACT = new Set(['com.voxkey.ime', 'com.securevox.app', 'com.leanhealthmd.leanhealth', 'com.launcher.ai']);
const PACKAGE_RE = /^[a-z][a-z0-9_]*(\.[a-zA-Z0-9_]+)+$/;
const LOCALE_RE = /^[A-Za-z]{2,8}([-_][A-Za-z0-9#]{1,8}){0,4}$/;
// Control characters except tab and newline; also C1 controls and bidi overrides/isolates.
const CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

export const isFeedbackPath = (pathname) => pathname === '/api/feedback' || pathname === '/api/feedback/';

const reply = (status, extra) => new Response(null, { status, headers: { 'Cache-Control': 'no-store', ...extra } });

export function packageAllowed(pkg) {
  if (typeof pkg !== 'string' || pkg.length > 128 || !PACKAGE_RE.test(pkg)) return false;
  return PACKAGE_EXACT.has(pkg) || PACKAGE_PREFIXES.some((p) => pkg.startsWith(p));
}

/** Pure: strip control characters, normalise newlines, trim, cap at MAX_TEXT_CHARS code points; '' becomes null. */
export function cleanText(text) {
  if (text === null || text === undefined) return null;
  if (typeof text !== 'string') return undefined; // invalid
  const cleaned = text.replace(/\r\n?/g, '\n').replace(CONTROL_RE, '').trim();
  if (!cleaned) return null;
  const chars = Array.from(cleaned);
  return chars.length > MAX_TEXT_CHARS ? chars.slice(0, MAX_TEXT_CHARS).join('').trimEnd() : cleaned;
}

/** Pure: the row to store (without ip_hash), or null when the input breaks the contract. */
export function validate(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const { package: pkg, versionName, versionCode, locale, answer } = input;
  if (!packageAllowed(pkg)) return null;
  if (typeof versionName !== 'string') return null;
  const vName = versionName.replace(CONTROL_RE, '').trim();
  if (!vName || vName.length > 64) return null;
  if (!Number.isInteger(versionCode) || versionCode < 0 || versionCode > 2147483647) return null;
  if (typeof locale !== 'string' || locale.length > 35 || !LOCALE_RE.test(locale)) return null;
  if (answer !== 'yes' && answer !== 'no') return null;
  const text = cleanText(input.text);
  if (text === undefined) return null;
  return { package: pkg, version_name: vName, version_code: versionCode, locale, answer, text };
}

/** HMAC-SHA256(salt, ip) as 32 hex chars. */
export async function hashIp(ip, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(salt), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`feedback|${ip}`));
  return [...new Uint8Array(sig)].slice(0, 16).map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Fallback limiter for when the FEEDBACK_RL binding is absent (local dev, tests). Per isolate only.
const memoryHits = new Map();
export function memoryLimit(key, nowMs, limit = RATE_LIMIT_PER_MIN) {
  const windowStart = nowMs - 60_000;
  const hits = (memoryHits.get(key) || []).filter((t) => t > windowStart);
  if (hits.length >= limit) { memoryHits.set(key, hits); return false; }
  hits.push(nowMs);
  memoryHits.set(key, hits);
  if (memoryHits.size > 5000) for (const [k, v] of memoryHits) if (!v.some((t) => t > windowStart)) memoryHits.delete(k);
  return true;
}
export const _resetMemoryLimit = () => memoryHits.clear();

async function readJson(request) {
  const declared = Number(request.headers.get('content-length') || 0);
  if (declared > MAX_BODY_BYTES) return 'too-large';
  const buf = await request.arrayBuffer();
  if (buf.byteLength > MAX_BODY_BYTES) return 'too-large';
  try {
    return JSON.parse(new TextDecoder().decode(buf));
  } catch {
    return null;
  }
}

/**
 * The route. env: SUPABASE_URL, SUPABASE_SERVICE_KEY, FEEDBACK_IP_SALT (secrets), FEEDBACK_RL (optional rate limiter).
 */
export async function handleFeedback(request, env, { fetchImpl = fetch, nowMs = () => Date.now() } = {}) {
  if (request.method !== 'POST') return reply(405, { Allow: 'POST' });
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY || !env.FEEDBACK_IP_SALT) {
    console.error('feedback: not configured');
    return reply(503);
  }

  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const ipHash = await hashIp(ip, env.FEEDBACK_IP_SALT);
  let allowed = true;
  if (env.FEEDBACK_RL) {
    try { allowed = (await env.FEEDBACK_RL.limit({ key: ipHash })).success; } catch { allowed = true; }
  } else {
    allowed = memoryLimit(ipHash, nowMs());
  }
  if (!allowed) return reply(429, { 'Retry-After': '60' });

  const ctype = (request.headers.get('content-type') || '').toLowerCase();
  if (!ctype.startsWith('application/json')) return reply(400);
  const body = await readJson(request);
  if (body === 'too-large') return reply(413);
  const row = validate(body);
  if (!row) return reply(400);

  try {
    const res = await fetchImpl(`${String(env.SUPABASE_URL).replace(/\/+$/, '')}/rest/v1/${TABLE}`, {
      method: 'POST',
      headers: {
        apikey: env.SUPABASE_SERVICE_KEY,
        Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify({ ...row, ip_hash: ipHash }),
    });
    if (!res.ok) {
      console.error(`feedback: insert failed ${res.status}`);
      return reply(503);
    }
  } catch {
    console.error('feedback: insert threw');
    return reply(503);
  }
  return reply(204);
}
