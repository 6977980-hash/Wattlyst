// Home Power Planner (specs/formulas.md "Phase 4 tools"): one appliance list carried through the chain
// load -> inverter -> battery -> solar -> net billing -> generator. Every step calls the calculator that
// owns its formula; this file only passes numbers along and adds the monthly solar split.
import { calculator, CalcError, frac, nonneg, num, pos, dflt, has, appliance } from './core.js';
import { inverter_size, generator_size, loadRows } from './sizing.js';
import { solar_from_loads, solar_battery, stdSize, buyKw } from './solar.js';
import { bill_energy, bill_total, bill_tou, netLines } from './bill.js';
import { fmt } from './format.js';

/**
 * Monthly solar split: self-used = min(solar, use × day share); export = solar − self-used;
 * import = use − self-used, with the array capped at the sanctioned kW (net-billing limit). Two bill
 * comparisons: energy charge only, and the bill before FPA and QTA (section F bill_total with FPA and QTA at 0:
 * energy + fixed + FC surcharge, GST on that; WL-271), where the import bill carries every charge and the export
 * credit is set against the bill after GST.
 */
export const home_plan = calculator((i, d) => {
  const inv = inverter_size.raw(i, d);
  const sun = solar_from_loads.raw(i, d);
  const days = dflt(d, 'days_per_month');
  const monthly_units = sun.daily_kwh * days;
  // Inverter: the running load × margin (section C), but never so small that the planned array is more
  // than dc_ac_ratio_max times it (section D, D5/D8 rule): continuous = max(P_run × margin, kWp × 1000 / ratio).
  const inverter_w = Math.max(inv.continuous_w, sun.inverter_kw_array * 1000);

  const backup_hours = num(i, 'backup_hours', { min: 0, max: 24 });
  // Backup watts are needed only with backup hours (WL-105). The backup load is part of the list, so it can be no more
  // than the list's running load and its energy no more than the day's use (WL-103).
  const backup_w = backup_hours > 0 ? pos(i, 'backup_w') : nonneg(i, 'backup_w', 0);
  if (backup_w > inv.running_w + 1e-9 || (backup_w * backup_hours) / 1000 > sun.daily_kwh + 1e-9) throw new CalcError('backup_above_home', 'backup_w');
  const battery_v = pos(i, 'battery_v', dflt(d, 'battery_v_default'));
  const lithium = (i.chemistry ?? 'lifepo4') === 'lifepo4';
  if (!['lifepo4', 'tubular'].includes(i.chemistry ?? 'lifepo4')) throw new CalcError('chemistry_invalid', 'chemistry');
  const out = {
    running_w: inv.running_w, peak_w: inv.surge_w, daily_kwh: sun.daily_kwh, monthly_units,
    margin: inv.margin, dc_ac_ratio_max: sun.dc_ac_ratio_max,
    inverter_kw_load: inv.continuous_w / 1000, inverter_kw_array: sun.inverter_kw_array,
    inverter_w, inverter_kw: inverter_w / 1000, inverter_buy: buyKw(stdSize(dflt(d, 'standard_inverter_kw'), inverter_w / 1000), inverter_w / 1000), inverter_kva: inverter_w / inv.pf / 1000, inverter_surge_w: inv.surge_w,
    // Starting peak of the backup load: any motor whose running watts fit in it may start on it (C1 rule, WL-96).
    backup_w, backup_surge_w: backup_w + loadRows(i.loads, d).reduce((m, r) => (r.qty > 0 && r.run <= backup_w + 1e-9 ? Math.max(m, r.start - r.run) : m), 0),
    backup_hours, battery_v, chemistry: lithium ? 'lifepo4' : 'tubular',
    city_yield: sun.yield_kwh_per_kwp_day, panel_w: sun.panel_w, solar_kw: sun.kw, panels: sun.panels, installed_kw: sun.installed_kw,
    roof_m2: sun.roof_m2, solar_kw_energy: sun.kw_energy, solar_kw_power: sun.kw_power, pr: sun.pr, solar_limited_by: sun.limited_by,
    monthly_solar_kwh: sun.monthly_kwh_estimate,
  };
  // The battery gives the backup load through the inverter plus the inverter's own idle draw (section B draw, WL-270):
  // battery-side kWh = (backup W ÷ η + idle W) × h, so solar_battery takes it with η = 1.
  const idle_w = appliance(d, 'ups-idle').running_w;
  const draw_kwh = ((backup_w / dflt(d, 'inverter_eff_hybrid') + idle_w) * backup_hours) / 1000;
  const dod = lithium ? dflt(d, 'dod_lifepo4') : dflt(d, 'dod_lead_acid');
  const bat = backup_hours > 0 ? solar_battery.raw({ night_kwh: draw_kwh, volts: battery_v, dod, inverter_eff: 1 }, d) : { ah: 0, kwh: 0 };
  Object.assign(out, { backup_kwh: (backup_w * backup_hours) / 1000, idle_w, battery_draw_kwh: draw_kwh, battery_dod: dod, battery_ah: bat.ah, battery_kwh: bat.kwh });

  const day_share = frac(i, 'day_share', dflt(d, 'planner_day_share'));
  const kw = pos(i, 'sanctioned_kw', dflt(d, 'default_sanctioned_kw'));
  // At tou_threshold_kw and above the bill is on ToU rates (WL-162 c): this share of the use falls in the peak hours
  // (blank = the data estimate), never more than the day share leaves, since solar runs in off-peak hours only.
  const tou = kw >= dflt(d, 'tou_threshold_kw');
  const peak_share = tou ? num(i, 'peak_share', { def: Math.min(dflt(d, 'tou_peak_share'), 1 - day_share), min: 0, max: 1 - day_share }) : 0;
  Object.assign(out, { sanctioned_kw: kw, tou, peak_share, tou_estimate: tou && !has(i, 'peak_share') });
  const bill = { sanctioned_kw: kw, protected: false };
  const full_before = wholeBill(out, d, monthly_units, 0);
  const before = tou ? { energy_rs: full_before.energy_rs, rate: full_before.energy_rs / monthly_units || d.tariff.tou.offpeak } : bill_energy.raw({ ...bill, units: monthly_units }, d);
  // Net billing allows an array up to the sanctioned load: above it, only the whole panels that fit are billed.
  const above = out.installed_kw > kw + 1e-9;
  const nb_panels = above ? Math.floor((kw * 1000) / out.panel_w + 1e-9) : out.panels;
  const nb_kw = (nb_panels * out.panel_w) / 1000;
  const nb_solar_kwh = nb_kw * out.city_yield * days;
  const self_used = Math.min(nb_solar_kwh, monthly_units * day_share);
  const export_units = nb_solar_kwh - self_used;
  const import_units = monthly_units - self_used;
  const nb = netLines({ ...bill, import_units, export_units, peak_units: Math.min(monthly_units * peak_share, import_units), buyback_rs: has(i, 'buyback_rs') ? i.buyback_rs : undefined }, d);
  const T = d.tariff.tou;
  Object.assign(out, {
    net_billing_panels: nb_panels, net_billing_kw: nb_kw, net_billing_solar_kwh: nb_solar_kwh,
    // The inverter rule above for the array net billing accepts (the decision step prices solar at it, WL-91).
    net_billing_inverter_kw: Math.max(out.inverter_kw_load, nb_kw / out.dc_ac_ratio_max),
    day_share, self_used_units: self_used, export_units, import_units, buyback_rs: nb.buyback_rs,
    bill_before_rs: before.energy_rs, rate_before: before.rate, bill_after_rs: nb.net_energy_rs, carry_forward_rs: nb.carry_forward_rs,
    saving_rs: Math.max(0, before.energy_rs - nb.net_energy_rs),
    solar_above_sanctioned: above,
    tariff_text: tou ? `ToU tariff (${fmt(peak_share, 'pct')} of your use in the peak hours at ${fmt(T.peak, 'rs2')}, the rest at ${fmt(T.offpeak, 'rs2')}; solar replaces off-peak units only; fixed charge on half the sanctioned load, more if your MDI is higher)` : 'slab tariff',
  });
  // Whole bill: the same add-on defaults as the bill calculator (section F). Under net billing the imported
  // units carry the fixed charge, surcharges and GST; the export credit is then set against that bill.
  const full_import = wholeBill(out, d, monthly_units, self_used);
  const full_diff = full_import.total_rs - nb.export_credit_rs;
  Object.assign(out, {
    full_before_rs: full_before.total_rs, full_import_rs: full_import.total_rs, export_credit_rs: nb.export_credit_rs,
    full_after_rs: Math.max(0, full_diff), full_carry_forward_rs: Math.max(0, -full_diff),
    full_saving_rs: Math.max(0, full_before.total_rs - Math.max(0, full_diff)),
    fixed_before_rs: full_before.fixed_rs, fixed_after_rs: full_import.fixed_rs, gst_pct: full_before.gst_pct,
  });

  const gen = generator_size.raw(i, d);
  // Next standard size from data/defaults.json; above the largest size the exact kVA is shown with the flag.
  Object.assign(out, { generator_kva: gen.recommended_kva, generator_pick_kva: gen.standard_kva ?? gen.recommended_kva, generator_above_standard_sizes: gen.above_standard_sizes });
  return out;
});

/**
 * Whole bill (section F) of a month's `use` units with `self` of them from solar: the slab bill, or at
 * tou_threshold_kw and above the ToU bill with the peak share of the use in the peak hours and solar only off the
 * off-peak units (WL-162 c).
 */
function wholeBill(p, d, use, self) {
  const b = { sanctioned_kw: p.sanctioned_kw, protected: false };
  const peak = Math.max(0, Math.min(use * p.peak_share, use - self));
  return p.tou ? bill_tou.raw({ ...b, peak_units: peak, offpeak_units: Math.max(0, use - self - peak) }, d) : bill_total.raw({ ...b, units: Math.max(0, use - self) }, d);
}

/**
 * Whole-bill saving a month of the planner's net-billed array (formulas.md H1 decision engine): only `sun` of the solar
 * is made and used (an on-grid inverter stops in a cut), only `exp` of the export reaches the grid (a hybrid cannot export
 * in a cut), and `extra` units are added to the import (a UPS recharge) or taken off it (units a generator supplies).
 */
export function netSaving(p, d, sun, exp, extra) {
  const s = p.net_billing_solar_kwh * sun;
  // In a cut the on-grid inverter is off, so only the daytime use while the grid is on can take its solar.
  const self = Math.min(s, p.monthly_units * p.day_share * sun);
  return p.full_before_rs - Math.max(0, wholeBill(p, d, p.monthly_units + extra, self).total_rs - (s - self) * exp * p.buyback_rs);
}
