#!/usr/bin/env node
// Changelog feeds: one file per app in changelog/<package>.json, served at https://kreativekoala.llc/changelog/<package>.json.
// Written once, used everywhere: the apps read the feed; this script makes the Play "What's new" text and the email copy.
//
//   node scripts/changelog.mjs validate                 check every feed (CI: test/changelog.test.mjs runs the same)
//   node scripts/changelog.mjs check <pkg> <vc>         release gate: exit 1 if the feed has no entry for that versionCode
//   node scripts/changelog.mjs play-notes <pkg> <vc> [--out <fastlane metadata/android dir>]
//                                                       Play release notes per locale (500 chars max); prints, or writes
//                                                       <out>/<locale>/changelogs/<vc>.txt
//   node scripts/changelog.mjs email <pkg> [<vc>] [--html]   subject + body for the update email (newest live entry by default)
//   node scripts/changelog.mjs live <pkg> <vc>          flip a pending entry to live (when the release is on production)
//   node scripts/changelog.mjs new <pkg> <vc> <versionName> "<bullet>" ["<bullet>" ...]
//                                                       add a pending English entry (dated today)
//
// Schema: changelog/README.md.
import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const FEED_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'changelog');
export const MAX_BULLETS = 6;
export const MAX_BULLET_CHARS = 160;
export const PLAY_MAX_CHARS = 500;
// Words that mean a note was written for us, not for users.
const JARGON = /\b(PR|refactor|R8|minify|claudevin|versionCode|backend|endpoint|SDK|gradle|CI|lint|proguard|X-Install-Id|Fly|Supabase|DEPLOYED)\b|#\d+/;

// Feed locale -> Play Console locale code. Play wants a region for most languages.
export const PLAY_LOCALES = {
  en: 'en-US', de: 'de-DE', es: 'es-ES', fr: 'fr-FR', it: 'it-IT', pt: 'pt-PT', 'pt-BR': 'pt-BR', nl: 'nl-NL', pl: 'pl-PL',
  tr: 'tr-TR', ru: 'ru-RU', uk: 'uk', ar: 'ar', hi: 'hi-IN', id: 'id', vi: 'vi', th: 'th', ja: 'ja-JP', ko: 'ko-KR',
  'zh-CN': 'zh-CN', zh: 'zh-CN', 'zh-TW': 'zh-TW', 'zh-Hant': 'zh-TW', sv: 'sv-SE', da: 'da-DK', fi: 'fi-FI', nb: 'no-NO',
  cs: 'cs-CZ', el: 'el-GR', he: 'iw-IL', hu: 'hu-HU', ro: 'ro', ms: 'ms', fil: 'fil', bn: 'bn-BD',
};

export function feedPath(pkg) {
  return join(FEED_DIR, `${pkg}.json`);
}

export function loadFeed(pkg) {
  const p = feedPath(pkg);
  if (!existsSync(p)) return null;
  return JSON.parse(readFileSync(p, 'utf8'));
}

export function listFeeds() {
  return readdirSync(FEED_DIR).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5));
}

/** Returns a list of problems (empty = valid). [file] is the package name the file is named after. */
export function validate(feed, file) {
  const errs = [];
  const e = (m) => errs.push(`${file}: ${m}`);
  if (!feed || typeof feed !== 'object') return [`${file}: not a JSON object`];
  if (feed.schema !== 1) e('schema must be 1');
  if (typeof feed.app !== 'string' || !feed.app) e('app (display name) required');
  if (feed.package !== file) e(`package "${feed.package}" must equal the file name "${file}"`);
  if (!['android', 'web', 'extension'].includes(feed.platform)) e('platform must be android, web or extension');
  if (feed.minSupportedVersionCode !== undefined && !(Number.isInteger(feed.minSupportedVersionCode) && feed.minSupportedVersionCode >= 0)) {
    e('minSupportedVersionCode must be a non-negative integer');
  }
  if (!Array.isArray(feed.releases)) return [...errs, `${file}: releases must be an array`];
  const seen = new Set();
  let prev = Infinity;
  for (const [i, r] of feed.releases.entries()) {
    const at = `releases[${i}]`;
    if (!Number.isInteger(r.versionCode) || r.versionCode <= 0) e(`${at}.versionCode must be a positive integer`);
    if (seen.has(r.versionCode)) e(`${at}.versionCode ${r.versionCode} duplicated`);
    seen.add(r.versionCode);
    if (r.versionCode >= prev) e(`${at}: keep releases newest first`);
    prev = r.versionCode;
    if (typeof r.versionName !== 'string' || !r.versionName) e(`${at}.versionName required`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date || '')) e(`${at}.date must be YYYY-MM-DD`);
    if (!['pending', 'live'].includes(r.status)) e(`${at}.status must be pending or live`);
    if (!['normal', 'high'].includes(r.importance)) e(`${at}.importance must be normal or high`);
    if (r.minSdk !== undefined && !Number.isInteger(r.minSdk)) e(`${at}.minSdk must be an integer`);
    if (!r.notes || typeof r.notes !== 'object') { e(`${at}.notes required`); continue; }
    if (!Array.isArray(r.notes.en) || r.notes.en.length === 0) e(`${at}.notes.en must have at least one bullet`);
    for (const [loc, bullets] of Object.entries(r.notes)) {
      if (!/^[a-z]{2,3}(-[A-Za-z0-9]{2,4})?$/.test(loc)) e(`${at}.notes: bad locale "${loc}"`);
      if (!Array.isArray(bullets) || bullets.some((b) => typeof b !== 'string' || !b.trim())) { e(`${at}.notes.${loc}: bullets must be non-empty strings`); continue; }
      if (bullets.length > MAX_BULLETS) e(`${at}.notes.${loc}: at most ${MAX_BULLETS} bullets`);
      for (const b of bullets) {
        if (b.length > MAX_BULLET_CHARS) e(`${at}.notes.${loc}: bullet over ${MAX_BULLET_CHARS} chars: "${b.slice(0, 40)}..."`);
        if (loc === 'en' && JARGON.test(b)) e(`${at}.notes.en: internal jargon in "${b}" (write it for users)`);
      }
    }
    if (r.email !== undefined && (typeof r.email !== 'object' || (r.email.subject !== undefined && typeof r.email.subject !== 'string'))) {
      e(`${at}.email must be an object with optional subject/intro strings`);
    }
  }
  return errs;
}

export function findRelease(feed, vc) {
  return feed?.releases?.find((r) => r.versionCode === Number(vc)) || null;
}

/** Play "What's new" text per Play locale, each within Play's 500-character limit. */
export function playNotes(release) {
  const out = {};
  for (const [loc, bullets] of Object.entries(release.notes)) {
    const playLoc = PLAY_LOCALES[loc] || loc;
    let text = '';
    for (const b of bullets) {
      const line = (text ? '\n' : '') + '\u2022 ' + b;
      if ((text + line).length > PLAY_MAX_CHARS) break;
      text += line;
    }
    out[playLoc] = text;
  }
  return out;
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Email copy for the outreach stream. Signed "The <App> team". */
export function email(feed, release) {
  const app = feed.app;
  const subject = release.email?.subject || `What's new in ${app} ${release.versionName}`;
  const intro = release.email?.intro || `${app} ${release.versionName} is out. Here is what's new:`;
  const link = feed.platform === 'android' ? `https://play.google.com/store/apps/details?id=${feed.package}` : feed.url || '';
  const bullets = release.notes.en;
  const cta = feed.platform === 'android' ? 'Update on Google Play' : `Open ${app}`;
  const text = [intro, '', ...bullets.map((b) => `- ${b}`), '', link ? `${cta}: ${link}` : '', '', `The ${app} team`]
    .filter((l, i, a) => !(l === '' && a[i - 1] === ''))
    .join('\n');
  const html = `<p>${esc(intro)}</p>\n<ul>\n${bullets.map((b) => `  <li>${esc(b)}</li>`).join('\n')}\n</ul>\n` +
    (link ? `<p><a href="${esc(link)}">${esc(cta)}</a></p>\n` : '') + `<p>The ${esc(app)} team</p>`;
  return { subject, text, html };
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function save(pkg, feed) {
  writeFileSync(feedPath(pkg), JSON.stringify(feed, null, 2) + '\n');
}

function main(argv) {
  const [cmd, pkg, vc, ...rest] = argv;
  const flag = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  switch (cmd) {
    case 'validate': {
      const errs = listFeeds().flatMap((p) => { try { return validate(loadFeed(p), p); } catch (x) { return [`${p}: ${x.message}`]; } });
      errs.forEach((m) => console.error(m));
      console.log(errs.length ? `${errs.length} problem(s)` : `ok: ${listFeeds().length} feed(s)`);
      return errs.length ? 1 : 0;
    }
    case 'check': {
      const feed = loadFeed(pkg);
      if (!feed) { console.error(`No changelog feed for ${pkg}: add changelog/${pkg}.json in kreative-koala-legal first.`); return 1; }
      const r = findRelease(feed, vc);
      if (!r) { console.error(`changelog/${pkg}.json has no entry for versionCode ${vc}. Add one (scripts/changelog.mjs new ...) before uploading.`); return 1; }
      const errs = validate(feed, pkg);
      if (errs.length) { errs.forEach((m) => console.error(m)); return 1; }
      console.log(`ok: ${pkg} ${r.versionName} (${vc}) ${r.status}`);
      return 0;
    }
    case 'play-notes': {
      const r = findRelease(loadFeed(pkg), vc);
      if (!r) { console.error(`no entry for ${pkg} ${vc}`); return 1; }
      const notes = playNotes(r);
      const out = flag('--out');
      for (const [loc, text] of Object.entries(notes)) {
        if (out) {
          const dir = join(out, loc, 'changelogs');
          mkdirSync(dir, { recursive: true });
          writeFileSync(join(dir, `${vc}.txt`), text + '\n');
          console.log(`wrote ${join(dir, `${vc}.txt`)}`);
        } else {
          console.log(`--- ${loc}\n${text}`);
        }
      }
      return 0;
    }
    case 'email': {
      const feed = loadFeed(pkg);
      if (!feed) { console.error(`no feed for ${pkg}`); return 1; }
      const r = vc && !vc.startsWith('--') ? findRelease(feed, vc) : feed.releases.find((x) => x.status === 'live');
      if (!r) { console.error('no matching release'); return 1; }
      const m = email(feed, r);
      console.log(`Subject: ${m.subject}\n\n${argv.includes('--html') ? m.html : m.text}`);
      return 0;
    }
    case 'live': {
      const feed = loadFeed(pkg);
      const r = findRelease(feed, vc);
      if (!r) { console.error(`no entry for ${pkg} ${vc}`); return 1; }
      r.status = 'live';
      save(pkg, feed);
      console.log(`${pkg} ${vc} is live`);
      return 0;
    }
    case 'new': {
      const [versionName, ...bullets] = rest;
      if (!pkg || !vc || !versionName || bullets.length === 0) { console.error('usage: new <pkg> <vc> <versionName> "<bullet>" ...'); return 2; }
      const feed = loadFeed(pkg) || { schema: 1, app: pkg, package: pkg, platform: 'android', minSupportedVersionCode: 0, releases: [] };
      if (findRelease(feed, vc)) { console.error(`entry ${vc} already exists`); return 1; }
      feed.releases.push({ versionCode: Number(vc), versionName, date: today(), status: 'pending', importance: 'normal', notes: { en: bullets } });
      feed.releases.sort((a, b) => b.versionCode - a.versionCode);
      const errs = validate(feed, pkg);
      if (errs.length) { errs.forEach((m) => console.error(m)); return 1; }
      save(pkg, feed);
      console.log(`added ${pkg} ${versionName} (${vc}) as pending`);
      return 0;
    }
    default:
      console.error('usage: changelog.mjs validate | check <pkg> <vc> | play-notes <pkg> <vc> [--out dir] | email <pkg> [<vc>] [--html] | live <pkg> <vc> | new <pkg> <vc> <versionName> "<bullet>"...');
      return 2;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(main(process.argv.slice(2)));
