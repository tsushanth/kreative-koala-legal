#!/usr/bin/env node
// Read the in-app "Enjoying <App>?" answers and the Chrome extension uninstall answers (/uninstalled page) stored by
// /api/feedback (src/feedback.mjs) in public.app_feedback.
//
//   node scripts/feedback.mjs                       last 7 days: yes/no/uninstall counts per app and placement, uninstall
//                                                   reasons per app, and the texts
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
import { EXTENSION_IDS, REASONS } from '../src/feedback.mjs';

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
    select: 'created_at,package,placement,version_name,version_code,locale,answer,text,ip_hash,reasons',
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
  const pct = (s) => (s.yes + s.no ? `  (${Math.round((100 * s.yes) / (s.yes + s.no))}% yes)` : '');
  const counts = (c) => [c.yes || c.no ? `yes ${c.yes}  no ${c.no}` : '', c.uninstall ? `uninstall ${c.uninstall}` : ''].filter(Boolean).join('  ');
  const blank = () => ({ yes: 0, no: 0, uninstall: 0 });
  const byPkg = new Map();
  for (const r of rows) {
    const s = byPkg.get(r.package) || { ...blank(), rows: [], byPlace: new Map(), reasons: new Map() };
    s[r.answer] = (s[r.answer] || 0) + 1;
    s.rows.push(r);
    const p = s.byPlace.get(place(r)) || blank();
    p[r.answer] = (p[r.answer] || 0) + 1;
    s.byPlace.set(place(r), p);
    for (const why of r.reasons || []) s.reasons.set(why, (s.reasons.get(why) || 0) + 1);
    byPkg.set(r.package, s);
  }
  const total = (c) => c.yes + c.no + c.uninstall;
  const label = (pkg) => (EXTENSION_IDS.has(pkg) ? `${EXTENSION_IDS.get(pkg)} (${pkg})` : pkg);
  for (const [pkg, s] of [...byPkg].sort((a, b) => b[1].rows.length - a[1].rows.length)) {
    console.log(`${label(pkg)}  ${counts(s)}${pct(s)}`);
    for (const [p, c] of [...s.byPlace].sort((a, b) => total(b[1]) - total(a[1]))) {
      console.log(`    ${p.padEnd(24)} ${counts(c)}${pct(c)}`);
    }
    if (s.uninstall) {
      const none = s.rows.filter((r) => r.answer === 'uninstall' && !(r.reasons || []).length).length;
      const parts = REASONS.filter((why) => s.reasons.has(why)).map((why) => `${why} ${s.reasons.get(why)}`);
      console.log(`    uninstall reasons: ${parts.length ? parts.join(', ') : '-'}${none ? `  (no reason ticked: ${none})` : ''}`);
    }
    for (const r of s.rows) {
      if (!opt.all && !r.text) continue;
      const when = r.created_at.slice(0, 16).replace('T', ' ');
      const text = r.text ? ` "${r.text.replace(/\n/g, ' / ')}"` : '';
      const why = r.reasons?.length ? `  {${r.reasons.join(',')}}` : '';
      console.log(`  ${when}Z  ${r.answer.padEnd(9)}  [${place(r)}]  ${r.version_name} (${r.version_code})  ${r.locale}  ip#${r.ip_hash?.slice(0, 6) ?? '-'}${why}${text}`);
    }
  }
}

main().catch((e) => { console.error(e.message); process.exit(1); });
