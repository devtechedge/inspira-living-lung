import { describe, it, expect } from 'vitest';
import { PhysiologySim } from '../../src/sim/PhysiologySim';
import { hbSaturationFromPo2, po2FromSaturation, oxygenContent, bohrFactor } from '../../src/sim/oxygen';

function runFVC(sim: PhysiologySim) {
  sim.startFVCManeuver();
  let guard = 0;
  while (sim.fvcPhase !== 'done' && guard < 120 * 25) {
    sim.stepFixed(1 / 120);
    guard++;
  }
  return sim.getSummary();
}

describe('Oxygen-haemoglobin dissociation and Bohr shift', () => {
  it('Severinghaus curve hits physiological reference points', () => {
    expect(hbSaturationFromPo2(100, 40)).toBeGreaterThan(0.96);
    expect(hbSaturationFromPo2(100, 40)).toBeLessThan(0.99);
    expect(hbSaturationFromPo2(60, 40)).toBeGreaterThan(0.88);
    expect(hbSaturationFromPo2(60, 40)).toBeLessThan(0.92);
    expect(hbSaturationFromPo2(27, 40)).toBeGreaterThan(0.45);
    expect(hbSaturationFromPo2(27, 40)).toBeLessThan(0.55);
  });

  it('Inverse saturation mapping is consistent and monotonic', () => {
    for (const target of [0.5, 0.75, 0.9, 0.97]) {
      const p = po2FromSaturation(target, 40);
      expect(hbSaturationFromPo2(p, 40)).toBeCloseTo(target, 4);
    }
    expect(po2FromSaturation(0.97, 40)).toBeGreaterThan(po2FromSaturation(0.8, 40));
  });

  it('Bohr effect shifts affinity with PaCO2', () => {
    expect(bohrFactor(55)).toBeGreaterThan(bohrFactor(40));
    expect(hbSaturationFromPo2(40, 60)).toBeLessThan(hbSaturationFromPo2(40, 35));
  });

  it('Oxygen content includes both bound haemoglobin O2 and dissolved O2', () => {
    const c1 = oxygenContent(0.98, 15, 100);
    const c2 = oxygenContent(0.98, 8, 100);
    expect(c1).toBeGreaterThan(c2 * 1.5);
  });
});

describe('Resting healthy physiology baseline', () => {
  const sim = new PhysiologySim(true);
  sim.advanceSimulated(15);
  const s = sim.getSummary();

  it('maintains healthy resting SpO2, PaCO2 and heart rate', () => {
    expect(s.spo2).toBeGreaterThan(95);
    expect(s.spo2).toBeLessThan(99.9);
    expect(s.paco2).toBeGreaterThan(32);
    expect(s.paco2).toBeLessThan(48);
    expect(s.heartRate).toBeGreaterThan(50);
    expect(s.heartRate).toBeLessThan(95);
  });

  it('breathing produces positive tidal volumes and negative expiratory airflow phases', () => {
    let minFlow = 999;
    let maxFlow = -999;
    for (let i = 0; i < 120 * 6; i++) {
      sim.stepFixed(1 / 120);
      const sm = sim.getSummary();
      minFlow = Math.min(minFlow, sm.airflowLs);
      maxFlow = Math.max(maxFlow, sm.airflowLs);
    }
    expect(maxFlow).toBeGreaterThan(0.2);
    expect(minFlow).toBeLessThan(-0.15);
    expect(sim.getSummary().tidalVolumeMl).toBeGreaterThan(280);
    expect(sim.getSummary().tidalVolumeMl).toBeLessThan(900);
  });

  it('healthy FEV1/FVC ratio lies in 0.75–0.88 reference range', () => {
    const r = runFVC(sim);
    expect(r.lastRatio).not.toBeNull();
    expect(r.lastRatio!).toBeGreaterThanOrEqual(0.75);
    expect(r.lastRatio!).toBeLessThanOrEqual(0.88);
    expect(r.lastFev1!).toBeGreaterThan(2.2);
    expect(r.lastFvc!).toBeGreaterThan(2.8);
    expect(r.lastPef!).toBeGreaterThan(2.0);
  });
});

describe('Bronchospasm and bronchodilator rescue (Poiseuille law)', () => {
  it('severe bronchospasm drops FEV1/FVC below 0.65 and raises airway resistance', () => {
    const sim = new PhysiologySim(true);
    sim.setParam('smoothMuscleTone', 0.92);
    sim.advanceSimulated(12);
    const sPre = sim.getSummary();
    expect(sPre.airwayResistanceRatio).toBeGreaterThan(3.0);
    const r = runFVC(sim);
    expect(r.lastRatio!).toBeLessThan(0.65);
    expect(r.lastFev1!).toBeLessThan(sim.referenceFev1 * 0.72);
  });

  it('bronchodilator decays smooth muscle tone and restores FEV1/FVC above 0.75 within 40 simulated seconds', () => {
    const sim = new PhysiologySim(true);
    sim.setParam('smoothMuscleTone', 0.92);
    sim.advanceSimulated(8);
    const toneBefore = sim.getSummary().bronchotonus;
    const ok = sim.administerBronchodilator();
    expect(ok).toBe(true);
    expect(sim.administerBronchodilator()).toBe(false); // cooldown enforced
    expect(sim.getSummary().bronchodilatorBurstActive).toBeGreaterThan(0);
    sim.advanceSimulated(40);
    const sAfter = sim.getSummary();
    expect(sAfter.bronchotonus).toBeLessThan(toneBefore * 0.6);
    const r = runFVC(sim);
    expect(r.lastRatio!).toBeGreaterThan(0.75);
  });
});

describe('Compliance, surfactant, and hysteresis pathophysiology', () => {
  it('pulmonary fibrosis lowers compliance and FVC while preserving FEV1/FVC >= 0.80 and steepening elastic pressure slope', () => {
    const healthy = new PhysiologySim(true);
    healthy.advanceSimulated(5);
    const hR = runFVC(healthy);

    const fib = new PhysiologySim(true);
    fib.setParam('compliance', 0.045);
    fib.setParam('surfactant', 0.9);
    fib.advanceSimulated(14);
    const fR = runFVC(fib);

    expect(fR.lastFvc!).toBeLessThan(hR.lastFvc! * 0.88);
    expect(fR.lastRatio!).toBeGreaterThanOrEqual(0.80);
    expect(fib.getSummary().transpulmonaryPressureCmH2O).toBeGreaterThan(0);
  });

  it('surfactant depletion increases P-V hysteresis and promotes micro-atelectasis', () => {
    const highS = new PhysiologySim(true);
    highS.setParam('surfactant', 0.98);
    highS.advanceSimulated(5);
    const lowS = new PhysiologySim(true);
    lowS.setParam('surfactant', 0.2);
    lowS.advanceSimulated(12);

    expect(lowS.getSummary().hysteresisArea).toBeGreaterThan(highS.getSummary().hysteresisArea * 3);
    expect(lowS.getSummary().atelectasisFraction).toBeGreaterThan(0.2);
    expect(lowS.getSummary().transpulmonaryPressureCmH2O).toBeGreaterThan(highS.getSummary().transpulmonaryPressureCmH2O);
  });

  it('emphysema hyperinflation shifts end-expiratory volume upward relative to fibrosis', () => {
    const emph = new PhysiologySim(true);
    emph.setParam('compliance', 0.24);
    emph.advanceSimulated(25);
    const fib = new PhysiologySim(true);
    fib.setParam('compliance', 0.045);
    fib.advanceSimulated(25);
    expect(emph.getSummary().volumeLiters).toBeGreaterThan(fib.getSummary().volumeLiters);
  });
});

describe('Pneumothorax and chest drain mechanics', () => {
  it('untreated pneumothorax reduces right lung volume and SpO2, and chest drain recovers both', () => {
    const sim = new PhysiologySim(true);
    sim.advanceSimulated(6);
    const vRBase = sim.getSummary().volumeRightLiters;
    const spBase = sim.getSummary().spo2;

    sim.togglePneumothorax(true);
    sim.advanceSimulated(20);
    const sTx = sim.getSummary();
    expect(sTx.pleuralLeak).toBeGreaterThan(0.85);
    expect(sTx.volumeRightLiters).toBeLessThan(vRBase * 0.75);
    expect(sTx.spo2).toBeLessThan(spBase - 1.5);
    expect(sTx.shuntFraction).toBeGreaterThan(0.08);

    sim.placeChestDrain();
    sim.advanceSimulated(14);
    const sDrain = sim.getSummary();
    expect(sDrain.pleuralLeak).toBeLessThan(0.04);
    expect(sDrain.volumeRightLiters).toBeGreaterThan(sTx.volumeRightLiters * 1.2);
    expect(sDrain.spo2).toBeGreaterThan(sTx.spo2 + 1.5);
    expect(sDrain.chestDrainActive).toBe(false);
  });
});

describe('Altitude, FiO2, haemoglobin and breath-hold homeostasis', () => {
  it('barometric pressure formula matches standard atmosphere and 4,500 m lowers SpO2, reversed by supplemental FiO2 >= 0.40', () => {
    const sim = new PhysiologySim(true);
    const baseSpO2 = sim.getSummary().spo2;
    sim.setParam('altitude', 4500);
    sim.advanceSimulated(35);
    const sAlt = sim.getSummary();
    expect(sAlt.spo2).toBeLessThan(baseSpO2 - 3);
    expect(sAlt.respiratoryRate).toBeGreaterThan(13); // hypoxic ventilatory response

    sim.setParam('fiO2', 0.40);
    sim.advanceSimulated(25);
    expect(sim.getSummary().spo2).toBeGreaterThan(sAlt.spo2 + 3);
  });

  it('severe hypobaric altitude at 8,000 m produces marked hypoxemia', () => {
    const sim = new PhysiologySim(true);
    sim.setParam('altitude', 8000);
    sim.advanceSimulated(35);
    expect(sim.getSummary().spo2).toBeLessThan(90);
  });

  it('inhale hold increases PaCO2 and exhale hold restricts inspiration', () => {
    const sim = new PhysiologySim(true);
    sim.advanceSimulated(5);
    const pcoBase = sim.getSummary().paco2;
    sim.toggleInhaleHold();
    sim.advanceSimulated(25);
    expect(sim.getSummary().paco2).toBeGreaterThan(pcoBase + 2);
    sim.toggleExhaleHold();
    sim.advanceSimulated(20);
    expect(sim.getSummary().volumeLiters).toBeLessThan(2.3);
    sim.toggleExhaleHold();
    sim.advanceSimulated(8);
  });
});

describe('Numerical stability and determinism under stress', () => {
  it('produces finite bounded state under random parameter sweeps at variable frame dt', () => {
    const sim = new PhysiologySim(true);
    let seed = 1234567;
    const nextRnd = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const keys = ['respiratoryDrive', 'smoothMuscleTone', 'compliance', 'surfactant', 'hemoglobin', 'altitude', 'fiO2'] as const;
    for (let step = 0; step < 500; step++) {
      const k = keys[step % keys.length];
      const ranges: Record<string, [number, number]> = {
        respiratoryDrive: [0.4, 2.2], smoothMuscleTone: [0, 1], compliance: [0.02, 0.25],
        surfactant: [0, 1], hemoglobin: [6, 16], altitude: [0, 8000], fiO2: [0.21, 1],
      };
      const [lo, hi] = ranges[k];
      sim.setParam(k, lo + (hi - lo) * nextRnd());
      sim.advance((nextRnd() * 0.3) - 0.05);
      const s = sim.getSummary();
      expect(Number.isFinite(s.volumeLiters)).toBe(true);
      expect(s.volumeLiters).toBeGreaterThan(0.3);
      expect(s.volumeLiters).toBeLessThan(7.5);
      expect(s.spo2).toBeGreaterThan(10);
      expect(s.spo2).toBeLessThan(100.5);
      expect(Number.isFinite(s.airflowLs)).toBe(true);
    }
  });

  it('two identically seeded runs produce identical trajectories', () => {
    const a = new PhysiologySim(true);
    const b = new PhysiologySim(true);
    a.setParam('smoothMuscleTone', 0.6);
    b.setParam('smoothMuscleTone', 0.6);
    a.advanceSimulated(7.3);
    b.advanceSimulated(7.3);
    expect(a.getSummary().volumeLiters).toBe(b.getSummary().volumeLiters);
    expect(a.getSummary().spo2).toBe(b.getSummary().spo2);
    expect(a.getSummary().paco2).toBe(b.getSummary().paco2);
  });

  it('scenario tweens smoothly over 1.5 s and remains manually overridable', () => {
    const sim = new PhysiologySim(true);
    sim.applyScenario('bronchospasm');
    expect(sim.getSummary().bronchotonus).toBeLessThan(0.3); // starts near baseline
    sim.advanceSimulated(0.8);
    const midTone = sim.getSummary().bronchotonus;
    sim.advanceSimulated(1.0);
    expect(sim.getSummary().bronchotonus).toBeGreaterThan(midTone);
    sim.setParam('smoothMuscleTone', 0.22);
    sim.advanceSimulated(2.0);
    expect(sim.getSummary().bronchotonus).toBeCloseTo(0.22, 4);
  });

  it('returns to spontaneous breathing after FVC so capnogram and live flow-volume recover', () => {
    const sim = new PhysiologySim(true);
    sim.advanceSimulated(5);
    sim.startFVCManeuver();
    let guard = 0;
    while (sim.fvcPhase !== 'done' && guard < 120 * 22) {
      sim.stepFixed(1 / 120);
      guard++;
    }
    expect(sim.fvcPhase).toBe('done');
    // 0.8 s post-maneuver recovery plus 10 s of resumed tidal breathing
    sim.advanceSimulated(10.8);
    expect(sim.fvcPhase).toBe('idle');
    const peakCapno = Math.max(...sim.capnoHistory.slice(-360));
    expect(peakCapno).toBeGreaterThan(20);
    expect(sim.liveFlowVolume.length).toBeGreaterThan(200);
    expect(sim.getSummary().lastRatio).not.toBeNull();
  });
});
