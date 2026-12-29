import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { handleFeedback, cleanPromptId, validate, cleanText, cleanPlacement, cleanReasons, packageAllowed, hashIp, _resetMemoryLimit, MAX_TEXT_CHARS, DAILY_CAP, utcDayStart, REASONS, EXTENSION_IDS } from '../src/feedback.mjs';
import worker from '../worker.js';

const URL_ = 'https://kreativekoala.llc/api/feedback';
const good = { package: 'com.kreativekoala.riddleverse', versionName: '201.3', versionCode: 2013, locale: 'en-US', answer: 'no', text: 'More levels' };
const ENV = { SUPABASE_URL: 'https://example.supabase.co/', SUPABASE_SERVICE_KEY: 'svc', FEEDBACK_IP_SALT: 'salt' };

// Fake Supabase: HEAD count requests answer with Content-Range */todayCount (recorded in f.counts); inserts go to f.calls.
function fakeFetch(status = 201, { todayCount = 0, countStatus = 200 } = {}) {
  const calls = [];
  const counts = [];
  const f = async (url, init) => {
    if (init.method === 'HEAD') {
      counts.push({ url, init });
      return new Response(null, { status: countStatus === 200 ? (status >= 400 ? status : 200) : countStatus, headers: { 'Content-Range': `*/${todayCount}` } });
    }
    calls.push({ url, init, body: JSON.parse(init.body) });
    return new Response(null, { status });
  };
  f.calls = calls;
  f.counts = counts;
  return f;
}
const post = (body, { ip = '203.0.113.7', ctype = 'application/json' } = {}) => new Request(URL_, {
  method: 'POST',
  headers: { 'content-type': ctype, 'CF-Connecting-IP': ip },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

beforeEach(() => _resetMemoryLimit());

test('valid answer: 204, one insert with snake_case columns, salted ip hash, no raw IP', async () => {
  const f = fakeFetch();
  const res = await handleFeedback(post(good), ENV, { fetchImpl: f });
  assert.equal(res.status, 204);
  assert.equal(res.headers.get('access-control-allow-origin'), null);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].url, 'https://example.supabase.co/rest/v1/app_feedback');
  assert.equal(f.calls[0].init.headers.Prefer, 'return=minimal');
  const b = f.calls[0].body;
  assert.deepEqual(Object.keys(b).sort(), ['answer', 'ip_hash', 'locale', 'package', 'placement', 'reasons', 'text', 'version_code', 'version_name']);
  assert.equal(b.placement, null);
  assert.equal(b.reasons, null);
  assert.equal(b.ip_hash, await hashIp('203.0.113.7', 'salt'));
  assert.match(b.ip_hash, /^[0-9a-f]{32}$/);
  assert.ok(!JSON.stringify(b).includes('203.0.113.7'));
  assert.notEqual(await hashIp('203.0.113.7', 'other'), b.ip_hash);
});

test('through worker.js the route is reached', async () => {
  const res = await worker.fetch(new Request(URL_, { method: 'GET' }), ENV);
  assert.equal(res.status, 405);
});

test('bad input is 400 and not stored', async () => {
  const bad = [
    { ...good, package: 'com.evil.app' },
    { ...good, package: 'com.kreativekoala' },
    { ...good, answer: 'maybe' },
    { ...good, versionCode: '12' },
    { ...good, versionCode: 1.5 },
    { ...good, versionCode: -1 },
    { ...good, versionName: '' },
    { ...good, versionName: 'x'.repeat(65) },
    { ...good, locale: 'not a locale' },
    { ...good, text: 42 },
    { package: good.package },
    [good],
  ];
  for (const b of bad) {
    const f = fakeFetch();
    const res = await handleFeedback(post(b, { ip: `198.51.100.${bad.indexOf(b)}` }), ENV, { fetchImpl: f });
    assert.equal(res.status, 400, JSON.stringify(b));
    assert.equal(f.calls.length, 0);
  }
  const f = fakeFetch();
  assert.equal((await handleFeedback(post('{not json', { ip: '198.51.100.200' }), ENV, { fetchImpl: f })).status, 400);
  assert.equal((await handleFeedback(post(good, { ip: '198.51.100.201', ctype: 'text/plain' }), ENV, { fetchImpl: f })).status, 400);
  assert.equal(f.calls.length, 0);
});

test('text: control characters stripped, capped at 2000, empty becomes null, missing is null', () => {
  assert.equal(cleanText('a\u0000b\u0007c\u202Ed\r\ne\tf'), 'abcd\ne\tf');
  assert.equal(cleanText('   \u0001  '), null);
  assert.equal(cleanText(null), null);
  assert.equal(Array.from(cleanText('😀'.repeat(2500))).length, MAX_TEXT_CHARS);
  const { text, ...noText } = good;
  assert.equal(validate(noText).text, null);
  assert.equal(validate({ ...good, extra: 1 }).package, good.package); // unknown fields ignored
});

test('every changelog feed has an explicit feedback policy', () => {
  // Apps that only open a mail draft stay closed to the HTTP endpoint. None today: the four factory apps send from
  // their next version (owner 2026-12-24).
  const emailOnly = new Set([]);
  for (const pkg of ['com.factory.babychronoinfantcaretracker', 'com.factory.momentsofexpectancy', 'com.factory.nutriwiseaidietcoach',
    'com.factory.scanswiftpro']) assert.ok(packageAllowed(pkg), pkg);
  assert.equal(packageAllowed('com.factory.unknown'), false);
  for (const p of ['com.kreativekoala.riddleverse', 'com.listenai', 'com.listenai.describe', 'com.appfactory.calcmasterpro', 'com.voxkey.ime',
    'com.securevox.app', 'com.leanhealthmd.leanhealth', 'com.launcher.ai', 'ai.simplyapply.app']) assert.ok(packageAllowed(p), p);
  for (const p of ['com.voxkey.ime2', 'com.launcher', 'org.kreativekoala.x', 'com.kreativekoala.', 'COM.listenai']) assert.ok(!packageAllowed(p), p);
  const dir = new URL('../changelog/', import.meta.url);
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.json'))) {
    const pkg = JSON.parse(readFileSync(new URL(f, dir), 'utf8')).package;
    if (emailOnly.has(pkg)) continue;
    assert.ok(packageAllowed(pkg), `changelog ${f} package ${pkg} not allowed`);
  }
});

test('rate limit: 11th request in a minute from one IP is 429 (memory fallback)', async () => {
  const f = fakeFetch();
  const statuses = [];
  for (let i = 0; i < 12; i++) statuses.push((await handleFeedback(post(good, { ip: '192.0.2.9' }), ENV, { fetchImpl: f, nowMs: () => 1_000_000 + i })).status);
  assert.deepEqual(statuses, [...Array(10).fill(204), 429, 429]);
  assert.equal((await handleFeedback(post(good, { ip: '192.0.2.10' }), ENV, { fetchImpl: f, nowMs: () => 1_000_020 })).status, 204);
  assert.equal((await handleFeedback(post(good, { ip: '192.0.2.9' }), ENV, { fetchImpl: f, nowMs: () => 1_061_000 })).status, 204);
});

test('platform limiter is keyed by the ip hash, not the raw IP', async () => {
  const keys = [];
  const env = { ...ENV, FEEDBACK_RL: { limit: async ({ key }) => { keys.push(key); return { success: false }; } } };
  const res = await handleFeedback(post(good), env, { fetchImpl: fakeFetch() });
  assert.equal(res.status, 429);
  assert.equal(keys[0], await hashIp('203.0.113.7', 'salt'));
});

test('oversized body 413; storage failure 503; missing config 503', async () => {
  assert.equal((await handleFeedback(post({ ...good, text: 'x'.repeat(20000) }), ENV, { fetchImpl: fakeFetch() })).status, 413);
  assert.equal((await handleFeedback(post(good, { ip: '192.0.2.50' }), ENV, { fetchImpl: fakeFetch(500) })).status, 503);
  assert.equal((await handleFeedback(post(good, { ip: '192.0.2.51' }), { SUPABASE_URL: 'x' }, { fetchImpl: fakeFetch() })).status, 503);
});

test('daily cap: at DAILY_CAP rows today the answer is 429 and nothing is stored; below it, stored', async () => {
  const now = Date.parse('2026-12-19T15:30:00Z');
  const full = fakeFetch(201, { todayCount: DAILY_CAP });
  const res = await handleFeedback(post(good, { ip: '192.0.2.70' }), ENV, { fetchImpl: full, nowMs: () => now });
  assert.equal(res.status, 429);
  assert.equal(res.headers.get('retry-after'), String(8.5 * 3600));
  assert.equal(full.calls.length, 0);
  assert.equal(full.counts.length, 1);
  assert.equal(full.counts[0].url, 'https://example.supabase.co/rest/v1/app_feedback?select=id&created_at=gte.2026-12-19T00%3A00%3A00Z');
  assert.equal(full.counts[0].init.headers.Prefer, 'count=exact');
  assert.equal(full.counts[0].init.headers.apikey, 'svc');

  const almost = fakeFetch(201, { todayCount: DAILY_CAP - 1 });
  assert.equal((await handleFeedback(post(good, { ip: '192.0.2.71' }), ENV, { fetchImpl: almost, nowMs: () => now })).status, 204);
  assert.equal(almost.calls.length, 1);
});

test('daily cap: a failed count does not block the insert (fail open); bad input never queries the count', async () => {
  const f = fakeFetch(201, { todayCount: DAILY_CAP, countStatus: 500 });
  assert.equal((await handleFeedback(post(good, { ip: '192.0.2.72' }), ENV, { fetchImpl: f })).status, 204);
  assert.equal(f.calls.length, 1);
  const g = fakeFetch(201, { todayCount: DAILY_CAP });
  assert.equal((await handleFeedback(post({ ...good, answer: 'maybe' }, { ip: '192.0.2.73' }), ENV, { fetchImpl: g })).status, 400);
  assert.equal(g.counts.length, 0);
  assert.equal(utcDayStart(Date.parse('2026-12-31T23:59:59Z')), '2026-12-31T00:00:00Z');
});

test('placement: valid is stored as sent', async () => {
  for (const p of ['after_export', 'settings', 'a', 'x'.repeat(40), 'step_2']) {
    _resetMemoryLimit();
    const f = fakeFetch();
    const res = await handleFeedback(post({ ...good, placement: p }), ENV, { fetchImpl: f });
    assert.equal(res.status, 204, p);
    assert.equal(f.calls[0].body.placement, p);
  }
});

test('placement: invalid is stored as "unknown", never a 400', async () => {
  for (const p of ['After_Export', 'after-export', 'x'.repeat(41), '', ' settings', 'a b', 42, true, {}, ['settings'], 'café']) {
    _resetMemoryLimit();
    const f = fakeFetch();
    const res = await handleFeedback(post({ ...good, placement: p }), ENV, { fetchImpl: f });
    assert.equal(res.status, 204, JSON.stringify(p));
    assert.equal(f.calls.length, 1);
    assert.equal(f.calls[0].body.placement, 'unknown', JSON.stringify(p));
  }
});

test('placement: missing or null is stored as null (older app versions)', async () => {
  const { placement, ...noPlacement } = { ...good, placement: 'x' };
  for (const b of [noPlacement, { ...good, placement: null }]) {
    _resetMemoryLimit();
    const f = fakeFetch();
    assert.equal((await handleFeedback(post(b), ENV, { fetchImpl: f })).status, 204);
    assert.equal(f.calls[0].body.placement, null);
  }
  assert.equal(cleanPlacement(undefined), null);
  assert.equal(cleanPlacement('home'), 'home');
  assert.equal(cleanPlacement('Home'), 'unknown');
});

test('placement: an invalid placement does not rescue an otherwise bad body', async () => {
  const f = fakeFetch();
  assert.equal((await handleFeedback(post({ ...good, answer: 'maybe', placement: 'settings' }), ENV, { fetchImpl: f })).status, 400);
  assert.equal(f.calls.length, 0);
});

test('privacy section 31 says where the question was shown is sent', () => {
  const html = readFileSync(new URL('../privacy.html', import.meta.url), 'utf8');
  const sec = html.slice(html.indexOf('id="enjoying-card"'), html.indexOf('id="laneready"'));
  assert.match(sec, /where in the app the question was shown/);
});

const UNINSTALL = { package: 'plghflfobpneelpjmmomlpnmaeldiioa', versionName: '4.0.1', versionCode: 0, locale: 'de-DE', answer: 'uninstall',
  placement: 'uninstall', reasons: ['too_slow', 'didnt_work_on_site'], text: 'Did not read PDFs' };

test('uninstall answer from an extension id: 204, reasons stored in fixed order', async () => {
  const f = fakeFetch();
  const res = await handleFeedback(post(UNINSTALL), ENV, { fetchImpl: f });
  assert.equal(res.status, 204);
  const b = f.calls[0].body;
  assert.equal(b.answer, 'uninstall');
  assert.equal(b.package, 'plghflfobpneelpjmmomlpnmaeldiioa');
  assert.equal(b.placement, 'uninstall');
  assert.deepEqual(b.reasons, ['didnt_work_on_site', 'too_slow']);
  assert.equal(b.text, 'Did not read PDFs');
  assert.equal(b.version_code, 0);
});

test('reasons: unknown, duplicate and non-string ids dropped; empty, missing or non-array is null; never a 400', async () => {
  assert.deepEqual(cleanReasons(['found_better', 'found_better', 'nope', 3, null, 'privacy_concern']), ['found_better', 'privacy_concern']);
  for (const r of [undefined, null, [], ['nope'], 'too_slow', { too_slow: true }, 7]) assert.equal(cleanReasons(r), null, JSON.stringify(r));
  for (const r of [['nope'], 'too_slow', 7]) {
    _resetMemoryLimit();
    const f = fakeFetch();
    assert.equal((await handleFeedback(post({ ...UNINSTALL, reasons: r }), ENV, { fetchImpl: f })).status, 204, JSON.stringify(r));
    assert.equal(f.calls[0].body.reasons, null);
  }
  assert.deepEqual(cleanReasons([...REASONS].reverse()), REASONS);
  assert.equal(REASONS.length, 6);
});

test('extension ids: all 19 allowed exactly; near misses are not', () => {
  assert.equal(EXTENSION_IDS.size, 19);
  for (const id of EXTENSION_IDS.keys()) { assert.match(id, /^[a-p]{32}$/); assert.ok(packageAllowed(id), id); }
  for (const p of ['plghflfobpneelpjmmomlpnmaeldiiob', 'PLGHFLFOBPNEELPJMMOMLPNMAELDIIOA', 'plghflfobpneelpjmmomlpnmaeldiioa ', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa']) {
    assert.ok(!packageAllowed(p), p);
  }
  assert.equal(validate({ ...UNINSTALL, package: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }), null);
  assert.equal(validate({ ...UNINSTALL, answer: 'Uninstall' }), null);
});

test('uninstalled page: reasons and extension ids match the server lists; posts to /api/feedback with answer uninstall', () => {
  const html = readFileSync(new URL('../uninstalled.html', import.meta.url), 'utf8');
  const js = readFileSync(new URL('../uninstalled.js', import.meta.url), 'utf8');
  const pageReasons = [...html.matchAll(/name="reason" value="([a-z_]+)"/g)].map((m) => m[1]);
  assert.deepEqual(pageReasons, REASONS);
  const pageIds = [...js.matchAll(/([a-p]{32}): '([^']+)'/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(new Map(pageIds), EXTENSION_IDS);
  assert.match(html, /maxlength="2000"/);
  assert.match(html, /<script src="\/uninstalled.js"><\/script>/);
  assert.ok(!/<script>/.test(html), 'no inline script (CSP script-src self)');
  assert.match(js, /answer: 'uninstall'/);
  assert.match(js, /placement: 'uninstall'/);
  assert.match(js, /fetch\('\/api\/feedback'/);
});

test('privacy section 31 mentions the uninstall page', () => {
  const html = readFileSync(new URL('../privacy.html', import.meta.url), 'utf8');
  const sec = html.slice(html.indexOf('id="enjoying-card"'), html.indexOf('id="laneready"'));
  assert.match(sec, /kreativekoala\.llc\/uninstalled/);
});

test('/uninstalled is served as a page with the CSP (assets binding)', async () => {
  const env = { ...ENV, ASSETS: { fetch: async () => new Response('<html></html>', { headers: { 'Content-Type': 'text/html' } }) } };
  const res = await worker.fetch(new Request('https://kreativekoala.llc/uninstalled?p=x&v=1'), env);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-security-policy'), /script-src 'self'/);
  assert.match(res.headers.get('content-security-policy'), /connect-src 'self'/);
});

// ---- CORS for our extensions (rating card in the popup / side panel) ----
import { extensionCors } from '../src/feedback.mjs';
test('extensionCors: only our extension ids get CORS headers', () => {
  assert.equal(extensionCors('chrome-extension://plghflfobpneelpjmmomlpnmaeldiioa')['Access-Control-Allow-Origin'], 'chrome-extension://plghflfobpneelpjmmomlpnmaeldiioa');
  assert.equal(extensionCors('chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'), null);
  assert.equal(extensionCors('https://evil.example'), null);
  assert.equal(extensionCors(null), null);
});
test('handleFeedback: preflight from our extension is 204 with CORS; from others still 405', async () => {
  const env = { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_KEY: 'k', FEEDBACK_IP_SALT: 's' };
  const ok = await handleFeedback(new Request('https://kreativekoala.llc/api/feedback', { method: 'OPTIONS', headers: { Origin: 'chrome-extension://pfoeoaeneabfdhdiibejegemmfcdlgij' } }), env);
  assert.equal(ok.status, 204);
  assert.equal(ok.headers.get('Access-Control-Allow-Origin'), 'chrome-extension://pfoeoaeneabfdhdiibejegemmfcdlgij');
  assert.equal(ok.headers.get('Access-Control-Allow-Headers'), 'Content-Type');
  const other = await handleFeedback(new Request('https://kreativekoala.llc/api/feedback', { method: 'OPTIONS', headers: { Origin: 'https://evil.example' } }), env);
  assert.equal(other.status, 405);
  assert.equal(other.headers.get('Access-Control-Allow-Origin'), null);
});
test('handleFeedback: a POST from our extension carries the CORS header on the answer', async () => {
  const env = { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_KEY: 'k', FEEDBACK_IP_SALT: 's' };
  const res = await handleFeedback(new Request('https://kreativekoala.llc/api/feedback', { method: 'POST', headers: { Origin: 'chrome-extension://pfoeoaeneabfdhdiibejegemmfcdlgij', 'Content-Type': 'text/plain' }, body: '{}' }), env);
  assert.equal(res.status, 400);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), 'chrome-extension://pfoeoaeneabfdhdiibejegemmfcdlgij');
});

test('prompt_id: the tap-time No is insert-or-nothing, the text post merges into the same row', async () => {
  const id = '0B6F7C1E-1111-4A2B-9C3D-123456789ABC';
  const f = fakeFetch();
  assert.equal((await handleFeedback(post({ ...good, text: null, prompt_id: id }), ENV, { fetchImpl: f })).status, 204);
  assert.equal((await handleFeedback(post({ ...good, text: 'More levels', prompt_id: id }), ENV, { fetchImpl: f })).status, 204);
  assert.equal(f.calls.length, 2);
  for (const c of f.calls) {
    assert.equal(c.url, 'https://example.supabase.co/rest/v1/app_feedback?on_conflict=prompt_id');
    assert.equal(c.body.prompt_id, id.toLowerCase());
  }
  assert.equal(f.calls[0].init.headers.Prefer, 'return=minimal,resolution=ignore-duplicates');
  assert.equal(f.calls[0].body.text, null);
  assert.equal(f.calls[1].init.headers.Prefer, 'return=minimal,resolution=merge-duplicates');
  assert.equal(f.calls[1].body.text, 'More levels');
});

test('prompt_id: missing or invalid is ignored (plain insert, never a 400)', async () => {
  for (const bad of [undefined, null, '', 'not-a-uuid', 42, '0b6f7c1e-1111-4a2b-9c3d-123456789abcd']) {
    const f = fakeFetch();
    const res = await handleFeedback(post({ ...good, prompt_id: bad }), ENV, { fetchImpl: f });
    assert.equal(res.status, 204, String(bad));
    assert.equal(f.calls[0].url, 'https://example.supabase.co/rest/v1/app_feedback');
    assert.equal(f.calls[0].init.headers.Prefer, 'return=minimal');
    assert.ok(!('prompt_id' in f.calls[0].body));
  }
  assert.equal(cleanPromptId('0b6f7c1e-1111-4a2b-9c3d-123456789abc'), '0b6f7c1e-1111-4a2b-9c3d-123456789abc');
});

// In-app No step (2026-12-23): one-tap reasons, optional text, context; merges into the No tap row.
const PID = '0f8fad5b-d9cb-469f-a165-70867728950e';
test('in-app No step: app reasons stored in fixed order, context kept, merge into the tap row', async () => {
  const f = fakeFetch();
  const body = { ...good, text: null, prompt_id: PID, reasons: ['other', 'something_broke', 'bogus', 'too_slow'], last_action: 'workout_finished', error_code: 'http_503' };
  assert.equal((await handleFeedback(post(body), ENV, { fetchImpl: f })).status, 204);
  const c = f.calls[0];
  assert.deepEqual(c.body.reasons, ['too_slow', 'something_broke', 'other']);
  assert.equal(c.body.last_action, 'workout_finished');
  assert.equal(c.body.error_code, 'http_503');
  assert.match(c.init.headers.Prefer, /merge-duplicates/);
});

test('in-app No step: bare tap still ignore-duplicates; invalid context dropped, never a 400', async () => {
  const f = fakeFetch();
  assert.equal((await handleFeedback(post({ ...good, text: null, prompt_id: PID }), ENV, { fetchImpl: f })).status, 204);
  assert.match(f.calls[0].init.headers.Prefer, /ignore-duplicates/);
  const g = fakeFetch();
  const bad = { ...good, text: null, prompt_id: PID, last_action: 'Has Spaces!', error_code: 'x'.repeat(41) };
  assert.equal((await handleFeedback(post(bad), ENV, { fetchImpl: g })).status, 204);
  assert.equal('last_action' in g.calls[0].body, false);
  assert.equal('error_code' in g.calls[0].body, false);
  assert.match(g.calls[0].init.headers.Prefer, /ignore-duplicates/);
});

// ---- device fields for robot filtering (2026-12-25)
test('device fields: absent = row unchanged; present = passed through; robot_suspect recomputed', async () => {
  const { cleanDevice, knownRobotModel } = await import('../src/feedback.mjs');
  const plain = validate(good);
  for (const k of ['device_model', 'sdk_int', 'installer', 'is_test_lab', 'robot_suspect', 'prtest']) assert.equal(k in plain, false);
  const row = validate({ ...good, device_model: 'SM-S901U', sdk_int: 34, installer: 'com.android.vending', is_test_lab: false, robot_suspect: false, prtest: 'true' });
  assert.deepEqual([row.device_model, row.sdk_int, row.installer, row.is_test_lab, row.robot_suspect, row.prtest], ['SM-S901U', 34, 'com.android.vending', false, false, true]);
  assert.equal(validate({ ...good, device_model: 'OnePlus OnePlus8Pro', sdk_int: 30, robot_suspect: false }).robot_suspect, true);
  assert.equal(validate({ ...good, installer: 'com.google.android.packageinstaller' }).robot_suspect, true);
  assert.equal(validate({ ...good, is_test_lab: true }).robot_suspect, true);
  assert.deepEqual(cleanDevice({ device_model: 'a\nb', sdk_int: '34', installer: 'not a pkg', is_test_lab: 'maybe' }), {});
  assert.equal(knownRobotModel('Pixel 8 Pro', 34), false);
  assert.equal(knownRobotModel('Google Pixel 8 Pro', 33), true);
});

test('device fields: a malformed value never costs the answer, and the insert body carries only the present fields', async () => {
  const f = fakeFetch();
  const res = await handleFeedback(post({ ...good, device_model: 42, sdk_int: 31, robot_suspect: 'nope' }), ENV, { fetchImpl: f });
  assert.equal(res.status, 204);
  assert.equal(f.calls[0].body.sdk_int, 31);
  assert.equal('device_model' in f.calls[0].body, false);
  assert.equal('robot_suspect' in f.calls[0].body, false);
});

test('device migration: every column nullable, view with security_invoker and the package filters, rollback drops them', () => {
  const m = readFileSync(new URL('../docs/feedback/migrations/20261225_app_feedback_device_columns.sql', import.meta.url), 'utf8');
  const r = readFileSync(new URL('../docs/feedback/migrations/20261225_app_feedback_device_columns.rollback.sql', import.meta.url), 'utf8');
  for (const c of ['device_model', 'sdk_int', 'installer', 'is_test_lab', 'robot_suspect', 'prtest']) {
    assert.match(m, new RegExp(`add column if not exists ${c} `));
    assert.match(r, new RegExp(`drop column if exists ${c};`));
  }
  assert.doesNotMatch(m, /(text|integer|boolean) not null/i);
  assert.match(m, /security_invoker = on/);
  for (const p of ["'%.prtest%'", "'%.debug'", "'%.dev'"]) assert.ok(m.includes(p), p);
});

// ---- answer context (2026-12-29)
test('ctx: absent = row unchanged; valid keys kept, bad ones dropped, install_hash copied to its column', async () => {
  const { cleanCtx } = await import('../src/feedback.mjs');
  const plain = validate(good);
  assert.equal('ctx' in plain, false);
  assert.equal('install_hash' in plain, false);
  const h = '0123456789abcdef0123456789abcdef';
  const row = validate({ ...good, ctx: { last_action: 'build', last_outcome: 'failed', session_n: 3, 'Bad Key': 'x', nested: { a: 1 }, long: 'y'.repeat(150), install_hash: h } });
  assert.deepEqual(row.ctx, { last_action: 'build', last_outcome: 'failed', session_n: '3', long: 'y'.repeat(100), install_hash: h });
  assert.equal(row.install_hash, h);
  assert.equal(validate({ ...good, ctx: { install_hash: 'not-a-hash' } }).install_hash, undefined);
  for (const bad of [null, 'x', [1], 42, {}, { 'A': 'b' }]) assert.equal(cleanCtx(bad), null);
  assert.equal(Object.keys(cleanCtx(Object.fromEntries([...Array(40).keys()].map((i) => [`k${i}`, 'v'])))).length, 25);
});

test('ctx: a malformed ctx never costs the answer; a valid one reaches the insert body', async () => {
  let f = fakeFetch();
  let res = await handleFeedback(post({ ...good, ctx: 'nope' }), ENV, { fetchImpl: f });
  assert.equal(res.status, 204);
  assert.equal('ctx' in f.calls[0].body, false);
  f = fakeFetch();
  res = await handleFeedback(post({ ...good, text: null, prompt_id: '0b6f7c1e-1111-4a2b-9c3d-123456789abc', ctx: { last_outcome: 'ok' } }), ENV, { fetchImpl: f });
  assert.equal(res.status, 204);
  assert.deepEqual(f.calls[0].body.ctx, { last_outcome: 'ok' });
});

test('ctx migration: nullable columns, the view rebuilt, rollback drops them', () => {
  const m = readFileSync(new URL('../docs/feedback/migrations/20261229_app_feedback_ctx.sql', import.meta.url), 'utf8');
  const r = readFileSync(new URL('../docs/feedback/migrations/20261229_app_feedback_ctx.rollback.sql', import.meta.url), 'utf8');
  for (const c of ['ctx', 'install_hash']) {
    assert.match(m, new RegExp(`add column if not exists ${c} `));
    assert.match(r, new RegExp(`drop column if exists ${c}`));
  }
  assert.match(m, /create or replace view public\.app_feedback_real with \(security_invoker = on\)/);
  assert.match(r, /create view public\.app_feedback_real with \(security_invoker = on\)/);
});
