import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('VoxKey accessibility page: who it is for, the service uses, what it reads, support contact', () => {
  const html = readFileSync(new URL('../voxkey/accessibility.html', import.meta.url), 'utf8');
  assert.match(html, /<html lang="en">/);
  assert.ok(!html.includes('noindex'), 'the page is linked from the Play listing and must be indexable');
  for (const s of ['Who it is for', "Why VoxKey uses Android's Accessibility service", 'What VoxKey reads', 'never shows the bubble in password fields',
    'mailto:support@kreativekoala.llc', 'href="/privacy"', 'id=com.voxkey.ime']) assert.ok(html.includes(s), s);
});
