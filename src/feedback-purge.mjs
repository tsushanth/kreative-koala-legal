// Daily retention purge for public.app_feedback (the /api/feedback answers; src/feedback.mjs, docs/feedback/README.md).
// Run by the Worker's cron trigger (wrangler.toml [triggers], scheduled handler in worker.js).
//
// The privacy policy (section 31, "Enjoying the app?" card) says answers are kept for up to 24 months, so each run
// deletes every row with created_at older than RETENTION_MONTHS before now:
//   DELETE /rest/v1/app_feedback?created_at=lt.<ISO cutoff>   (service key; Prefer: return=representation,count=exact)
// The deleted count is read from PostgREST's Content-Range (*/N), or from the returned ids if that header is missing.
// Only the count is logged, never row contents or keys.

import { TABLE } from './feedback.mjs';

export const RETENTION_MONTHS = 24;

/**
 * Pure: nowMs minus `months` calendar months, as an ISO timestamp. The day is clamped to the target month's last day
 * (31 Mar -> 28/29 Feb), so the cutoff is never later than the true calendar date and no row younger than that is hit.
 */
export function retentionCutoff(nowMs, months = RETENTION_MONTHS) {
  const d = new Date(nowMs);
  const total = d.getUTCFullYear() * 12 + d.getUTCMonth() - months;
  const year = Math.floor(total / 12);
  const month = total - year * 12;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const day = Math.min(d.getUTCDate(), lastDay);
  return new Date(Date.UTC(year, month, day, d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds())).toISOString();
}

/**
 * Deletes rows older than the cutoff. Returns { ok, deleted, cutoff } (deleted is null when unknown).
 * env: SUPABASE_URL, SUPABASE_SERVICE_KEY. Never throws.
 */
export async function purgeOldFeedback(env, { fetchImpl = fetch, nowMs = () => Date.now(), log = console } = {}) {
  const cutoff = retentionCutoff(nowMs());
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY) {
    log.error('feedback-purge: not configured (SUPABASE_URL / SUPABASE_SERVICE_KEY missing)');
    return { ok: false, deleted: null, cutoff };
  }
  const base = `${String(env.SUPABASE_URL).replace(/\/+$/, '')}/rest/v1/${TABLE}`;
  const url = `${base}?created_at=lt.${encodeURIComponent(cutoff)}&select=id`;
  let res;
  try {
    res = await fetchImpl(url, {
      method: 'DELETE',
      headers: {
        apikey: env.SUPABASE_SERVICE_KEY,
        Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}`,
        Prefer: 'return=representation,count=exact',
      },
    });
  } catch (e) {
    log.error(`feedback-purge: request failed (${e && e.name ? e.name : 'error'}), cutoff ${cutoff}`);
    return { ok: false, deleted: null, cutoff };
  }
  if (!res.ok) {
    log.error(`feedback-purge: Supabase answered ${res.status}, cutoff ${cutoff}`);
    return { ok: false, deleted: null, cutoff };
  }
  let deleted = null;
  const m = /\/(\d+)$/.exec(res.headers.get('content-range') || '');
  if (m) {
    deleted = Number(m[1]);
  } else {
    try {
      const rows = await res.json();
      if (Array.isArray(rows)) deleted = rows.length;
    } catch { /* count stays unknown */ }
  }
  log.log(`feedback-purge: deleted ${deleted === null ? 'an unknown number of' : deleted} row(s) older than ${cutoff}`);
  return { ok: true, deleted, cutoff };
}
