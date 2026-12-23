# Physiological model

INSPIRA is an educational, deterministic, two-compartment model of pulmonary mechanics and gas exchange. It is **not** a validated clinical model, diagnostic device, or patient-specific predictor. The exact implementation lives in `src/sim/PhysiologySim.ts` and `src/sim/oxygen.ts`; the notes below are a conceptual map.

## Integration

- The model advances in fixed `dt = 1/120 s` steps with an accumulator. Rendering and audio read its state; they never feed back into the integration.
- The UI summary updates at roughly 20-60 Hz, decoupled from render frame rate.
- The left lung holds 45% and the right lung 55% of the two-compartment volume.

## Mechanics

- Inspiratory muscle pressure follows an active sinusoid or expiratory decay, shaped by `respiratoryDrive`; scripted breath holds and FVC phases override it.
- Effective compliance scales with surfactant and is converted to elastance; chest-wall elastance, a mild flow-dependent hysteresis term, and the lung-volume weighting contribute to the recoil pressure.
- Airway resistance follows a Poiseuille-style `1/r^4` relation on the smooth-muscle radius factor, plus a volume-dependent traction term and an expiratory collapse multiplier. Emphysema adds expiratory small-airway collapse.
- The forced expiratory limb includes dynamic flow limitation with a soft ceiling and a closing-volume taper near residual volume (`RV = 1.2 L`, `FRC = 2.4 L`, `TLC = 5.85 L`).

## Gas exchange

- Alveolar ventilation is `(tidal volume - dead space) * respiratory rate`, with an anatomical dead space of `0.15 L`.
- Barometric pressure uses the simplified exponential atmosphere `760 * exp(-altitude / 8434)` mmHg. At 4,500 m this model gives about **446 mmHg**, not the ~433 mmHg of the full standard atmosphere. Inspired PO2 follows `(P_B - 47) * FiO2`.
- The alveolar gas equation uses `R = 0.8`; a bounded PaCO2 ventilation equilibrium lets CO2 accumulate during breath holds and fall with hyperventilation.
- Oxygen binding uses a Bohr-shifted Severinghaus saturation curve. Diffusing-capacity loss reduces the capillary-to-arterial gradient, and a shunt fraction mixes deoxygenated blood back into the arterial content. The Hüfner equation gives oxygen content.
- Arterial PO2 and displayed SpO2 follow first-order lags after the gas-exchange step.

## Waveforms and telemetry

- The plethysmograph and capnogram use **600-sample ring buffers** at 60 Hz, a 10 s window.
- The pressure-volume loop and live tidal flow-volume loop use **420-sample ring buffers** at 60 Hz, a 7 s window.
- The forced flow-volume envelope is stored per FVC maneuver, not in a ring buffer.
- The capnogram includes phase II wash-in, a sloped phase III plateau, inspiratory washout, and a first-order sensor lag. It is gated off during apnea and the forced-expiratory phase, then resumes after post-FVC recovery.

## Reference thresholds and display labels

The HUD and the automated tests do not share one single threshold pair:

- **HUD obstruction label:** FEV1/FVC `< 0.70`.
- **HUD restriction label:** FEV1/FVC `> 0.94` and FVC `< 85%` of the healthy reference FVC.
- **End-to-end fibrosis regression:** FEV1/FVC `> 0.88` and FVC `< 80%` of the healthy reference FVC.
- The healthy reference FVC is learned from the initial healthy FVC run and is nominally around 4.62-4.82 L.

## Limitations

- Lumped two-compartment mechanics, synthetic haemodynamics, and simplified gas exchange; no spatial ventilation-perfusion model, no airway wall mechanics, and no patient variability.
- Outputs are illustrative and should not be used for diagnosis, treatment, or clinical decisions.
- The visual anatomy is procedurally stylised for clarity and is not a radiological or surgical planning reference.
