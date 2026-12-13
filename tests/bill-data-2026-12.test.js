// Audit 2026-12-13, fix Phase 1 (bill data refresh + bill page consistency): WL-252, 253, 254, 285, 287, 292, 299
// and suggestions 3, 4, 5, 15, 20. Figures live in data/ and specs/formulas.md; these tests pin where they flow.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { calculators as C } from '../engine/index.js';
import { noticeCode } from '../engine/messages.js';
import { billDataFail } from '../tools/maintenance.js';
import { data, root, readJson } from './load-data.js';

const page = (id) => JSON.parse(readFileSync(join(root, 'generated/pages', `${id}.json`), 'utf8')).content;
const ix = readJson('data/bill-index.json');
const cfg = readJson('data/maintenance.json');
const F = ['F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12'];
const dflt = (id) => Object.fromEntries(page(id).tool.fields.filter((f) => f.default !== undefined).map((f) => [f.name, f.default]));

test('WL-252: bill pages pre-fill the newest Bill Index month: its FPA and its QTA quarter', () => {
  const newest = ix.months[0];
  const verified = ix.months.find((m) => m.fpa_verified);
  for (const id of [...F, 'F14', 'N16']) {
    const d = dflt(id);
    assert.equal(d.period, newest.qta_period, `${id}: QTA quarter`);
    if (id !== 'N16') assert.equal(d.fpa_per_unit, verified.fpa_per_unit, `${id}: FPA`);
  }
  // Every QTA quarter and every verified FPA month has a NEPRA source.
  for (const [k, v] of Object.entries(data.tariff.addons_secondary.qta_per_unit.sources)) {
    assert.equal(v.verified, true, k);
    assert.match(v.url, /^https:\/\/nepra\.org\.pk\//, k);
  }
  // The default bill on F1 reproduces the Bill Index's own bill for the same units (one sanctioned load, WL-299).
  const f1 = C.bill_total({ ...dflt('F1'), units: 300 }, data);
  const bi = C.bill_total({ units: 300, sanctioned_kw: data.defaults.default_sanctioned_kw, fpa_per_unit: newest.fpa_per_unit, period: newest.qta_period, fpa_exempt: newest.fpa_exempt }, data);
  assert.equal(f1.total_rs, bi.total_rs);
  assert.ok(JSON.stringify(page('bill-index')).includes(bi.total_rs.toLocaleString('en-US')));
});

test('WL-299: one default sanctioned load on every bill page and the Bill Index', () => {
  for (const id of [...F, 'F14']) assert.equal(dflt(id).sanctioned_kw, data.defaults.default_sanctioned_kw, id);
  assert.equal(ix.sanctioned_kw, undefined, 'no second copy in data/bill-index.json');
});

test('WL-254: F14 and F1 give the same bill for lifeline and protected homes (per-category FC and GST)', () => {
  for (const inp of [{ units: 100, lifeline: true }, { units: 180, protected: true }, { units: 300 }]) {
    const a = C.bill_total({ ...dflt('F1'), ...inp }, data).total_rs;
    const b = C.bill_total({ ...dflt('F14'), ...inp }, data).total_rs;
    assert.equal(b, a, JSON.stringify(inp));
  }
  const f14 = page('F14').tool.fields;
  for (const n of ['fc_surcharge_per_unit', 'gst_pct']) assert.equal(f14.find((f) => f.name === n).default, undefined, n);
});

test('WL-285: the upkeep report fails on a missing bill month or QTA quarter', () => {
  const t = data.tariff;
  assert.deepEqual(billDataFail('2026-12-13', ix, t, cfg), []);
  assert.equal(billDataFail(`2027-01-${String(cfg.bill_month_grace_days + 1).padStart(2, '0')}`, ix, t, cfg).length, 1);
  assert.equal(billDataFail('2027-01-02', ix, t, cfg).length, 0, 'grace days at the start of a month');
  assert.ok(billDataFail('2027-03-02', ix, t, cfg).some((f) => /QTA/.test(f)));
  const ci = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8');
  assert.match(ci, /node tools\/maintenance\.js --strict/);
});

test('WL-287: F1 does not call NEPRA-verified QTA and FPA values secondary', () => {
  assert.doesNotMatch(JSON.stringify(page('F1').faq), /(QTA|FPA)[^.]*secondary-source|secondary-source[^.]*(QTA|FPA)/i);
});

test('WL-292 and suggestion 15: the newest bill month in the FPA guide and Bill Index headings; dataset status lines', () => {
  const newest = ix.months[0];
  assert.ok(page('F14').sections.some((s) => s.h2.includes(newest.label)), 'F14 H2 names the newest bill month');
  const bi = page('bill-index');
  assert.ok(bi.sections.some((s) => s.h2.includes(newest.label)), 'Bill Index H2 names the newest bill month');
  for (const id of ['bill-index', 'solar-price-tracker', 'F14']) {
    const t = JSON.stringify(page(id));
    assert.match(t, /Next review/, `${id}: status line`);
    assert.match(t, /Previous value/, `${id}: status line`);
  }
});

test('Suggestion 3: the slab-jump line sits right under the bill total on F1 to F12', () => {
  for (const id of F) {
    const keys = page(id).tool.outputs.map((o) => o.key);
    assert.deepEqual(keys.slice(0, 3), ['total_rs', 'next_units', 'next_rs'], id);
  }
});

test('Suggestion 4: D10 names net metering in its H1 and answer', () => {
  const g = JSON.parse(readFileSync(join(root, 'generated/pages/D10.json'), 'utf8'));
  assert.match(g.h1 || g.content.h1, /Net Metering/);
  assert.match(page('D10').answer, /^Net metering is now called net billing/);
});

test('Suggestion 5: protected ticked above the limit shows the unprotected bill with a notice', () => {
  const r = C.bill_total({ units: 250, protected: true, sanctioned_kw: 1 }, data);
  assert.equal(r.ok, true);
  assert.equal(r.protected_over_limit, true);
  assert.equal(r.total_rs, C.bill_total({ units: 250, protected: false, sanctioned_kw: 1 }, data).total_rs);
  assert.equal(noticeCode(r), 'protected_over_limit');
  assert.equal(C.bill_total({ units: 150, protected: true, sanctioned_kw: 1 }, data).protected_over_limit, undefined);
  assert.equal(C.bill_total({ units: 150, lifeline: true, sanctioned_kw: 1 }, data).ok, false, 'lifeline above its limit still errors');
  for (const id of F) assert.ok(page(id).tool.msg?.protected_over_limit, `${id} ships the notice text`);
});

test('Suggestion 20: the 5 kW ToU notice says why the bill can drop at 5 kW', () => {
  const r = C.bill_total({ units: 600, sanctioned_kw: 5 }, data);
  assert.equal(noticeCode(r), 'tou_bill_estimate');
  assert.match(page('F1').tool.msg.tou_bill_estimate, /can cost less at 5 kW/);
});
