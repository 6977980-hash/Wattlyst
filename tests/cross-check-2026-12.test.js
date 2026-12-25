// Cross-check of 24 Dec 2026: calculator results that were wrong at the edges (WL-303, WL-309, WL-313, WL-316, WL-322, WL-324, WL-327, WL-333, WL-337, WL-338).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { calculators as C } from '../engine/index.js';
import { noticeCode } from '../engine/messages.js';
import { loadInputs } from '../tools/build.js';

const { data } = await loadInputs();
const page = (id) => JSON.parse(fs.readFileSync(new URL(`../generated/pages/${id}.json`, import.meta.url), 'utf8')).content;
const limit = data.defaults.max_c_rate_lifepo4;
const pack = data.backup_prices.lithium_pack.kwh;

test('WL-303: no lithium pack count is drawn above the C-rate limit, on N7 and in the home decision', () => {
  let byLoad = 0;
  for (const load_w of [300, 600, 1500, 3000, 4600, 4700, 6000]) for (const hours of [0.25, 0.5, 1, 4]) {
    const r = C.backup_compare({ load_w, hours, years: 5, tariff: 36 }, data);
    if (!r.ok) continue;
    const kw = (load_w / data.defaults.inverter_eff_hybrid + r.idle_w) / 1000;
    assert.ok(kw / (r.lithium_packs * pack) <= limit + 1e-9, `${load_w} W ${hours} h: ${r.lithium_packs} packs`);
    if (r.lithium_packs > Math.ceil(r.lithium_need_kwh / pack)) byLoad++;
  }
  assert.ok(byLoad > 0);
  const p = { loads: [{ name: 'x', watts: 6000, qty: 1, hours: 2 }], backup_w: 6000, backup_hours: 0.5, sanctioned_kw: 4, city: 'lahore' };
  const h = C.home_decision(p, data);
  assert.equal(h.ok, true, h.error);
  assert.equal(h.hybrid_battery_units, 2);
  assert.ok((h.battery_draw_kwh / p.backup_hours) / (h.hybrid_battery_units * pack) <= limit);
  if (h.hybrid_available) assert.match(h.decision_text, /packs set by the load current/);
});

test('WL-309: a cheaper net billing month says how much cheaper on D10 and D11', () => {
  const i = { import_units: 300, export_units: 100, sanctioned_kw: 3 };
  const hi = C.net_billing({ ...i, buyback_rs: 60 }, data);
  assert.match(hi.compare_text, /costs Rs 1,852 less/);
  const def = C.net_billing(i, data);
  assert.equal(def.cheaper_vs_net_metering_rs, undefined);
  assert.match(def.compare_text, /more$/);
  for (const id of ['D10', 'D11']) assert.ok(page(id).tool.outputs.some((o) => o.key === 'cheaper_vs_net_metering_rs' && o.optional && o.value === ''), id);
});

test('WL-313: an older quarter that keeps the newest FPA gets a notice, nothing else does', () => {
  const { rate, period } = data.tariff.addons_secondary.fpa_per_unit.prefill;
  const old = Object.keys(data.tariff.addons_secondary.qta_per_unit).filter((k) => /^\d{4}/.test(k) && k < period);
  assert.ok(old.length);
  for (const q of old) assert.equal(noticeCode(C.bill_total({ units: 300, period: q, fpa_per_unit: rate }, data)), 'fpa_other_quarter');
  assert.equal(noticeCode(C.bill_total({ units: 300, period, fpa_per_unit: rate }, data)), '');
  assert.equal(noticeCode(C.bill_total({ units: 300, period: old[0], fpa_per_unit: rate + 1 }, data)), '');
  assert.equal(noticeCode(C.bill_total({ units: 80, lifeline: true, period: old[0], fpa_per_unit: rate }, data)), '');
  for (const id of ['F1', 'F2', 'F12', 'F14', 'ur-F1']) assert.ok(page(id).tool.msg?.fpa_other_quarter, `${id} ships the notice text`);
});

test('WL-316: a lifeline bill is never below the A-1 minimum charge; other categories are unchanged', () => {
  const min = data.tariff.lifeline_min_rs;
  for (const units of [0, 1, 10, 18]) {
    const r = C.bill_total({ units, lifeline: true }, data);
    assert.equal(r.energy_rs, min);
    assert.match(r.energy_calc, /raised to the monthly minimum/);
  }
  assert.doesNotMatch(C.bill_total({ units: 40, lifeline: true }, data).energy_calc, /minimum/);
  assert.equal(C.bill_total({ units: 0, sanctioned_kw: 1 }, data).energy_rs, 0);
  assert.equal(C.bill_total({ units: 0, sanctioned_kw: 1, protected: true }, data).energy_rs, 0);
});

test('WL-324: the expected demand is never below what the AC alone draws, and the page prints a sum that gives it', () => {
  for (const ac of ['ac-split-1ton-inverter', 'ac-split-1-5ton-inverter', 'ac-split-2ton-inverter', 'ac-split-1-5ton-non-inverter']) for (let w = 0; w <= 8000; w += 100) {
    const r = C.add_ac_check({ current_w: w, ac, sanctioned_kw: 2 }, data);
    const share = r.new_total_kw * r.diversity;
    assert.ok(Math.abs(r.demand_kw - Math.max(share, r.ac_run_w / 1000)) < 1e-9, `${ac} at ${w} W`);
    assert.ok(r.needed_kw * 1000 >= r.ac_run_w, `${ac} at ${w} W fits the AC alone`);
    assert.equal(/own .* running alone/.test(r.demand_text), r.demand_kw > share, r.demand_text);
  }
});

test('WL-322: the C1 example names the figure that really sets the generator size', () => {
  const ex = page('C1').examples[4].text;
  const n = (re) => Number(ex.match(re)[1].replace(/,/g, ''));
  const margin = n(/× 1\.25 is ([\d,]+) W/);
  const peak = n(/starting is ([\d,]+) W/);
  assert.equal(n(/of the two, ([\d,]+) W/), Math.max(margin, peak));
});

test('WL-327: the W2 and W3 formulas say which breakers take the margin', () => {
  for (const id of ['W2', 'W3']) assert.match(page(id).formula.text, /I_b × margin for motor, AC.*heater loads/, id);
});

test('WL-337: the overbilling check never prices a slab effect on a Time-of-Use connection', () => {
  const amounts = page('N1').tool.outputs.filter((o) => ['billed_rs', 'fair_rs', 'extra_rs'].includes(o.key));
  assert.equal(amounts.length, 3);
  for (const o of amounts) assert.equal(o.optional, true, `${o.key} hides when the engine gives no amount`);
  for (const sanctioned_kw of [5, 6, 10]) for (let units = 0; units <= 1200; units += 25) for (const days of [28, 30, 36, 45]) {
    const r = C.bill_audit({ units, days, sanctioned_kw }, data);
    assert.equal(noticeCode(r), 'tou_no_slabs');
    assert.deepEqual([r.slab_jump, r.protection_at_risk, r.extra_rs, r.billed_rs], [false, false, undefined, undefined]);
  }
  for (const id of ['N1', 'ur-N1']) assert.ok(page(id).tool.msg?.tou_no_slabs, `${id} ships the notice text`);
});

test('WL-338: a protected home is priced as the bill calculator prices it, and a long cycle only stretches the slabs', () => {
  for (let units = 1; units <= data.defaults.protected_max_units; units++) for (const sanctioned_kw of [1, 2, 4]) {
    const bill = C.bill_energy({ units, protected: true, sanctioned_kw }, data);
    for (const days of [20, 30, 31, 36, 60]) {
      const r = C.bill_audit({ units, days, sanctioned_kw, protected: true }, data);
      assert.ok(Math.abs(r.billed_rs - (bill.energy_rs + bill.fixed_rs)) < 1e-9, `${units} units, ${sanctioned_kw} kW`);
      assert.ok(r.fair_rs <= r.billed_rs + 1e-9 && Math.abs(r.extra_rs - (r.billed_rs - r.fair_rs)) < 1e-9);
      if (days <= data.defaults.bill_month_days) assert.equal(r.extra_rs, 0, `${units} units over ${days} days`);
    }
  }
});

test('WL-333: a zero result is not called a correct bill', () => {
  const text = JSON.stringify(page('N1'));
  assert.doesNotMatch(text, /slab-correct/);
  assert.match(text, /does not mean the bill is right/);
});
