// Small solar tools from sections D and G (charge controller, panel cleaning, battery autonomy). Kept apart from
// solar.js so each tool page loads only the code it needs.
import { calculator, CalcError, has, pos, frac, nonneg, dflt, num } from './core.js';

/** MPPT: A = P_array / V_battery × margin. PWM: A = Isc × N_parallel × margin, notice when the panel watts do not suit PWM. */
export const charge_controller = calculator((i, d) => {
  const type = i.type ?? 'mppt';
  const margin = num(i, 'margin', { def: dflt(d, 'margin'), min: 1, max: dflt(d, 'margin_max') });
  let amps;
  let echo; // the inputs used, so the page text can print what was entered (audit WL-12, WL-23)
  if (type === 'mppt') {
    echo = { panel_w: pos(i, 'panel_w'), battery_v: pos(i, 'battery_v') };
    // The PWM boxes are not used for MPPT, but a filled one must still be a real number (WL-223).
    if (has(i, 'isc')) pos(i, 'isc');
    if (has(i, 'n_parallel') && !Number.isInteger(num(i, 'n_parallel', { min: 1 }))) throw new CalcError('n_parallel_must_be_whole', 'n_parallel');
    amps = (echo.panel_w / echo.battery_v) * margin;
  } else if (type === 'pwm') {
    const n_parallel = num(i, 'n_parallel', { def: 1, min: 1 });
    if (!Number.isInteger(n_parallel)) throw new CalcError('n_parallel_must_be_whole', 'n_parallel');
    echo = { isc: pos(i, 'isc'), n_parallel };
    amps = echo.isc * n_parallel * margin;
    // The panel watts do not size a PWM controller, but they show whether the panels suit one: a PWM controller holds
    // the panels at the battery voltage, so panel W above Isc × strings × battery V × pwm_panel_match_factor means panels
    // wired for a higher voltage (use MPPT) or a wrong Isc (audit 2026-12-13 WL-259, [ENGINEER]).
    if (has(i, 'panel_w')) {
      const panel_w = pos(i, 'panel_w');
      if (has(i, 'battery_v')) {
        const battery_v = pos(i, 'battery_v');
        const pwm_max_w = echo.isc * n_parallel * battery_v * dflt(d, 'pwm_panel_match_factor');
        Object.assign(echo, { panel_w, battery_v, pwm_max_w, pwm_panels_mismatch: panel_w > pwm_max_w + 1e-9 });
      }
    }
  } else throw new CalcError('type_invalid', 'type');
  const sizes = dflt(d, 'standard_controller_a');
  const standard_a = sizes.find((s) => s >= amps - 1e-9);
  return standard_a === undefined ? { type, margin, ...echo, amps, above_standard_sizes: true } : { type, margin, ...echo, amps, standard_a, above_standard_sizes: false };
});

/**
 * N12: soiling = min(rate × days, cap); loss kWh/day = kWp × yield × soiling; Rs lost = loss × tariff.
 * If cleaning_cost given: first day where cumulative Rs lost since cleaning > cleaning cost.
 */
export const cleaning_loss = calculator((i, d) => {
  const kwp = pos(i, 'kwp');
  const y = pos(i, 'yield');
  const rate = num(i, 'rate', { def: dflt(d, 'soiling_rate_per_day'), min: 0, max: dflt(d, 'soiling_rate_max_per_day'), code: 'soiling_rate_invalid' });
  const days = nonneg(i, 'days');
  const tariff = nonneg(i, 'tariff');
  const cap = dflt(d, 'soiling_cap');
  const soiling = Math.min(rate * days, cap);
  const loss_kwh_day = kwp * y * soiling;
  const out = { kwp, yield: y, rate, days, tariff, soiling, soiling_capped: rate * days > cap, loss_kwh_day, rs_lost_day: loss_kwh_day * tariff };
  if (has(i, 'cleaning_cost')) {
    const cleaning_cost = nonneg(i, 'cleaning_cost');
    let cum = 0;
    let clean_after_days = null;
    for (let day = 1; day <= 365; day++) {
      cum += kwp * y * Math.min(rate * day, cap) * tariff;
      if (cum > cleaning_cost) { clean_after_days = day; break; }
    }
    out.cleaning_cost = cleaning_cost;
    out.clean_worth_it_within_year = clean_after_days !== null;
    if (clean_after_days !== null) out.clean_after_days = clean_after_days;
  }
  return out;
});

/** N14: days = (Ah × V × DoD × η_inv) / (daily load Wh − cloudy-day solar Wh); optional bank Ah for target_days. */
export const autonomy = calculator((i, d) => {
  const ah = pos(i, 'ah');
  const v = pos(i, 'v');
  const dod = frac(i, 'dod', dflt(d, 'dod_lead_acid'));
  const eta = frac(i, 'eta', dflt(d, 'inverter_eff_ups'));
  const load_wh = pos(i, 'load_wh', undefined, 'load_must_be_positive');
  const solar_wh = nonneg(i, 'solar_wh', 0);
  const deficit_wh = load_wh - solar_wh;
  if (deficit_wh <= 0) throw new CalcError('solar_covers_load', 'solar_wh');
  const usable_wh = ah * v * dod * eta;
  const out = { ah, v, dod, eta, load_wh, solar_wh, usable_wh, deficit_wh, days: usable_wh / deficit_wh };
  // Bank for a chosen number of cloudy days: Ah = days × (E_load − E_solar) ÷ (V × DoD × η).
  if (has(i, 'target_days')) {
    out.target_days = pos(i, 'target_days');
    out.target_ah = (out.target_days * deficit_wh) / (v * dod * eta);
  }
  return out;
});
