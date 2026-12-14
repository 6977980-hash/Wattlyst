// Audit 2026-12-13 Phase 6 (search fixes from GSC + Bing): direct answers and exact-match Roman Urdu FAQs for the
// queries Google still shows (WL-290), small additions on the Bing winners (WL-291), per-file JS versions (WL-288).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { root } from './load-data.js';
import { build } from '../tools/build.js';

const files = await build();
const page = (id) => JSON.parse(files[`generated/pages/${id}.json`]).content;
const raw = (id) => JSON.parse(readFileSync(join(root, 'content/pages', `${id}.json`), 'utf8'));
const php = (f) => readFileSync(join(root, 'includes', f), 'utf8');
const faq = (id, q) => page(id).faq.find((f) => f.q === q);

test('WL-290: a quick answer (45 words at most) on the pages Google shows for live queries', () => {
  for (const id of ['H7', 'W1', 'W2', 'W3', 'B5']) {
    const q = page(id).quick;
    assert.ok(q, `${id}: quick answer`);
    assert.ok(q.split(/\s+/).length <= 45, `${id}: ${q.split(/\s+/).length} words`);
  }
});

test('WL-290: exact-match Roman Urdu FAQs for the live Google queries', () => {
  for (const [id, q] of [['H7', 'Iron kitne watt ka hota hai?'], ['H5', '1 hp motor kitne watt ki hoti hai?'], ['H3', 'Inverter fan kitne watt ka hota hai?'],
    ['W1', '1.5 ton AC ke liye kitna mm wire chahiye?'], ['W2', '1 mm² (3/29) wire par kitne watt ka load chal sakta hai?'], ['W3', '6 amp MCB par kitne watt ka load chal sakta hai?'],
    ['B5', 'PC ke liye UPS kitna backup deta hai?'], ['C5', 'Kya 4.5 kVA generator pani ki motor (pumping machine) chala sakta hai?']]) {
    assert.ok(faq(id, q), `${id}: FAQ "${q}"`);
  }
});

test('WL-290: the typed sizes in the new questions match the engine', () => {
  // W2 and W3: the lighting example is a 1 mm² (3/29) wire on a 6 A MCB.
  const w2 = raw('W2').examples.findIndex((e) => e.inputs?.amps === 6);
  assert.match(page('W2').examples[w2].title, /^1 mm² \(3\/29\) lighting wire on a 6 A MCB$/);
  assert.match(page('W3').examples[2].title, /6 A MCB: lights$/);
  assert.match(page('W3').table.rows[1][2], /^6 A$/, 'W3 table row 2 is the 6 A socket circuit');
  // C5: a 1 hp pump fits 4.5 kVA (alone and with a fan and lights), a 1.5 hp pump does not.
  const kva = (s) => Number(s.match(/([\d.]+) kVA/)[1]);
  const c5 = page('C5');
  assert.equal(c5.table.rows[2][0], '1 hp');
  assert.ok(kva(c5.table.rows[2][3]) <= 4.5 && kva(c5.table.rows[3][3]) > 4.5, `${c5.table.rows[2][3]} / ${c5.table.rows[3][3]}`);
  const a = faq('C5', 'Kya 4.5 kVA generator pani ki motor (pumping machine) chala sakta hai?').a;
  const [alone, withLights, bigger] = [...a.matchAll(/([\d.]+) kVA/g)].map((m) => Number(m[1]));
  assert.ok(alone <= 4.5 && withLights <= 4.5 && bigger > 4.5, a);
});

test('WL-290: on the iron and 1 hp motor pages the table follows the first section', () => {
  for (const id of ['H7', 'H5']) {
    const o = raw(id).layout.order;
    assert.equal(o.indexOf('table'), o.indexOf('s0') + 1, `${id}: ${o.join(' ')}`);
  }
});

test('WL-291: Bing winners get additions only (quick answers, the 55 kW at 400 V case)', () => {
  assert.match(page('E6').quick, /^1 unit = 1 kWh = 1,000 W/);
  assert.ok(page('A9').quick.includes('1,500 VA UPS 900 W'));
  assert.ok(page('A5').examples.some((e) => e.title === '55 kW at 400 V three-phase'));
});

test('WL-288: the page config and the lookup carry each dynamic module\'s own version', () => {
  const r = php('class-wattlyst-render.php');
  assert.match(r, /'v' {7}=> array\(\s*'m' => \$this->plugin->file_ver\( 'dist\/engine\/'/);
  assert.match(r, /'l' => \$this->plugin->file_ver\( 'dist\/assets\/js\/wattlyst-loads\.js' \)/);
  assert.match(r, /'x' => \$this->plugin->file_ver\( 'dist\/assets\/js\/wattlyst-extra\.js' \)/);
  assert.match(r, /data-wl-lookup data-wl-pv=/);
  assert.match(r, /data-wl-pv="[^\n]*data-wl-copy=/);
  assert.match(php('class-wattlyst-tools.php'), /return add_query_arg\( 'ver', \$this->file_ver\( \$rel \)/);
});
