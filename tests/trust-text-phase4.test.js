// Audit 2026-12-13, fix Phase 4 (trust, text, small a11y): WL-264, 265, 275, 276, 277, 282, 283, 294, 295.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { root } from './load-data.js';
import { build, INTERNAL_TEXT } from '../tools/build.js';
import { fmt } from '../engine/format.js';

const files = await build();
const pages = Object.entries(files).filter(([p]) => p.startsWith('generated/pages/')).map(([, b]) => JSON.parse(b));
const byId = new Map(pages.map((p) => [p.id, p]));
const read = (f) => readFileSync(join(root, f), 'utf8');
const text = (id) => JSON.stringify(byId.get(id));

test('WL-264: no page prints a ticket id or an audit/phase label, and the build guard catches one', () => {
  for (const p of pages) assert.doesNotMatch(JSON.stringify(p), INTERNAL_TEXT, p.id);
  for (const s of ['see WL-218', 'Audit 2026-10-21']) assert.match(s, INTERNAL_TEXT);
  for (const s of ['three-phase supply', 'Single-Phase 230 V', 'AWL-2 cable']) assert.doesNotMatch(s, INTERNAL_TEXT);
  const m = text('methodology');
  assert.doesNotMatch(m, /\.\. Last checked/, 'no double full stop in the sources list');
  assert.match(m, /Wattlyst estimates until a maker datasheet/);
});

test('WL-265: the Urdu link in the dark home hero has its own light colour', () => {
  const css = read('assets/css/wattlyst-home.css');
  assert.match(css, /\.wl-hero-home \.wl-lang-link a\{color:#ffd27a/);
});

test('WL-275: trust pages describe the "Updated" byline, not a "last reviewed" date', () => {
  for (const f of ['content/trust/contact.html', 'content/trust/editorial-policy.html']) assert.doesNotMatch(read(f), /last reviewed/i, f);
});

test('WL-283: with no consent platform the privacy policy does not promise a consent choice for analytics', () => {
  const pp = text('privacy-policy');
  assert.doesNotMatch(pp, /stay off unless you give consent/);
  assert.match(pp, /no consent banner yet/);
});

test('WL-277: English pages get lang="en", Urdu pages keep lang="ur" dir="rtl"', () => {
  const php = read('includes/class-wattlyst-head.php');
  assert.match(php, /lang="en-\[A-Za-z\]\+"\/', 'lang="en"'/);
  assert.match(php, /'lang="ur" dir="rtl"'/);
});

test('WL-282: DISCO pages cite the government 118 source and no longer claim SMS 8118', () => {
  for (const id of ['F2', 'F4', 'F5', 'F6', 'ur-F2']) {
    assert.ok(byId.has(id), id);
    assert.doesNotMatch(text(id), /8118/, id);
  }
  for (const id of ['F2', 'F4', 'F5', 'F6']) assert.match(text(id), /pid\.gov\.pk\/site\/press_detail\/32142/, id);
  assert.doesNotMatch(read('content/pages/F2.json'), /IESCO launches/);
});

test('WL-276: filler FAQ dropped from TESCO', () => {
  assert.ok(!byId.get('F11').content.faq.some((x) => /supermarket/i.test(x.q)));
});

test('WL-294: IESCO and HESCO pages say the FPA line is the same, not a difference', () => {
  for (const id of ['F3', 'F8']) {
    assert.doesNotMatch(text(id), /apart from the monthly FPA line/, id);
    assert.match(text(id), /one FPA for every ex-WAPDA DISCO/, id);
  }
});

test('WL-295: peak hours heading no longer calls the 2023 schedule "Latest"', () => {
  assert.doesNotMatch(byId.get('F13').h1, /Latest/);
  assert.match(byId.get('F13').h1, /2023 Determination/);
});

test('WL-276: every DISCO page has its own NEPRA service record from data/disco-performance.json', () => {
  const perf = JSON.parse(read('data/disco-performance.json'));
  assert.ok(perf._meta.source && perf._meta.checked && perf._meta.source_url);
  const ids = { F2: 'lesco', F3: 'iesco', F4: 'mepco', F5: 'gepco', F6: 'fesco', F7: 'pesco', F8: 'hesco', F9: 'sepco', F10: 'qesco' };
  for (const [id, key] of Object.entries(ids)) {
    const p = byId.get(id);
    const s = p.content.sections.find((x) => /service record/.test(x.h2));
    assert.ok(s, id);
    assert.match(s.p.join(' '), new RegExp(`${fmt(perf[key].loss_pct, '2').replace('.', '\\.')}%`), `${id} prints its own loss figure`);
    assert.ok(p.content.sources.some((x) => x.url === perf._meta.source_url), `${id} cites the NEPRA report`);
  }
  const t = byId.get('F11').content.sections.find((x) => /service record/.test(x.h2)).p.join(' ');
  assert.match(t, /leaves TESCO out/);
  assert.equal(perf.tesco, null);
  assert.ok(byId.get('ur-F2').content.sections.some((x) => /نیپرا/.test(x.h2)));
});
