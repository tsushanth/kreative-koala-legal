import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { handleExtPing, validate, utcDay, EXTENSIONS, MAX_ROWS_PER_DAY } from '../src/extping.mjs';
import worker from '../worker.js';

const SCHEMA = readFileSync(new URL('../docs/ext-ping/schema.sql', import.meta.url), 'utf8');
const URL_ = 'https://kreativekoala.llc/v1/ext-ping';
const DAY1 = () => new Date('2026-12-11T23:59:59Z');
const DAY2 = () => new Date('2026-12-12T00:00:00Z');

// A D1-shaped wrapper over real SQLite, so the upsert statement itself is what runs.
function makeDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(SCHEMA);
  const d1 = { prepare: (sql) => ({ bind: (...args) => ({ run: async () => { db.prepare(sql).run(...args); return { success: true }; } }) }) };
  return { db, d1, rows: () => db.prepare('SELECT day, ext, version, lang, n FROM ext_daily ORDER BY day, ext, version, lang').all().map((r) => ({ ...r })) };
}
const post = (body, init = {}) => new Request(URL_, { method: 'POST', headers: { 'content-type': 'text/plain;charset=UTF-8' }, body: typeof body === 'string' ? body : JSON.stringify(body), ...init });
const good = { ext: 'simplyapply', version: '1.6.7', lang: 'en-US' };

test('a valid POST is counted: 204, CORS *, one row for the UTC day', async () => {
  const { d1, rows } = makeDb();
  const res = await handleExtPing(post(good), { DB: d1 }, { now: DAY1 });
  assert.equal(res.status, 204);
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
  assert.deepEqual(rows(), [{ day: '2026-12-11', ext: 'simplyapply', version: '1.6.7', lang: 'en-US', n: 1 }]);
});

test('the same key counts up; a new day, version or language is a new row; stored fields are only day/ext/version/lang/n', async () => {
  const { d1, rows } = makeDb();
  const env = { DB: d1 };
  await handleExtPing(post(good), env, { now: DAY1 });
  await handleExtPing(post(good), env, { now: DAY1 });
  await handleExtPing(post(good), env, { now: DAY2 });
  await handleExtPing(post({ ...good, version: '1.6.8' }), env, { now: DAY2 });
  await handleExtPing(post({ ...good, lang: 'de' }), env, { now: DAY2 });
  assert.deepEqual(rows().map((r) => [r.day, r.version, r.lang, r.n]), [
    ['2026-12-11', '1.6.7', 'en-US', 2],
    ['2026-12-12', '1.6.7', 'de', 1],
    ['2026-12-12', '1.6.7', 'en-US', 1],
    ['2026-12-12', '1.6.8', 'en-US', 1],
  ]);
  assert.deepEqual(Object.keys(rows()[0]).sort(), ['day', 'ext', 'lang', 'n', 'version']);
});

test('GET with exactly the three fields is counted too', async () => {
  const { d1, rows } = makeDb();
  const res = await handleExtPing(new Request(`${URL_}?ext=voxkey&version=5.0.2&lang=pt-BR`), { DB: d1 }, { now: DAY1 });
  assert.equal(res.status, 204);
  assert.deepEqual(rows().map((r) => [r.ext, r.version, r.lang, r.n]), [['voxkey', '5.0.2', 'pt-BR', 1]]);
});

test('every allowlisted extension is accepted and nothing else', async () => {
  assert.deepEqual([...EXTENSIONS].sort(), ['dayanchor', 'hookshelf', 'inbox-drawer', 'simplyapply', 'voxkey']);
  for (const ext of EXTENSIONS) assert.ok(validate({ ext, version: '0.1.0', lang: 'en' }), ext);
});

test('rejects (400, nothing stored): unknown ext, bad version, bad lang, extra or missing fields, wrong types, bad JSON', async () => {
  const bad = [
    { ...good, ext: 'onceshow' },
    { ...good, ext: 'SimplyApply' },
    { ...good, version: '1.6' },
    { ...good, version: '1.6.7-beta' },
    { ...good, version: '1.6.7 ' },
    { ...good, version: '<script>' },
    { ...good, lang: 'english-united-states-of-america' },
    { ...good, lang: 'en_US' },
    { ...good, lang: '' },
    { ...good, extra: 'x' },
    { ...good, id: 'abc' },
    { ext: good.ext, version: good.version },
    { ...good, version: 167 },
    { ...good, lang: ['en'] },
    [good],
    null,
    'text',
  ];
  for (const b of bad) {
    const { d1, rows } = makeDb();
    const res = await handleExtPing(post(JSON.stringify(b)), { DB: d1 }, { now: DAY1 });
    assert.equal(res.status, 400, JSON.stringify(b));
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
    assert.deepEqual(rows(), [], JSON.stringify(b));
  }
  for (const body of ['', 'not json', '{', '{"ext":"voxkey","version":"1.0.0","lang":"en"} trailing']) {
    const { d1, rows } = makeDb();
    assert.equal((await handleExtPing(post(body), { DB: d1 }, { now: DAY1 })).status, 400, body);
    assert.deepEqual(rows(), []);
  }
});

test('GET with extra, repeated or missing parameters is rejected', async () => {
  const { d1, rows } = makeDb();
  const env = { DB: d1 };
  for (const q of ['ext=voxkey&version=5.0.2', 'ext=voxkey&version=5.0.2&lang=en&x=1', 'ext=voxkey&ext=voxkey&version=5.0.2&lang=en', '']) {
    const res = await handleExtPing(new Request(`${URL_}${q ? `?${q}` : ''}`), env, { now: DAY1 });
    assert.equal(res.status, 400, q);
  }
  assert.deepEqual(rows(), []);
});

test('an oversized body is refused with 413 without being counted', async () => {
  const { d1, rows } = makeDb();
  const res = await handleExtPing(post(JSON.stringify({ ...good, lang: 'en' }) + ' '.repeat(400)), { DB: d1 }, { now: DAY1 });
  assert.equal(res.status, 413);
  assert.deepEqual(rows(), []);
});

test('OPTIONS answers the preflight; other methods get 405; neither touches the database', async () => {
  const { d1, rows } = makeDb();
  const env = { DB: d1 };
  const pre = await handleExtPing(new Request(URL_, { method: 'OPTIONS' }), env);
  assert.equal(pre.status, 204);
  assert.match(pre.headers.get('access-control-allow-methods'), /POST/);
  assert.match(pre.headers.get('access-control-allow-headers'), /Content-Type/i);
  for (const method of ['PUT', 'DELETE', 'PATCH']) assert.equal((await handleExtPing(new Request(URL_, { method, body: '{}' }), env)).status, 405, method);
  assert.deepEqual(rows(), []);
});

test('rate limited callers get 429 and are not counted; the limiter key is the caller address and is never stored', async () => {
  const { d1, rows, db } = makeDb();
  const seen = [];
  const limiter = { limit: async ({ key }) => { seen.push(key); return { success: false }; } };
  const res = await handleExtPing(post(good, { headers: { 'content-type': 'text/plain', 'CF-Connecting-IP': '203.0.113.9' } }), { DB: d1, EXT_PING_RL: limiter }, { now: DAY1 });
  assert.equal(res.status, 429);
  assert.deepEqual(seen, ['203.0.113.9']);
  assert.deepEqual(rows(), []);
  // allowed: counted, and the address appears nowhere in the stored data
  const ok = { limit: async () => ({ success: true }) };
  await handleExtPing(post(good, { headers: { 'content-type': 'text/plain', 'CF-Connecting-IP': '203.0.113.9' } }), { DB: d1, EXT_PING_RL: ok }, { now: DAY1 });
  assert.equal(JSON.stringify(db.prepare('SELECT * FROM ext_daily').all()).includes('203.0.113'), false);
  assert.equal(rows()[0].n, 1);
});

test('a limiter failure does not block counting', async () => {
  const { d1, rows } = makeDb();
  const broken = { limit: async () => { throw new Error('down'); } };
  assert.equal((await handleExtPing(post(good), { DB: d1, EXT_PING_RL: broken }, { now: DAY1 })).status, 204);
  assert.equal(rows()[0].n, 1);
});

test('row cap: once a day has MAX_ROWS_PER_DAY rows, new keys are dropped but existing rows keep counting', async () => {
  const { db, d1, rows } = makeDb();
  const ins = db.prepare("INSERT INTO ext_daily (day, ext, version, lang, n) VALUES ('2026-12-11', 'voxkey', ?, 'en', 1)");
  db.exec('BEGIN');
  for (let i = 0; i < MAX_ROWS_PER_DAY; i++) ins.run(`${1 + (i % 9999)}.${Math.floor(i / 9999)}.0`);
  db.exec('COMMIT');
  const before = rows().length;
  assert.equal(before, MAX_ROWS_PER_DAY);
  await handleExtPing(post({ ext: 'hookshelf', version: '9.9.9', lang: 'fr' }), { DB: d1 }, { now: DAY1 });
  assert.equal(rows().length, before, 'a new key past the cap is dropped');
  await handleExtPing(post({ ext: 'voxkey', version: '1.0.0', lang: 'en' }), { DB: d1 }, { now: DAY1 });
  assert.equal(rows().find((r) => r.version === '1.0.0').n, 2, 'an existing key still counts');
  await handleExtPing(post({ ext: 'hookshelf', version: '9.9.9', lang: 'fr' }), { DB: d1 }, { now: DAY2 });
  assert.equal(rows().filter((r) => r.day === '2026-12-12').length, 1, 'the next day starts fresh');
});

test('a database failure still answers 204 (the extension never sees an error page)', async () => {
  const dead = { prepare: () => ({ bind: () => ({ run: async () => { throw new Error('d1 down'); } }) }) };
  assert.equal((await handleExtPing(post(good), { DB: dead }, { now: DAY1 })).status, 204);
});

test('utcDay uses UTC, not local time', () => {
  assert.equal(utcDay(new Date('2026-12-11T23:59:59Z')), '2026-12-11');
  assert.equal(utcDay(new Date('2026-12-12T00:00:00Z')), '2026-12-12');
  assert.equal(utcDay(new Date('2026-12-11T16:00:00-08:00')), '2026-12-12');
});

test('through the Worker: routed before the static assets, with no security-header rewrite of the empty answer, and a trailing slash works', async () => {
  const { d1, rows } = makeDb();
  const assets = { fetch: async () => { throw new Error('assets must not be asked'); } };
  const res = await worker.fetch(post(good), { DB: d1, ASSETS: assets });
  assert.equal(res.status, 204);
  const res2 = await worker.fetch(new Request(`${URL_}/`, { method: 'POST', body: JSON.stringify(good) }), { DB: d1, ASSETS: assets });
  assert.equal(res2.status, 204);
  assert.equal(rows()[0].n, 2);
});

test('the module never logs and never reads headers other than content-length, content-type and the limiter key', () => {
  const src = readFileSync(new URL('../src/extping.mjs', import.meta.url), 'utf8');
  assert.equal(/console\./.test(src), false);
  const headerReads = [...src.matchAll(/headers\.get\('([^']+)'\)/g)].map((m) => m[1].toLowerCase()).sort();
  assert.deepEqual(headerReads, ['cf-connecting-ip', 'content-length']);
});

test('VoxKey Chrome privacy page: approved usage-count line, version and date, and no longer says there is no analytics', () => {
  const html = readFileSync(new URL('../voxkey-chrome/privacy.html', import.meta.url), 'utf8');
  assert.ok(html.includes('<h2>Usage count</h2>\n<p>Once a day the extension sends its name, its version number and your browser language to our server so we can count how many people use it. It sends no browsing history, no page content and no personal information, and it uses no identifier that follows you from one day to the next.</p>'));
  assert.match(html, /Last updated 2026-12-19\./);
  assert.match(html, /version 5\.0\.4/);
  assert.match(html, /Enjoying VoxKey\?/);
  assert.doesNotMatch(html, /Version 5\.0\.0 has no analytics/);
});
