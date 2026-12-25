// N1: the overbilling check. Its own module, so the homepage and the other bill pages on bill.js do not ship it.
import { calculator, CalcError, bool, has, pos, nonneg, dflt } from './core.js';
import { tariffOf, bandIndex, energyCharge } from './bill.js';

/** Protected energy + fixed with every slab limit scaled by `scale` (a reading cycle longer or shorter than the billing month). */
function proratedProtected(t, units, scale, kw) {
  // The top limit never falls below the units: units_30 within the limit can scale back a hair under it in floating point.
  const bands = t.protected.map((b, k, all) => ({ ...b, upto: k === all.length - 1 ? Math.max(b.upto * scale, units) : b.upto * scale }));
  return energyCharge({ protected: bands }, units, 'protected', kw);
}

/**
 * N1 bill audit: units_30 = units × bill_month_days / days; slab_jump if the 30-day-equivalent falls in a lower band;
 * if 'protected' history was all ≤ 200 but this bill > 200 only because of a long cycle, flag it.
 * Fair bill: unprotected = every unit at the band the 30-day equivalent reaches; protection at risk = the protected
 * bill with each slab limit pro-rated by days ÷ bill_month_days (WL-111). Estimate only, never an official finding.
 */
export const bill_audit = calculator((i, d) => {
  const t = tariffOf(d);
  const units = nonneg(i, 'units');
  const days = pos(i, 'days');
  const cycle = dflt(d, 'bill_month_days');
  const units_30 = (units * cycle) / days;
  const bands = t.unprotected;
  const limit = dflt(d, 'protected_max_units');
  // Only a cycle longer than 30 days can push units into a higher band; a short cycle never overcharges.
  const kw = has(i, 'sanctioned_kw') ? pos(i, 'sanctioned_kw') : 0;
  const tou = kw >= dflt(d, 'tou_threshold_kw');
  const home = bool(i.protected);
  if (tou && home) throw new CalcError('protected_at_tou', 'protected');
  const prot = home && units <= limit;
  const used = prot ? t.protected : bands;
  const slab_jump = !tou && bandIndex(used, units_30) < bandIndex(used, units);
  const protection_at_risk = !tou && units > limit && units_30 <= limit;
  const out = { units, days, units_30, long_cycle: days > dflt(d, 'max_normal_cycle_days'), slab_jump, protection_at_risk };
  // A Time-of-Use meter has no monthly slabs, so there is no slab effect to price (WL-337).
  if (tou) out.tou_no_slabs = true;
  if (home && !prot) out.protected_over_limit = true;
  if (kw && !tou) {
    const actual = energyCharge(t, units, prot ? 'protected' : 'unprotected', kw);
    // A home that lost protected status only to the long cycle should have had its protected bill, slab limits
    // pro-rated to the days read; otherwise all billed units at the rate (and fixed charge) of the band the 30-day equivalent reaches.
    let fair_rs;
    if (protection_at_risk || prot) {
      const p = proratedProtected(t, units, Math.max(1, days / cycle), kw); // a short cycle never shrinks a slab
      fair_rs = p.energy_rs + p.fixed_rs;
    } else {
      const fair = energyCharge(t, units_30, 'unprotected', kw);
      fair_rs = units * fair.rate + fair.fixed_rs;
    }
    out.billed_rs = actual.energy_rs + actual.fixed_rs;
    out.billed_basis = prot ? 'protected' : 'unprotected';
    out.fair_rs = fair_rs;
    out.fair_protected = protection_at_risk || prot;
    out.fair_basis = prot ? 'the protected rates, each slab stretched to the days read when the cycle is long' : protection_at_risk ? 'the protected rates the home had, each protected slab stretched to the days read' : `the slab ${Math.round(units_30)} units would reach`;
    out.extra_rs = Math.max(0, out.billed_rs - fair_rs);
  }
  if (has(i, 'prev_year_units')) {
    const prev = nonneg(i, 'prev_year_units');
    out.spike = prev > 0 && units > prev * (1 + dflt(d, 'spike_threshold'));
  }
  return out;
});
