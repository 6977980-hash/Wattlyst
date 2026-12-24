// Owner (24 Dec 2026): no page says an engineer review is pending or planned. Until data/site.json
// reviewer.status is signed_off, nothing about a technical review is printed; the owner writes it once it is real.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { root } from './load-data.js';
import { build } from '../tools/build.js';

const site = JSON.parse(readFileSync(join(root, 'data/site.json'), 'utf8'));
const files = await build();
const PENDING = [/PEC/, /not complete yet/i, /awaiting review|awaits review|await review|waiting for review/i, /technical review/i, /independent engineer/i, /جائزہ جاری/];

test('no pending or planned engineer review on any built page while unsigned', { skip: site.reviewer.status === 'signed_off' }, () => {
  for (const [path, body] of Object.entries(files)) {
    if (!path.startsWith('generated/pages/') && path !== 'generated/llms.txt') continue;
    for (const re of PENDING) assert.ok(!re.test(body), `${path} matches ${re}`);
  }
});

test('author box prints no review line while unsigned', () => {
  const php = readFileSync(join(root, 'includes/class-wattlyst-render.php'), 'utf8');
  assert.ok(!/PEC-registered/.test(php));
  const ui = readFileSync(join(root, 'content/ur/ui.json'), 'utf8');
  assert.ok(!/PEC/.test(ui));
});
