/**
 * Oxygen-haemoglobin dissociation (Severinghaus), Bohr shift, oxygen content,
 * and inverse mapping from haemoglobin saturation back to PO2.
 * Pure functions with zero side effects and zero external dependencies.
 */

export const RQ = 0.8; // respiratory quotient

/** Bohr shift factor multiplying PO2 sensitivity (higher PaCO2 -> lower affinity -> larger factor). */
export function bohrFactor(paco2MmHg: number, pH = 7.4): number {
  const co2Term = 0.0022 * (paco2MmHg - 40);
  const phTerm = -0.48 * (pH - 7.4);
  return Math.pow(10, co2Term + phTerm);
}

/** Haemoglobin oxygen saturation as a fraction 0..1 using Severinghaus sigmoid with Bohr shift. */
export function hbSaturationFromPo2(po2MmHg: number, paco2MmHg = 40, pH = 7.4): number {
  const p = Math.max(0, po2MmHg) / bohrFactor(paco2MmHg, pH);
  if (p <= 0.01) return 0;
  const p3 = p * p * p;
  return 1 / (23400 / (p3 + 150 * p) + 1);
}

/** Solve arterial PO2 (mmHg) corresponding to a given haemoglobin saturation fraction (0..1) at PaCO2. */
export function po2FromSaturation(satFraction: number, paco2MmHg = 40): number {
  const target = Math.min(0.9995, Math.max(0.0005, satFraction));
  let lo = 0.1;
  let hi = 800;
  for (let i = 0; i < 24; i++) {
    const mid = 0.5 * (lo + hi);
    if (hbSaturationFromPo2(mid, paco2MmHg) < target) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

/** Oxygen content in blood (mL O2 per dL blood). Hüfner number 1.34 mL/g, Haldane negligible, dissolved 0.0031 mL/dL/mmHg. */
export function oxygenContent(satFraction: number, hemoglobinGDl: number, po2MmHg: number): number {
  return 1.34 * hemoglobinGDl * satFraction + 0.0031 * po2MmHg;
}
