// /api/feedback: the shared in-app "Enjoying <App>? Yes / No" answer from our Android apps (and, on No, the optional
// "What could be better?" text).
//
//   POST application/json {"package": str, "versionName": str, "versionCode": int, "locale": str,
//                          "answer": "yes"|"no"|"uninstall", "text": str|null, "placement": str (optional),
//                          "reasons": [str] (optional), "prompt_id": uuid (optional),
//                          "last_action": str (optional), "error_code": str (optional)}
//
// answer "uninstall" comes from the /uninstalled page (uninstalled.html) that our Chrome extensions open through
// chrome.runtime.setUninstallURL; package is then the extension's Chrome Web Store id (EXTENSION_IDS), versionCode 0.
// reasons: optional list of fixed ids (REASONS). Unknown ids, duplicates and non-strings are dropped and a missing,
// empty or non-array value is stored as null, so a reasons problem never costs an answer.
//
// placement: where in the app the question was shown (e.g. "after_export"), ^[a-z0-9_]{1,40}$. Optional and never a
// reason to reject: missing or null is stored as null (app versions from before placement), anything else that breaks the
// pattern is stored as "unknown", so no app version loses an answer over it.
//
// In-app No step (2026-12-23, owner-approved, RatingKit-Android :enjoy): after "No" the card offers one-tap reasons
// (APP_REASONS), optional text and Send. Send posts the same prompt_id again with reasons, text and two context fields:
// last_action (the last finished action the app recorded, ^[a-z0-9_]{1,40}$) and error_code (a failure code noted in the
// 10 minutes before, ^[A-Za-z0-9_.:-]{1,40}$). Both are optional and never a reason to reject: invalid values are dropped.
//
// prompt_id (2026-12-23, RatingKit-Android :enjoy): a random UUID per showing of the card, never a user or install id. The
// app posts a No the moment it is tapped (text null) and, if the person then sends text, posts again with the same prompt_id.
// The table keeps one row per prompt_id (unique index): a post without text inserts or does nothing if the row exists
// (PostgREST on_conflict + resolution=ignore-duplicates); a post with text inserts or merges into it (merge-duplicates), so
// the order of the two posts (retries) never matters and a No is never counted twice. A post that carries reasons or context
// but no text merges the same way. Invalid or missing: ignored, plain insert.
//
// Answers: 204 stored | 400 bad input | 405 wrong method | 413 too large | 429 rate limited or daily cap reached |
// 503 storage failed.
// Apps fire and forget, so the status codes are for us (tests, monitoring), not for them. No CORS: apps aren't browsers.
//
// Stored: one row in public.app_feedback (Supabase, outreach / SummaryAI project, the same one /unsubscribe writes to)
// via env.SUPABASE_URL + env.SUPABASE_SERVICE_KEY. The caller's IP is never stored: ip_hash is
// HMAC-SHA256(FEEDBACK_IP_SALT, ip), cut to 32 hex chars, and is also the rate-limit key (about 10 a minute).
// Overall daily cap: at most DAILY_CAP rows per UTC day in total (all apps, all callers), like /v1/ext-ping's
// MAX_ROWS_PER_DAY, so a flood from many addresses cannot fill the table. Before each insert the Worker asks Supabase
// for today's row count (HEAD + Prefer: count=exact, index app_feedback_created_idx); at or over the cap the answer is
// 429 and nothing is stored. Soft cap: concurrent posts can overshoot by a few. If the count fails, the insert is tried.
// Unknown extra fields are ignored so a newer library cannot lose answers; the six contract fields are validated
// (placement and reasons are optional and are never a reason for a 400, see above).
// Device fields (2026-12-25, owner-approved, robot filtering): device_model, sdk_int, installer, is_test_lab, robot_suspect,
// prtest at the top level of the body, all optional and never a reason to reject (a malformed value is dropped). Only the
// fields that are present are written, so the second post of a prompt (text merge) never blanks the first post's values.
// robot_suspect is stored as the app's guess OR Test Lab OR an installer other than Google Play OR a known store robot model.
// View public.app_feedback_real leaves those rows and .prtest/.debug/.dev packages out (docs/feedback/migrations/).
// Answer context (2026-12-29, owner request, privacy approval granted; RatingKit-Android :enjoy SessionTrail): an optional
// "ctx" object on the Yes / No tap post with what the person just did: ids, outcomes, counts and timings (last_action,
// last_outcome, last_error_code, last_duration_s, slowest_wait_s_session, failures_session, actions_session,
// secs_since_last_action, mins_since_install, session_n, network, app_build, install_hash, recent_actions). Never a reason to
// reject: keys must match ^[a-z][a-z0-9_]{0,39}$, values are strings or numbers cut to 100 characters, at most 25 keys, anything
// else is dropped. Stored as ctx jsonb; ctx.install_hash (32 hex: sha256 of a random id made on the phone, not Android ID or an
// ad id) is also kept in its own column install_hash so answers can be joined to an install's failures. Only written when
// present (the text merge never blanks it).
// Reading: scripts/feedback.mjs, or the Supabase table editor. Docs: docs/feedback/README.md.

export const MAX_BODY_BYTES = 16 * 1024;
export const MAX_TEXT_CHARS = 2000;
export const RATE_LIMIT_PER_MIN = 10;
export const TABLE = 'app_feedback';
export const DAILY_CAP = 5000;
export const PLACEMENT_RE = /^[a-z0-9_]{1,40}$/;
export const PLACEMENT_UNKNOWN = 'unknown';
export const PROMPT_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const ANSWERS = new Set(['yes', 'no', 'uninstall']);
// Fixed reason ids for the uninstall page. Keep in sync with uninstalled.html and the reasons check in docs/feedback/schema.sql.
export const REASONS = ['didnt_work_on_site', 'too_slow', 'missing_feature', 'found_better', 'privacy_concern', 'only_needed_once'];
// Fixed reason ids for the in-app No step ("Something broke" / "Too slow" / "Results were wrong" / "Missing something I need" /
// "Other"). too_slow and missing_feature are shared with the uninstall page. Keep in sync with RatingKit-Android :enjoy and
// the reasons check in docs/feedback/schema.sql.
export const APP_REASONS = ['something_broke', 'too_slow', 'wrong_results', 'missing_feature', 'other'];
export const ALL_REASONS = [...REASONS, ...APP_REASONS.filter((r) => !REASONS.includes(r))];
export const LAST_ACTION_RE = /^[a-z0-9_]{1,40}$/;
export const ERROR_CODE_RE = /^[A-Za-z0-9_.:-]{1,40}$/;
export const CTX_KEY_RE = /^[a-z][a-z0-9_]{0,39}$/;
export const CTX_MAX_KEYS = 25;
export const CTX_MAX_VALUE = 100;
export const INSTALL_HASH_RE = /^[0-9a-f]{32}$/;

/** Start of the UTC day containing nowMs, as an ISO timestamp (YYYY-MM-DDT00:00:00Z). */
export const utcDayStart = (nowMs) => `${new Date(nowMs).toISOString().slice(0, 10)}T00:00:00Z`;

// Package allowlist: exact ids and prefixes. Email-only changelog packages must stay excluded (test/feedback.test.mjs).
export const PACKAGE_PREFIXES = ['com.kreativekoala.', 'com.listenai', 'com.appfactory.', 'ai.simplyappl'];
export const PACKAGE_EXACT = new Set(['com.voxkey.ime', 'com.securevox.app', 'com.leanhealthmd.leanhealth', 'com.launcher.ai',
  // Factory apps that send the Enjoying? answer from their next version (owner 2026-12-24: Send with no email step).
  'com.factory.babychronoinfantcaretracker', 'com.factory.momentsofexpectancy', 'com.factory.nutriwiseaidietcoach', 'com.factory.scanswiftpro']);
// Our published Chrome Web Store items (publisher Kreative Koala, 19 live on 2026-12-19), for the /uninstalled page.
export const EXTENSION_IDS = new Map([
  ['plghflfobpneelpjmmomlpnmaeldiioa', 'Site Narrator'],
  ['pfoeoaeneabfdhdiibejegemmfcdlgij', 'VoxKey'],
  ['ocdeebjeffdjmfgmclnlphkhfdcdpdkf', 'SimplyApply'],
  ['miljjdgnpjdhpphaiamjemkbmnfldeph', 'Dayanchor'],
  ['agofopgagmemehdojkmbdfeidmpihaha', 'Hookshelf'],
  ['enfpjldiffojfogjccodfahgcebjgfnm', 'Inbox Drawer'],
  ['fdfjgfcekbdpdcokbjpfflbbopkgnabk', 'Onceshow'],
  ['nlgjllhhcmkejpegdiocdekhdimbfehe', 'SurfSense'],
  ['ipiaffdekmfoblckjodflbihaioiaklo', 'ScribeAI for YouTube'],
  ['cpmpiefmdemmkdpcbkaleflgghbkalac', 'No Code Chrome Extension builder'],
  ['mopeagkehpihcmcpdlkmmniofdiebllb', 'RiddleBot'],
  ['lncjhmkmfegldahlpoonaiikpdkbilnk', 'NotifyPal'],
  ['jnpnjhacafeofnnfckcldoopodnnbmck', 'GMail Buddy'],
  ['mdamjldjbmeephpegkdpjpfmmeflmjbe', 'Doc Buddy'],
  ['bjkjnfmcdmpjgfbmjbdenmoclbiegmoc', 'Sheet Buddy'],
  ['dookfnnmbamolfmbpbmggnbddddpemnf', 'Smart Job Assistant'],
  ['plncjkkpnlndknkpncaiimmlcpdcmoff', 'Smart Product Comparator'],
  ['akeffdjmhbagmfcpdchmgbkhbiieagak', 'Site Buddy'],
  ['fngihnfceggicjldpcjkaningfcpjlfh', 'Shop Buddy'],
]);
const PACKAGE_RE = /^[a-z][a-z0-9_]*(\.[a-zA-Z0-9_]+)+$/;
const LOCALE_RE = /^[A-Za-z]{2,8}([-_][A-Za-z0-9#]{1,8}){0,4}$/;
// Control characters except tab and newline; also C1 controls and bidi overrides/isolates.
const CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

export const isFeedbackPath = (pathname) => pathname === '/api/feedback' || pathname === '/api/feedback/';

const reply = (status, extra) => new Response(null, { status, headers: { 'Cache-Control': 'no-store', ...extra } });

export function packageAllowed(pkg) {
  if (typeof pkg === 'string' && EXTENSION_IDS.has(pkg)) return true;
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

/** Pure: missing/null placement is null; a valid one is kept; anything else becomes "unknown". Never rejects. */
export function cleanPlacement(placement) {
  if (placement === undefined || placement === null) return null;
  return typeof placement === 'string' && PLACEMENT_RE.test(placement) ? placement : PLACEMENT_UNKNOWN;
}

/** Pure: known reason ids in ALL_REASONS order (uninstall ids first), or null when there are none. Never rejects. */
export function cleanReasons(reasons) {
  if (!Array.isArray(reasons)) return null;
  const picked = ALL_REASONS.filter((r) => reasons.includes(r));
  return picked.length ? picked : null;
}

/** Pure: a UUID prompt id in lower case, or null (missing or invalid; never a reason to reject). */
export function cleanPromptId(id) {
  return typeof id === 'string' && PROMPT_ID_RE.test(id) ? id.toLowerCase() : null;
}

/** Pure: a context id matching re, or null (missing or invalid; never a reason to reject). */
export function cleanContext(value, re) {
  return typeof value === 'string' && re.test(value) ? value : null;
}

const MODEL_RE = /^[\x20-\x7E]{1,64}$/;
const flag = (v) => (v === true || v === 'true' ? true : v === false || v === 'false' ? false : null);

/** Known store robot models (owner rule 2026-12-25), Build.MODEL alone or after the manufacturer. Keep in step with the view. */
export function knownRobotModel(model, sdk) {
  if (!model) return false;
  const d = model.toLowerCase();
  const is = (m) => d === m.toLowerCase() || d.endsWith(` ${m.toLowerCase()}`);
  const word = (p) => d.startsWith(p) || d.includes(` ${p}`);
  if (sdk === 30 && ['OnePlus8Pro', 'IN2025', 'IN2023'].some(is)) return true;
  if ([30, 33, 35].includes(sdk) && is('Pixel 8 Pro')) return true;
  if (['HRY-LX1T', 'A0001'].some(is)) return true;
  return word('sdk_gphone') || word('generic') || word('qemu') || d.includes('emulator');
}

/** Pure: the device fields that are present and valid (snake_case columns); {} for an app that sends none. Never rejects. */
export function cleanDevice(input) {
  const out = {};
  const model = typeof input.device_model === 'string' && MODEL_RE.test(input.device_model.trim()) ? input.device_model.trim() : null;
  const sdk = Number.isInteger(input.sdk_int) && input.sdk_int >= 1 && input.sdk_int <= 99 ? input.sdk_int : null;
  const installer = typeof input.installer === 'string' && input.installer.length <= 100 && PACKAGE_RE.test(input.installer) ? input.installer : null;
  const testLab = flag(input.is_test_lab);
  const prtest = flag(input.prtest);
  const client = flag(input.robot_suspect);
  if (model !== null) out.device_model = model;
  if (sdk !== null) out.sdk_int = sdk;
  if (installer !== null) out.installer = installer;
  if (testLab !== null) out.is_test_lab = testLab;
  if (prtest !== null) out.prtest = prtest;
  const robot = client === true || testLab === true || (installer !== null && installer !== 'com.android.vending') || knownRobotModel(model, sdk);
  if (robot) out.robot_suspect = true;
  else if (client === false || model !== null || installer !== null) out.robot_suspect = false;
  return out;
}

/** Pure: the cleaned ctx object, or null when there is nothing valid (missing, not an object, all keys bad). Never rejects. */
export function cleanCtx(ctx) {
  if (!ctx || typeof ctx !== 'object' || Array.isArray(ctx)) return null;
  const out = {};
  let n = 0;
  for (const [k, v] of Object.entries(ctx)) {
    if (n >= CTX_MAX_KEYS) break;
    if (!CTX_KEY_RE.test(k)) continue;
    if (typeof v !== 'string' && !(typeof v === 'number' && Number.isFinite(v))) continue;
    const s = String(v).replace(CONTROL_RE, '').slice(0, CTX_MAX_VALUE);
    if (!s) continue;
    out[k] = s;
    n++;
  }
  return n ? out : null;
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
  if (!ANSWERS.has(answer)) return null;
  const text = cleanText(input.text);
  if (text === undefined) return null;
  const row = { package: pkg, version_name: vName, version_code: versionCode, locale, answer, text, placement: cleanPlacement(input.placement), reasons: cleanReasons(input.reasons) };
  const promptId = cleanPromptId(input.prompt_id);
  if (promptId) row.prompt_id = promptId;
  const lastAction = cleanContext(input.last_action, LAST_ACTION_RE);
  if (lastAction) row.last_action = lastAction;
  const errorCode = cleanContext(input.error_code, ERROR_CODE_RE);
  if (errorCode) row.error_code = errorCode;
  Object.assign(row, cleanDevice(input));
  const ctx = cleanCtx(input.ctx);
  if (ctx) {
    row.ctx = ctx;
    if (INSTALL_HASH_RE.test(ctx.install_hash || '')) row.install_hash = ctx.install_hash;
  }
  return row;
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

/** Rows created at or after sinceIso, from PostgREST's Content-Range header (star, slash, total); null when the count is unavailable. */
export async function countSince(base, auth, sinceIso, fetchImpl) {
  try {
    const res = await fetchImpl(`${base}?select=id&created_at=gte.${encodeURIComponent(sinceIso)}`, {
      method: 'HEAD',
      headers: { ...auth, Prefer: 'count=exact' },
    });
    if (!res.ok) return null;
    const m = /\/(\d+)$/.exec(res.headers.get('content-range') || '');
    return m ? Number(m[1]) : null;
  } catch {
    return null;
  }
}

/**
 * The route. env: SUPABASE_URL, SUPABASE_SERVICE_KEY, FEEDBACK_IP_SALT (secrets), FEEDBACK_RL (optional rate limiter).
 */
// CORS for our own extensions only: the rating card's "Enjoying?" answer is posted from the extension popup / side panel
// (origin chrome-extension://<id>), which has no host permission for this site. Only ids in EXTENSION_IDS get the
// headers (and a 204 to the preflight); every other origin is answered exactly as before.
const EXT_ORIGIN_RE = /^chrome-extension:\/\/([a-p]{32})$/;
export function extensionCors(origin) {
  const m = EXT_ORIGIN_RE.exec(origin || '');
  if (!m || !EXTENSION_IDS.has(m[1])) return null;
  return { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400', Vary: 'Origin' };
}

export async function handleFeedback(request, env, opts = {}) {
  const cors = extensionCors(request.headers.get('Origin'));
  if (cors && request.method === 'OPTIONS') return reply(204, cors);
  const res = await handleFeedbackInner(request, env, opts);
  if (!cors) return res;
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(cors)) headers.set(k, v);
  return new Response(res.body, { status: res.status, headers });
}

async function handleFeedbackInner(request, env, { fetchImpl = fetch, nowMs = () => Date.now() } = {}) {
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

  const base = `${String(env.SUPABASE_URL).replace(/\/+$/, '')}/rest/v1/${TABLE}`;
  const auth = { apikey: env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}` };
  const today = await countSince(base, auth, utcDayStart(nowMs()), fetchImpl);
  if (today !== null && today >= DAILY_CAP) {
    console.error('feedback: daily cap reached');
    return reply(429, { 'Retry-After': String(Math.ceil((Date.parse(utcDayStart(nowMs())) + 86_400_000 - nowMs()) / 1000)) });
  }

  try {
    // One row per prompt_id: a bare tap is insert-or-nothing; text, reasons or context is insert-or-merge (see the header).
    const url = row.prompt_id ? `${base}?on_conflict=prompt_id` : base;
    const carries = row.text || row.reasons || row.last_action || row.error_code;
    const prefer = row.prompt_id ? `return=minimal,resolution=${carries ? 'merge-duplicates' : 'ignore-duplicates'}` : 'return=minimal';
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json', Prefer: prefer },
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
