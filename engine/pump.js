// D15 solar for a tubewell / water pump (specs/formulas.md D, "Solar pump string and drive"). Own module so the
// homepage planner chain does not ship it (audit 2026-12-13 Phase 2, JS budget); the array comes from solarSystem.
import { calculator, CalcError, pos, frac, ceilSafe, dflt, num } from './core.js';
import { solarSystem, panelVolts, stdSize, buyKw } from './solar.js';

/**
 * D15: solar for a tubewell / water pump run by a solar pump drive (VFD), no battery.
 * Pump input W = HP × 745.7 / motor efficiency (formulas.md A); daily kWh = input W × pumping hours;
 * array from the solar-system rule (energy and midday power), bought in whole strings: the drive gives the motor its
 * rated voltage only when the string's hot Vmp reaches pump_dc_bus_factor × motor V, so series = ceil(that ÷ panel hot Vmp)
 * (WL-172, [ENGINEER]). The drive soft-starts, so surge = running; drive ≥ max(input W × margin, motor kW), next standard
 * VFD size (WL-174); a larger array is clipped by the drive at midday [ENGINEER].
 */
export const solar_for_pump = calculator((i, d) => {
  const hp = pos(i, 'hp');
  const motor_eff = frac(i, 'motor_eff', dflt(d, 'motor_eff'));
  const hours = num(i, 'hours', { gt: 0, max: 24 });
  const motor_v = num(i, 'motor_v', { def: dflt(d, 'v_3ph'), min: 100, max: 1000 });
  // Only the listed motor voltages: the drive's DC limit is known for those (data pump_motor_v, vfd_max_dc_v).
  if (!dflt(d, 'pump_motor_v').includes(motor_v)) throw new CalcError('motor_v_invalid', 'motor_v');
  const pump_w = (hp * dflt(d, 'w_per_hp')) / motor_eff;
  const v = panelVolts(d);
  const bus_v = dflt(d, 'pump_dc_bus_factor') * motor_v;
  // Panels in series: enough for the drive's DC bus on a hot afternoon, but never above its maximum DC input on a cold
  // morning (data vfd_max_dc_v by motor voltage, Engineer Reviewer 2026-10-21); the cap wins and is flagged.
  const vmax = dflt(d, 'vfd_max_dc_v').find(([mv]) => mv >= motor_v - 1e-9)?.[1] ?? dflt(d, 'vfd_max_dc_v').at(-1)[1];
  const need = ceilSafe(bus_v / v.vmp_hot);
  const cap = Math.max(1, Math.floor(vmax / v.voc_cold + 1e-9));
  const sys = solarSystem((pump_w * hours) / 1000, pump_w, pump_w, i, d, true, Math.min(need, cap));
  const motor_kw = (hp * dflt(d, 'w_per_hp')) / 1000;
  const drive_kw = Math.max(sys.inverter_kw_load, motor_kw);
  const drive_pick_kw = stdSize(dflt(d, 'standard_vfd_kw'), drive_kw);
  const { inverter_text, inverter_pick_kw, inverter_above_standard_sizes, inverter_buy, ...rest } = sys;
  return {
    hp, motor_eff, hours, motor_v, pump_w, pump_kw: pump_w / 1000, motor_kw, ...rest, drive_kw, bus_v,
    string_vmp_hot_v: sys.series * v.vmp_hot, string_voc_cold_v: sys.series * v.voc_cold, panel_vmp_hot_v: v.vmp_hot,
    drive_max_dc_v: vmax, ...(need > cap ? { string_below_bus: true } : {}),
    drive_buy: buyKw(drive_pick_kw, drive_kw, 'one larger drive for this motor; ask the supplier'),
    ...(drive_pick_kw === undefined ? { drive_above_standard_sizes: true } : { drive_pick_kw, array_drive_ratio: sys.installed_kw / drive_pick_kw }),
  };
});
