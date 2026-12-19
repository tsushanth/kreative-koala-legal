import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { listFeeds, loadFeed, validate, playNotes, email, findRelease } from '../scripts/changelog.mjs';
import worker from '../worker.js';

const require = createRequire(import.meta.url);
const KK = require('../changelog/whatsnew.js');

test('every feed is valid', () => {
  const feeds = listFeeds();
  assert.ok(feeds.length >= 2);
  for (const p of feeds) assert.deepEqual(validate(loadFeed(p), p), [], p);
});

test('validate catches the usual mistakes', () => {
  const base = { schema: 1, app: 'X', package: 'com.x', platform: 'android', releases: [
    { versionCode: 2, versionName: '1.1', date: '2026-12-19', status: 'live', importance: 'normal', notes: { en: ['Fixed PR #12 refactor'] } },
    { versionCode: 2, versionName: '', date: '19/12', status: 'done', importance: 'urgent', notes: { de: ['x'] } },
  ] };
  const errs = validate(base, 'com.other').join('\n');
  for (const m of ['must equal the file name', 'jargon', 'duplicated', 'newest first', 'versionName', 'YYYY-MM-DD', 'pending or live', 'normal or high', 'notes.en']) {
    assert.match(errs, new RegExp(m));
  }
});

test('play notes stay under 500 chars and map locales', () => {
  const r = { notes: { en: Array(6).fill('x'.repeat(150)), 'pt-BR': ['Oi'], id: ['Halo'] } };
  const n = playNotes(r);
  assert.ok(n['en-US'].length <= 500);
  assert.equal(n['en-US'].split('\n').length, 3);
  assert.equal(n['pt-BR'], '\u2022 Oi');
  assert.equal(n.id, '\u2022 Halo');
});

test('email copy is signed by the app team and escapes html', () => {
  const feed = loadFeed('com.appfactory.calcmasterpro');
  const m = email(feed, findRelease(feed, 11));
  assert.equal(m.subject, "What's new in CalcMaster Pro 1.3.6");
  assert.match(m.text, /The CalcMaster Pro team$/);
  assert.match(m.text, /play\.google\.com\/store\/apps\/details\?id=com\.appfactory\.calcmasterpro/);
  const h = email({ ...feed, app: 'A<b>' }, { versionName: '1', notes: { en: ['<script>'] } }).html;
  assert.ok(!h.includes('<script>') && h.includes('&lt;script&gt;'));
});

test('web snippet: first visit records silently, later shows only unseen live releases', () => {
  const rel = [
    { versionCode: 3, status: 'pending', notes: { en: ['c'] } },
    { versionCode: 2, status: 'live', notes: { en: ['b'] } },
    { versionCode: 1, status: 'live', notes: { en: ['a'] } },
  ];
  assert.deepEqual(KK.unseen(rel, 0), { show: [], record: 2 });
  assert.deepEqual(KK.unseen(rel, 1).show.map((r) => r.versionCode), [2]);
  assert.deepEqual(KK.unseen(rel, 2).show, []);
  assert.deepEqual(KK.pickNotes({ en: ['e'], 'pt-BR': ['p'] }, 'pt-PT'), ['p']);
  assert.deepEqual(KK.pickNotes({ en: ['e'] }, 'fr'), ['e']);
  assert.equal(KK.compareVersions('1.10.0', '1.9'), 1);
});

test('extension: badge only on update, never on install', () => {
  const calls = [];
  const api = { runtime: { getManifest: () => ({ version: '1.2.0' }) }, storage: { local: { set: (o) => calls.push(['set', o]) } }, action: { setBadgeText: (o) => calls.push(['badge', o]) } };
  KK.ext.onInstalled({ reason: 'install' }, api);
  assert.equal(calls.length, 0);
  KK.ext.onInstalled({ reason: 'update', previousVersion: '1.1.0' }, api);
  assert.deepEqual(calls, [['set', { kkwnPending: '1.2.0' }], ['badge', { text: 'NEW' }]]);
});

test('worker adds CORS and a short cache to /changelog/ only', async () => {
  const env = { ASSETS: { fetch: async () => new Response('{}', { headers: { 'Content-Type': 'application/json' } }) } };
  const a = await worker.fetch(new Request('https://kreativekoala.llc/changelog/com.listenai.json'), env);
  assert.equal(a.headers.get('Access-Control-Allow-Origin'), '*');
  assert.equal(a.headers.get('Cache-Control'), 'public, max-age=300');
  const b = await worker.fetch(new Request('https://kreativekoala.llc/products.json'), env);
  assert.equal(b.headers.get('Access-Control-Allow-Origin'), null);
});
