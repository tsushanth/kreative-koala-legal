#!/usr/bin/env node
// Read the in-app "Enjoying <App>?" answers stored by /api/feedback (src/feedback.mjs) in public.app_feedback.
//
//   node scripts/feedback.mjs                       last 7 days: per-app yes/no counts, then the "No" texts
//   node scripts/feedback.mjs --days 30             a longer window
//   node scripts/feedback.mjs --package com.listenai  one app (exact id)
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
  const out = { days: 7, pkg: null, all: false, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--days') out.days = Number(argv[++i]);
    else if (a === '--package') out.pkg = argv[++i];
    else if (a === '--all') out.all = true;
    else if (a === '--json') out.json = true;
    else { console.error(`Unknown argument: ${a}`); process.exit(2); }
  }
  if (!Number.isFinite(out.days) || out.days <= 0) { console.error('--days must be a positive number'); process.exit(2); }
  return out;
}

async function main() {
  const opt = args(process.argv.slice(2));
  const k = key();
  const since = new Date(Date.now() - opt.days * 86400_000).toISOString();
  const q = new URLSearchParams({
    select: 'created_at,package,version_name,version_code,locale,answer,text,ip_hash',
    created_at: `gte.${since}`,
    order: 'created_at.desc',
    limit: '5000',
  });
  if (opt.pkg) q.set('package', `eq.${opt.pkg}`);
  const res = await fetch(`${SUPABASE_URL}/rest/v1/app_feedback?${q}`, { headers: { apikey: k, Authorization: `Bearer ${k}` } });
  if (!res.ok) { console.error(`Supabase answered ${res.status}: ${await res.text()}`); process.exit(1); }
  const rows = await res.json();
  if (opt.json) { console.log(JSON.stringify(rows, null, 2)); return; }

  console.log(`app_feedback, last ${opt.days} day(s)${opt.pkg ? `, ${opt.pkg}` : ''}: ${rows.length} answer(s)\n`);
  const byPkg = new Map();
  for (const r of rows) {
    const s = byPkg.get(r.package) || { yes: 0, no: 0, rows: [] };
    s[r.answer]++;
    s.rows.push(r);
    byPkg.set(r.package, s);
  }
  for (const [pkg, s] of [...byPkg].sort((a, b) => b[1].rows.length - a[1].rows.length)) {
    const total = s.yes + s.no;
    console.log(`${pkg}  yes ${s.yes}  no ${s.no}  (${Math.round((100 * s.yes) / total)}% yes)`);
    for (const r of s.rows) {
      if (!opt.all && !r.text) continue;
      const when = r.created_at.slice(0, 16).replace('T', ' ');
      const text = r.text ? ` "${r.text.replace(/\n/g, ' / ')}"` : '';
      console.log(`  ${when}Z  ${r.answer.padEnd(3)}  ${r.version_name} (${r.version_code})  ${r.locale}  ip#${r.ip_hash?.slice(0, 6) ?? '-'}${text}`);
    }
  }
}

main().catch((e) => { console.error(e.message); process.exit(1); });
