import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

test('VoxKey accessibility page: who it is for, the service uses, what it reads, support contact', () => {
  const html = readFileSync(new URL('../voxkey/accessibility.html', import.meta.url), 'utf8');
  assert.match(html, /<html lang="en">/);
  assert.ok(!html.includes('noindex'), 'the page is linked from the Play listing and must be indexable');
  for (const s of ['Who it is for', "Why VoxKey uses Android's Accessibility service", 'What VoxKey reads', 'never shows the bubble in password fields',
    'mailto:support@kreativekoala.llc', 'href="/privacy"', 'id=com.voxkey.ime']) assert.ok(html.includes(s), s);
});

test('VoxKey accessibility page: bubble only since 0.9.18, no keyboard mode claim', () => {
  const html = readFileSync(new URL('../voxkey/accessibility.html', import.meta.url), 'utf8');
  assert.ok(!/voice keyboard/i.test(html), 'VoxKey is bubble only since 0.9.18; the keyboard was removed');
  assert.ok(html.includes('href="/apps/voxkey/"'));
});

test('VoxKey app page: search basics, Play link, accurate claims only', () => {
  const html = readFileSync(new URL('../apps/voxkey/index.html', import.meta.url), 'utf8');
  for (const s of ['<link rel="canonical" href="https://kreativekoala.llc/apps/voxkey/">', 'og:image', '"@type": "SoftwareApplication"',
    '"@type": "FAQPage"', 'KreativeKoalaSolutions LLC', 'id=com.voxkey.ime', 'href="/voxkey/accessibility"', 'href="/privacy"',
    'google-play-badge.png', 'password fields']) assert.ok(html.includes(s), s);
  for (const bad of [/hands[- ]free/i, /AI keyboard/i, /voice keyboard/i, /offline in (all|every|any) language/i, /FocusBro/i])
    assert.ok(!bad.test(html), String(bad));
  for (const m of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) JSON.parse(m[1]);
  for (const m of html.matchAll(/src="\/apps\/voxkey\/([^"]+)"/g))
    assert.ok(existsSync(new URL('../apps/voxkey/' + m[1], import.meta.url)), m[1]);
});
