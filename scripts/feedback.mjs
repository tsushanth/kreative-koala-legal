#!/usr/bin/env node
// Read the in-app "Enjoying <App>?" answers stored by /api/feedback (src/feedback.mjs) in public.app_feedback.
//
//   node scripts/feedback.mjs                       last 7 days: yes/no counts per app and placement, and the "No" texts
//   node scripts/feedback.mjs --days 30             a longer window
//   node scripts/feedback.mjs --package com.listenai  one app (exact id)
//   node scripts/feedback.mjs --placement after_export  one placement (exact; "none" = rows sent without one)
//   node scripts/feedback.mjs --all                 every row in the window, not only rows with text
//   node scripts/feedback.mjs --json                raw rows as JSON
//
// Key: the outreach Supabase service key, read from the macOS Keychain (service name OUTREACH_SUPABASE_KEY, the same
// entry ~/outreach-sends uses) or the OUTREACH_SUPABASE_KEY environment variable. It is never printed.
// The table can also be read in the Supabase dashboard: project mlofjzlmncgnhxbiuemf > Table Editor > app_feedback.
import { execFileSync } from 'node:child_process';

const SUPABASE_URL = process.env.OUTREACH_SUPABASE_URL || 'https://mlofjzlmncgnhxbiuemf.supabase.co';

function key() {
  if (process.env.OUTREACH_SUPABASE_KEY) return process.env.OUTREACH_SUPABASE_KEY;
  try {
    return execFileSync('security', ['find-generic-password', '-s', 'OUTREACH_SUPABASE_KEY', '-w'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    console.error('No key: set OUTREACH_SUPABASE_KEY or add the Keychain entry OUTREACH_SUPABASE_KEY.');
    process.exit(2);
  }
}

function args(argv) {
  const out = { days: 7, pkg: null, placement: null, all: false, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--days') out.days = Number(argv[++i]);
    else if (a === '--package') out.pkg = argv[++i];
    else if (a === '--placement') out.placement = argv[++i];
    else if (a === '--all') out.all = true;
    else if (a === '--json') out.json = true;
    else { console.error(`Unknown argument: ${a}`); process.exit(2); }
  }
  if (!Number.isFinite(out.days) || out.days <= 0) { console.error('--days must be a positive number'); process.exit(2); }
  if (out.placement !== null && !/^[a-z0-9_]{1,40}$/.test(out.placement ?? '')) { console.error('--placement must match ^[a-z0-9_]{1,40}$ (or be "none")'); process.exit(2); }
  return out;
}

async function main() {
  const opt = args(process.argv.slice(2));
  const k = key();
  const since = new Date(Date.now() - opt.days * 86400_000).toISOString();
  const q = new URLSearchParams({
    select: 'created_at,package,placement,version_name,version_code,locale,answer,text,ip_hash',
    created_at: `gte.${since}`,
    order: 'created_at.desc',
    limit: '5000',
  });
  if (opt.pkg) q.set('package', `eq.${opt.pkg}`);
  if (opt.placement) q.set('placement', opt.placement === 'none' ? 'is.null' : `eq.${opt.placement}`);
  const res = await fetch(`${SUPABASE_URL}/rest/v1/app_feedback?${q}`, { headers: { apikey: k, Authorization: `Bearer ${k}` } });
  if (!res.ok) { console.error(`Supabase answered ${res.status}: ${await res.text()}`); process.exit(1); }
  const rows = await res.json();
  if (opt.json) { console.log(JSON.stringify(rows, null, 2)); return; }

  const filters = [opt.pkg, opt.placement && `placement ${opt.placement}`].filter(Boolean);
  console.log(`app_feedback, last ${opt.days} day(s)${filters.length ? `, ${filters.join(', ')}` : ''}: ${rows.length} answer(s)\n`);
  const place = (r) => r.placement ?? '(none)';
  const pct = (s) => `${Math.round((100 * s.yes) / (s.yes + s.no))}% yes`;
  const byPkg = new Map();
  for (const r of rows) {
    const s = byPkg.get(r.package) || { yes: 0, no: 0, rows: [], byPlace: new Map() };
    s[r.answer]++;
    s.rows.push(r);
    const p = s.byPlace.get(place(r)) || { yes: 0, no: 0 };
    p[r.answer]++;
    s.byPlace.set(place(r), p);
    byPkg.set(r.package, s);
  }
  for (const [pkg, s] of [...byPkg].sort((a, b) => b[1].rows.length - a[1].rows.length)) {
    console.log(`${pkg}  yes ${s.yes}  no ${s.no}  (${pct(s)})`);
    for (const [p, c] of [...s.byPlace].sort((a, b) => b[1].yes + b[1].no - (a[1].yes + a[1].no))) {
      console.log(`    ${p.padEnd(24)} yes ${c.yes}  no ${c.no}  (${pct(c)})`);
    }
    for (const r of s.rows) {
      if (!opt.all && !r.text) continue;
      const when = r.created_at.slice(0, 16).replace('T', ' ');
      const text = r.text ? ` "${r.text.replace(/\n/g, ' / ')}"` : '';
      console.log(`  ${when}Z  ${r.answer.padEnd(3)}  [${place(r)}]  ${r.version_name} (${r.version_code})  ${r.locale}  ip#${r.ip_hash?.slice(0, 6) ?? '-'}${text}`);
    }
  }
}

main().catch((e) => { console.error(e.message); process.exit(1); });
