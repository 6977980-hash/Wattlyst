// Audit 2026-12-13, fix Phase 3 (homepage planner polish): WL-266 to WL-273, WL-280, WL-281, WL-284, WL-296, WL-297 text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { data, root } from './load-data.js';
import { calculators as C } from '../engine/index.js';
import { fmt } from '../engine/format.js';
import { noticeCode } from '../engine/messages.js';
import { build } from '../tools/build.js';

const files = await build();
const pages = Object.entries(files).filter(([p]) => p.startsWith('generated/pages/')).map(([, b]) => JSON.parse(b));
const byId = new Map(pages.map((p) => [p.id, p]));
const read = (f) => readFileSync(join(root, f), 'utf8');
const H = { loads: [{ id: 'ceiling-fan-ac', qty: 4 }, { id: 'led-bulb', qty: 10 }, { id: 'ac-split-1-5ton-inverter', qty: 1, hours: 7 }, { id: 'refrigerator-inverter', qty: 1 }, { id: 'led-tv-43', qty: 1 }], city: 'lahore', sanctioned_kw: 4, backup_w: 500, backup_hours: 4, battery_v: 48 };
const rs = (v) => fmt(v, 'rs');
const home = C.home_decision(H, data);
const ups = C.home_decision({ ...H, budget_rs: 300000 }, data);

test('WL-268: the hybrid line prints the battery range, and on-grid range + battery range = the hybrid range', () => {
  const m = /\(the on-grid price plus (Rs [\d,]+) to (Rs [\d,]+) of battery/.exec(home.decision_text);
  assert.ok(m, home.decision_text);
  const n = (s) => Number(s.replace(/[^\d]/g, ''));
  assert.equal(home.ongrid_low_rs + n(m[1]) + home.hybrid_premium_rs, home.hybrid_low_rs);
  assert.equal(home.ongrid_high_rs + n(m[2]) + home.hybrid_premium_rs, home.hybrid_high_rs);
});

test('WL-269: the UPS and combo lines name their battery replacements', () => {
  assert.equal(home.standby_option.startsWith('UPS'), true);
  assert.ok(home.standby_repl_rs > 0);
  const n = home.decision_text.split(`battery replacements ${rs(home.standby_repl_rs)}`).length - 1;
  assert.equal(n, 2, home.decision_text);
});

test('WL-270: a UPS bank or planner battery the page sizes really lasts the backup hours on the battery pages', () => {
  for (const [w, h] of [[500, 4], [300, 2], [1000, 6]]) {
    const n = C.backup_compare({ load_w: w, hours: h, years: 10, tariff: 36.46 }, data);
    const strings = n.batteries / (n.bank_v / n.battery_v);
    const run = C.battery_runtime({ ah: n.battery_ah * strings, volts: n.bank_v, chemistry: 'lead_acid', load_w: w }, data);
    assert.ok(run.ok, JSON.stringify(run));
    assert.ok(run.hours >= h - 1e-9, `${w} W ${h} h: ${run.hours} h from ${n.batteries} batteries`);
  }
  const p = C.home_plan(H, data);
  assert.equal(p.idle_w, data.appliances['ups-idle'].running_w);
  assert.equal(p.backup_kwh, 2, 'the backup energy stays the load\'s own (the units a generator supplies)');
  assert.ok(Math.abs(p.battery_ah - ((500 / data.defaults.inverter_eff_hybrid + p.idle_w) * 4) / (48 * data.defaults.dod_lifepo4)) < 1e-9);
  assert.doesNotMatch(read('content/pages/N7.json'), /standby draw/);
});

test('WL-271: the planner bill is labelled as the bill before FPA and QTA, never "whole bill"', () => {
  const h1 = byId.get('H1').content.tool;
  const o = h1.outputs.find((x) => x.key === 'full_saving_rs');
  assert.match(o.label, /before FPA and QTA/);
  assert.match(h1.how.text, /Bill before FPA and QTA/);
  assert.doesNotMatch(h1.how.text, /Whole bill/);
});

test('WL-272: the cards size the recommended setup only (no hybrid sizes under a UPS pick)', () => {
  assert.equal(ups.decision_key, 'ups');
  for (const k of ['pick_inverter_buy', 'pick_panels', 'pick_installed_kw', 'pick_battery_ah', 'pick_battery_v']) assert.equal(k in ups, false, k);
  assert.equal(home.decision_key, 'hybrid');
  for (const k of ['pick_inverter_buy', 'pick_panels', 'pick_battery_ah', 'pick_battery_v']) assert.equal(k in home, true, k);
  const combo = C.home_decision({ ...H, backup_w: 200, backup_hours: 1 }, data);
  assert.equal(combo.decision_key, 'combo');
  assert.equal('pick_battery_ah' in combo, false, 'a combo names its UPS batteries, not the hybrid bank');
  assert.equal('pick_panels' in combo, true);
  const outs = byId.get('H1').content.tool.outputs.filter((x) => x.key.startsWith('pick_'));
  assert.equal(outs.length, 7);
  for (const o of outs) assert.equal(o.optional, true, o.key);
});

test('WL-273: the home planner has a Next step (Solar Quotation Checker) and the UPS vs solar vs generator link', () => {
  const h1 = byId.get('H1');
  assert.equal(h1.next, 'N3');
  assert.equal(h1.related[0], 'N7');
  assert.match(read('includes/class-wattlyst-render.php'), /\$share \. \$this->next_inline\(\);/);
});

test('WL-266 and WL-267: a list row error sits under its row; a shared link scrolls to the plan', () => {
  const js = read('assets/js/wattlyst-tool.js');
  assert.match(js, /e\.className = 'wl-err-row'/);
  assert.match(js, /if \(changed\) \{ show\(false\); \(form\.querySelector\('\.wl-out'\) \|\| results\)\.scrollIntoView\(\); \}/);
  assert.match(read('assets/js/wattlyst-loads.js'), /querySelectorAll\('\.wl-load-row'\)/, 'the error row is never read as an appliance');
});

test('WL-280: Roman Urdu covers the plan title, the setup table and the words inside its values', () => {
  const t = byId.get('H1').content.tool.rtable;
  for (const c of t.columns) assert.ok(c.label_ur, c.label);
  assert.ok(t.cap_ur && t.plan_ur);
  for (const w of [' saved', ' cost', ' from the battery', '(recommended)']) assert.ok(t.words[w], w);
  const render = read('includes/class-wattlyst-render.php');
  assert.match(render, /data-en="Your plan"/);
  assert.match(render, /'<th scope="col"' \. \( isset\( \$c\['label_ur'\] \)/);
  assert.match(read('assets/js/wattlyst-tool.js'), /form\.querySelectorAll\('\[data-ur\]'\)/);
  // Row marks are read from the English value, so the colours survive the toggle.
  assert.match(read('assets/js/wattlyst-extra.js'), /td\.className = \/ saved\$\/\.test\(v\)/);
});

test('WL-281: the hybrid line names the inverter at the size to buy, in plain words', () => {
  assert.equal(home.hybrid_inverter_buy, home.inverter_buy);
  assert.match(home.decision_text, new RegExp(`a ${home.hybrid_inverter_buy} hybrid inverter`));
  assert.doesNotMatch(home.decision_text, /grid-tie hybrid|not known \(none added\)/);
});

test('WL-284: remove buttons name their appliance; "Show every step" is a <details>', () => {
  const render = read('includes/class-wattlyst-render.php');
  assert.match(render, /'Remove ' \. \$name/);
  assert.match(read('assets/js/wattlyst-loads.js'), /setAttribute\('aria-label', `Remove \$\{/);
  assert.match(render, /<details class="wl-more-steps"><summary>/);
  assert.doesNotMatch(render, /wl-how-all/);
  assert.match(read('assets/js/wattlyst-extra.js'), /\(i < 3 \? how : rest\)/);
});

test('WL-296: the home answer says the battery is for the backup load and its hours', () => {
  const a = byId.get('H1').content.answer;
  assert.match(a, new RegExp(`kWh of battery for ${H.backup_w} W of backup through ${H.backup_hours} hours of cuts`));
});

test('WL-297: a hybrid pick with no known inverter premium is marked provisional (notice + text)', () => {
  assert.equal(home.hybrid_premium_known, false);
  assert.equal(home.hybrid_provisional, true);
  assert.equal(noticeCode(home), 'hybrid_provisional');
  assert.match(home.decision_text, /Provisional: /);
  assert.equal(ups.hybrid_provisional, false);
  assert.match(byId.get('H1').content.tool.notice, /^Provisional pick/);
});

test('WL-278 pattern on H1: the inverter minimums in the how text round up', () => {
  const how = byId.get('H1').content.tool.how.tpl;
  assert.match(how, /\{\{out\.inverter_kw_load\|up2\}\}/);
  assert.match(how, /\{\{out\.inverter_kw_array\|up2\}\}/);
});
