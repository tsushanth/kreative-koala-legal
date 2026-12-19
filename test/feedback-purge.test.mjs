import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { purgeOldFeedback, retentionCutoff, RETENTION_MONTHS } from '../src/feedback-purge.mjs';
import worker from '../worker.js';

const ENV = { SUPABASE_URL: 'https://example.supabase.co/', SUPABASE_SERVICE_KEY: 'svc' };
const NOW = Date.parse('2026-12-19T09:17:00.000Z');

function quietLog() {
  const lines = { log: [], error: [] };
  return { lines, log: (m) => lines.log.push(m), error: (m) => lines.error.push(m) };
}

// Fake PostgREST DELETE: records calls, answers with the given status, Content-Range and body.
function fakeFetch({ status = 200, contentRange = '*/3', body = '[{"id":1},{"id":2},{"id":3}]', throws = false } = {}) {
  const calls = [];
  const f = async (url, init) => {
    calls.push({ url, init });
    if (throws) throw new TypeError('network');
    const headers = contentRange ? { 'Content-Range': contentRange, 'Content-Type': 'application/json' } : { 'Content-Type': 'application/json' };
    return new Response(status === 204 ? null : body, { status, headers });
  };
  f.calls = calls;
  return f;
}

test('retentionCutoff: 24 calendar months back, same time of day', () => {
  assert.equal(RETENTION_MONTHS, 24);
  assert.equal(retentionCutoff(NOW), '2024-12-19T09:17:00.000Z');
  assert.equal(retentionCutoff(Date.parse('2027-01-05T00:00:00Z')), '2025-01-05T00:00:00.000Z');
  // Day clamped to the target month's end, never rolled into the next month.
  assert.equal(retentionCutoff(Date.parse('2028-02-29T12:00:00Z')), '2026-02-28T12:00:00.000Z');
  assert.equal(retentionCutoff(Date.parse('2026-03-31T00:00:00Z'), 1), '2026-02-28T00:00:00.000Z');
  assert.equal(retentionCutoff(Date.parse('2026-01-15T00:00:00Z'), 13), '2024-12-15T00:00:00.000Z');
});

test('purge: one DELETE with created_at=lt.<cutoff>, service key, count from Content-Range, count logged', async () => {
  const f = fakeFetch({ contentRange: '*/3' });
  const log = quietLog();
  const r = await purgeOldFeedback(ENV, { fetchImpl: f, nowMs: () => NOW, log });
  assert.deepEqual(r, { ok: true, deleted: 3, cutoff: '2024-12-19T09:17:00.000Z' });
  assert.equal(f.calls.length, 1);
  const { url, init } = f.calls[0];
  assert.equal(init.method, 'DELETE');
  assert.equal(url, 'https://example.supabase.co/rest/v1/app_feedback?created_at=lt.2024-12-19T09%3A17%3A00.000Z&select=id');
  assert.equal(init.headers.apikey, 'svc');
  assert.equal(init.headers.Authorization, 'Bearer svc');
  assert.match(init.headers.Prefer, /count=exact/);
  assert.equal(log.lines.log.length, 1);
  assert.match(log.lines.log[0], /deleted 3 row\(s\) older than 2024-12-19T09:17:00.000Z/);
  assert.ok(!log.lines.log[0].includes('svc'), 'key never logged');
  assert.equal(log.lines.error.length, 0);
});

test('purge: zero rows is ok and logs 0', async () => {
  const log = quietLog();
  const r = await purgeOldFeedback(ENV, { fetchImpl: fakeFetch({ contentRange: '*/0', body: '[]' }), nowMs: () => NOW, log });
  assert.equal(r.ok, true);
  assert.equal(r.deleted, 0);
  assert.match(log.lines.log[0], /deleted 0 row/);
});

test('purge: without Content-Range the count comes from the returned ids', async () => {
  const r = await purgeOldFeedback(ENV, { fetchImpl: fakeFetch({ contentRange: null, body: '[{"id":7},{"id":8}]' }), nowMs: () => NOW, log: quietLog() });
  assert.equal(r.ok, true);
  assert.equal(r.deleted, 2);
});

test('purge: Supabase error, network error and missing config are not ok and never throw', async () => {
  for (const [env, f] of [[ENV, fakeFetch({ status: 401, body: '{}' })], [ENV, fakeFetch({ throws: true })], [{}, fakeFetch()]]) {
    const log = quietLog();
    const r = await purgeOldFeedback(env, { fetchImpl: f, nowMs: () => NOW, log });
    assert.equal(r.ok, false);
    assert.equal(r.deleted, null);
    assert.equal(log.lines.error.length, 1);
    assert.ok(!log.lines.error[0].includes('svc'));
  }
});

test('worker.js: scheduled handler exists next to fetch, and fetch still serves routes', async () => {
  assert.equal(typeof worker.fetch, 'function');
  assert.equal(typeof worker.scheduled, 'function');
  const res = await worker.fetch(new Request('https://kreativekoala.llc/api/feedback', { method: 'GET' }), ENV);
  assert.equal(res.status, 405);
  const redirect = await worker.fetch(new Request('http://kreativekoala.llc/privacy'), ENV);
  assert.equal(redirect.status, 301);
});

test('worker.js scheduled: calls Supabase via global fetch; throws when the purge fails', async () => {
  const realFetch = globalThis.fetch;
  const realLog = console.log;
  const realErr = console.error;
  console.log = () => {};
  console.error = () => {};
  try {
    const ok = fakeFetch({ contentRange: '*/1', body: '[{"id":1}]' });
    globalThis.fetch = ok;
    await worker.scheduled({ cron: '17 9 * * *', scheduledTime: NOW }, ENV, { waitUntil() {} });
    assert.equal(ok.calls.length, 1);
    assert.equal(ok.calls[0].init.method, 'DELETE');
    globalThis.fetch = fakeFetch({ status: 500, body: '{}' });
    await assert.rejects(worker.scheduled({ cron: '17 9 * * *', scheduledTime: NOW }, ENV, { waitUntil() {} }));
  } finally {
    globalThis.fetch = realFetch;
    console.log = realLog;
    console.error = realErr;
  }
});

test('wrangler.toml: exactly one [triggers] table with the daily purge cron', () => {
  const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
  assert.equal((toml.match(/^\[triggers\]\s*$/gm) || []).length, 1);
  assert.match(toml, /^crons = \["17 9 \* \* \*"\]$/m);
});
