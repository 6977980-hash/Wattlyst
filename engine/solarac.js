// D5 solar for an AC and D6 panel for a battery (specs/formulas.md D). Own module so the homepage planner chain
// does not ship them (audit 2026-12-13 Phase 3, JS budget); the array comes from solarSystem in solar.js.
import { calculator, has, pos, frac, ceilSafe, dflt, num, appliance } from './core.js';
import { solarSystem } from './solar.js';
import { fmt } from './format.js';

/** Panel for a battery: W = (Ah × V × DoD / η_chg) / (PSH × PR), then next standard panel size. PR covers heat, dust, wiring and PWM losses. */
export const panel_for_12v = calculator((i, d) => {
  const ah = pos(i, 'ah');
  const volts = pos(i, 'volts');
  const dod = frac(i, 'dod', dflt(d, 'dod_lead_acid'));
  const psh = num(i, 'psh', { min: dflt(d, 'psh_min'), max: dflt(d, 'psh_max') }); // about one to twelve sun hours a day (WL-129, WL-224)
  const charge_eff = frac(i, 'charge_eff', dflt(d, 'charge_eff_lead_acid'));
  const pr = frac(i, 'pr', dflt(d, 'pr'));
  const panel_w = (ah * volts * dod) / charge_eff / (psh * pr);
  const sizes = dflt(d, 'standard_panel_w');
  const standard_panel_w = sizes.find((s) => s >= panel_w - 1e-9) ?? null;
  const out = { ah, volts, dod, psh, pr, charge_eff, panel_w };
  let fitted_w;
  if (standard_panel_w !== null) {
    out.standard_panel_w = standard_panel_w;
    fitted_w = standard_panel_w;
  } else {
    out.panels_of_largest = ceilSafe(panel_w / sizes[sizes.length - 1]);
    out.panel_above_standard_sizes = true; // the notice says the sizes shown are minimums (WL-131)
    fitted_w = out.panels_of_largest * sizes[sizes.length - 1];
  }
  // Charging time with the fitted panel on a sunny day, and the MPPT controller it needs (formulas.md D).
  out.fitted_panel_w = fitted_w;
  out.panels_fitted = out.panels_of_largest ?? 1;
  out.charge_hours = (ah * volts * dod) / charge_eff / (fitted_w * pr);
  out.charge_days = out.charge_hours / psh;
  const margin = num(i, 'margin', { def: dflt(d, 'margin'), min: 1, max: dflt(d, 'margin_max') });
  out.margin = margin;
  out.controller_a = (fitted_w / volts) * margin;
  const controllers = dflt(d, 'standard_controller_a');
  const standard_controller_a = controllers.find((s) => s >= out.controller_a - 1e-9);
  if (standard_controller_a !== undefined) out.standard_controller_a = standard_controller_a;
  else out.controller_above_standard_sizes = true;
  return out;
});

/**
 * D5: solar to run an air conditioner. Daily kWh = average draw (avg_w, else running watts) × hours;
 * array = max(energy-based, power-based) so the AC runs on sun alone at midday; inverter ≥ running × margin, surge ≥ starting.
 * Night hours on a battery: the array energy adds the battery's refill, E_night ÷ (η_inv × η_charge) (WL-255).
 */
export const solar_for_ac = calculator((i, d) => {
  const ac = appliance(d, i.ac, 'ac');
  const hours = num(i, 'hours', { def: ac.typical_hours_per_day ?? 0, min: 0, max: 24 });
  const avg_w = ac.avg_w ?? ac.running_w;
  const daily_kwh = (avg_w * hours) / 1000;
  const sys = solarSystem(daily_kwh, ac.running_w, ac.starting_w, i, d, true, 0, true);
  // The energy step of the how text, built here because it differs with and without night hours (WL-255).
  const f = (v, s = '2') => fmt(v, s);
  const per_kw = `${f(sys.yield_kwh_per_kwp_day, '1')} units per kW per day in your city = ${f(sys.kw_energy)} kW`;
  const energy_text = sys.night_refill
    ? `Energy: the panels make the AC's ${f(daily_kwh, '1')} units by day and refill the night battery, ${f(sys.night_kwh, '1')} kWh ÷ (${f(sys.battery_inverter_eff, 'pct')} inverter × ${f(sys.charge_eff, 'pct')} charging) = ${f(sys.refill_kwh, '1')} units, so ${f(sys.array_kwh, '1')} units a day ÷ ${per_kw}.`
    : `Energy: ${f(daily_kwh, '1')} units ÷ ${per_kw}.`;
  // A blank hours box takes the AC's typical hours: the result says so (WL-221).
  return { ac: i.ac.trim(), ac_name: ac.name, ac_run_w: ac.running_w, ac_start_w: ac.starting_w, ac_avg_w: avg_w, hours, ...sys, energy_text, ...(has(i, 'hours') ? {} : { typical_used: true }) };
});
