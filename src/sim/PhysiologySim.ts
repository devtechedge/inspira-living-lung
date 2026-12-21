import type {
  FVCPhase,
  PhysiologyParams,
  PhysiologySummary,
  ScenarioKey,
} from './types';
import { HEALTHY_PARAMS, scenarioByKey } from './scenarios';
import { bohrFactor, hbSaturationFromPo2, oxygenContent, po2FromSaturation } from './oxygen';

export const FIXED_DT = 1 / 120;
const RV_L = 1.2; // total residual volume
const RV_L_COMP = RV_L * 0.45;
const RV_R_COMP = RV_L * 0.55;
const FRC_L_COMP = 2.4 * 0.45; // 1.08 L
const FRC_R_COMP = 2.4 * 0.55; // 1.32 L
const FRC_TOT = FRC_L_COMP + FRC_R_COMP; // 2.4 L
const TLC_LITERS = 5.85;
const DEAD_SPACE_L = 0.15;
const VA_REFERENCE_L_MIN = 4.9; // healthy resting alveolar ventilation -> PaCO2 40 mmHg

function smoothstep(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}
function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

function softLimitNegative(q: number, cap: number): number {
  if (q >= 0) return q;
  return -cap * Math.tanh(-q / Math.max(1e-4, cap));
}

const PARAM_BOUNDS: Record<keyof PhysiologyParams, [number, number]> = {
  respiratoryDrive: [0.4, 2.2],
  smoothMuscleTone: [0, 1],
  compliance: [0.02, 0.25],
  surfactant: [0, 1],
  hemoglobin: [6, 16],
  altitude: [0, 8000],
  fiO2: [0.21, 1.0],
};

export class PhysiologySim {
  params: PhysiologyParams = { ...HEALTHY_PARAMS };
  private targetParams: PhysiologyParams = { ...HEALTHY_PARAMS };
  private tweenActive = false;
  private tweenT = 0;
  private tweenDuration = 1.5;
  private tweenStartParams: PhysiologyParams = { ...HEALTHY_PARAMS };

  timeSeconds = 0;
  paused = false;

  // Compartment volumes (litres)
  vL = FRC_L_COMP;
  vR = FRC_R_COMP;
  private qL = 0;
  private qR = 0;
  private rAwL = 2.0;
  private rAwR = 2.0;

  // Brainstem oscillator and respiratory rate tracking
  private phase = 0.12;
  private rrCurrent = 14;
  private activeBreathRate = 14;
  private inspiratoryFraction = 0.38;
  private cardiacPhase = 0;
  private heartRateState = 68;

  // Gas exchange state
  private paco2State = 40;
  private paco2Ss = 40;
  private spo2Display = 97.5;
  private sao2True = 0.975;
  private pao2State = 95;
  private pao2IdealState = 100;
  private shuntFractionState = 0.03;
  private vaLMin = VA_REFERENCE_L_MIN;
  private mvLMin = 6.8;
  private mvTargetState = 6.8;
  private vaTargetState = VA_REFERENCE_L_MIN;
  private lastInhaleStartTime = 0;
  private lastBreathPeriod = 60 / 14;
  private cardiacOutput = 5.2;

  // Tidal volume accounting from true volume excursion per inspiratory half-cycle
  private inhaleStartV = FRC_TOT;
  private inhalePeakV = FRC_TOT;
  private lastVtMl = 480;
  private filteredVtMl = 480;
  private wasInInhale = true;

  // Holds & pathology state
  inhaleHold = false;
  exhaleHold = false;
  private pleuralLeak = 0;
  pneumothoraxTargetOn = false;
  chestDrainActive = false;
  private drainElapsed = 0;
  private bronchodilatorCooldown = 0;
  private bronchodilatorBurst = 0;
  private bronchodilatorBurstTimer = 0;
  private bronchodilatorEffectTimer = 0;
  bronchodilatorDosesGiven = 0;

  // FVC state machine
  fvcPhase: FVCPhase = 'idle';
  private fvcElapsed = 0;
  private fvcStartV = FRC_TOT;
  private fvcFev1 = 0;
  private fvcPef = 0;
  private fvcFlowVolume: Array<[number, number]> = [];
  private fvcVolumeTime: Array<[number, number]> = [];
  private fvcSampleTimer = 0;
  lastFev1: number | null = null;
  lastFvc: number | null = null;
  lastRatio: number | null = null;
  lastPef: number | null = null;

  referenceFev1 = 3.85;
  referenceFvc = 4.62;
  referenceRatio = 0.83;

  // Telemetry ring buffers for canvases (10 s at 60 Hz)
  readonly plethHistory: number[] = new Array(600).fill(0.1);
  readonly capnoHistory: number[] = new Array(600).fill(0);
  readonly pvLoop: Array<[number, number]> = [];
  readonly liveFlowVolume: Array<[number, number]> = [];
  private histSampleAccum = 0;
  private loopAccum = 0;
  private fvAccum = 0;
  private stressVolState = 2.8;

  constructor(computeBaseline = true) {
    for (let i = 0; i < 120 * 8; i++) this.stepFixed(FIXED_DT);
    if (computeBaseline) {
      const baseline = this.computeReferenceSpirometry();
      this.referenceFev1 = baseline.fev1;
      this.referenceFvc = baseline.fvc;
      this.referenceRatio = baseline.ratio;
    }
  }

  private computeReferenceSpirometry(): { fev1: number; fvc: number; ratio: number } {
    const clone = new PhysiologySim(false);
    clone.startFVCManeuver();
    let guard = 0;
    while (clone.fvcPhase !== 'done' && guard < 120 * 22) {
      clone.stepFixed(FIXED_DT);
      guard++;
    }
    return {
      fev1: clone.lastFev1 ?? 3.8,
      fvc: clone.lastFvc ?? 4.6,
      ratio: clone.lastRatio ?? 0.83,
    };
  }

  // -------------------------------------------------------------------------
  // Parameter & action API
  // -------------------------------------------------------------------------

  setParam<K extends keyof PhysiologyParams>(key: K, value: number): void {
    const v = clamp(value, PARAM_BOUNDS[key][0], PARAM_BOUNDS[key][1]);
    this.params[key] = v;
    this.targetParams[key] = v;
    this.tweenActive = false;
  }

  setParams(patch: Partial<PhysiologyParams>): void {
    for (const k of Object.keys(patch) as Array<keyof PhysiologyParams>) {
      const val = patch[k];
      if (typeof val === 'number') this.setParam(k, val);
    }
  }

  applyScenario(key: ScenarioKey): void {
    const def = scenarioByKey(key);
    this.tweenStartParams = { ...this.params };
    this.targetParams = { ...this.params, ...def.params } as PhysiologyParams;
    for (const k of Object.keys(this.targetParams) as Array<keyof PhysiologyParams>) {
      this.targetParams[k] = clamp(this.targetParams[k], PARAM_BOUNDS[k][0], PARAM_BOUNDS[k][1]);
    }
    this.tweenT = 0;
    this.tweenActive = true;
    if (def.pneumothorax === false && this.pneumothoraxTargetOn) {
      this.pneumothoraxTargetOn = false;
    }
    if (key === 'healthy') this.resetHealthy();
  }

  resetHealthy(): void {
    this.params = { ...HEALTHY_PARAMS };
    this.targetParams = { ...HEALTHY_PARAMS };
    this.tweenActive = false;
    this.inhaleHold = false;
    this.exhaleHold = false;
    this.pneumothoraxTargetOn = false;
    this.pleuralLeak = 0;
    this.chestDrainActive = false;
    this.drainElapsed = 0;
    this.fvcPhase = 'idle';
    this.paused = false;
    this.bronchodilatorEffectTimer = 0;
    this.bronchodilatorCooldown = 0;
  }

  togglePause(): void {
    this.paused = !this.paused;
  }

  toggleInhaleHold(): void {
    this.inhaleHold = !this.inhaleHold;
    if (this.inhaleHold) {
      this.exhaleHold = false;
      this.cancelFVC();
    }
  }

  toggleExhaleHold(): void {
    this.exhaleHold = !this.exhaleHold;
    if (this.exhaleHold) {
      this.inhaleHold = false;
      this.cancelFVC();
    }
  }

  togglePneumothorax(forceState?: boolean): void {
    this.pneumothoraxTargetOn = typeof forceState === 'boolean' ? forceState : !this.pneumothoraxTargetOn;
    if (this.pneumothoraxTargetOn) {
      this.chestDrainActive = false;
    } else {
      this.placeChestDrain();
    }
  }

  placeChestDrain(): void {
    this.chestDrainActive = true;
    this.pneumothoraxTargetOn = false;
    this.drainElapsed = 0;
  }

  administerBronchodilator(): boolean {
    if (this.bronchodilatorCooldown > 0.01) return false;
    this.bronchodilatorBurstTimer = 2.4;
    this.bronchodilatorBurst = 1.0;
    this.bronchodilatorCooldown = 12.0;
    this.bronchodilatorEffectTimer = 32.0;
    this.bronchodilatorDosesGiven += 1;
    return true;
  }

  startFVCManeuver(): void {
    this.inhaleHold = false;
    this.exhaleHold = false;
    this.fvcPhase = 'inhale_to_tlc';
    this.fvcElapsed = 0;
    this.fvcStartV = this.vL + this.vR;
    this.fvcFev1 = 0;
    this.fvcPef = 0;
    this.fvcFlowVolume = [];
    this.fvcVolumeTime = [];
    this.fvcSampleTimer = 0;
  }

  cancelFVC(): void {
    if (this.fvcPhase === 'inhale_to_tlc' || this.fvcPhase === 'forced_exhale') {
      this.fvcPhase = 'idle';
      this.fvcFlowVolume = [];
      this.fvcVolumeTime = [];
    }
  }

  clearLastFVC(): void {
    this.lastFev1 = null;
    this.lastFvc = null;
    this.lastRatio = null;
    this.lastPef = null;
    this.fvcFlowVolume = [];
    this.fvcVolumeTime = [];
  }

  // -------------------------------------------------------------------------
  // Deterministic fixed-step integrator
  // -------------------------------------------------------------------------

  advance(realDeltaSeconds: number): void {
    if (this.paused) return;
    const clamped = clamp(realDeltaSeconds, 0, 0.1);
    if (clamped <= 0) return;
    const n = Math.max(1, Math.min(16, Math.round(clamped / FIXED_DT)));
    const dt = clamped / n;
    for (let i = 0; i < n; i++) this.stepFixed(dt);
  }

  stepFixed(dt: number): void {
    this.timeSeconds += dt;

    if (this.tweenActive) {
      this.tweenT += dt;
      const u = clamp(this.tweenT / this.tweenDuration, 0, 1);
      const ease = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
      for (const k of Object.keys(this.targetParams) as Array<keyof PhysiologyParams>) {
        this.params[k] = this.tweenStartParams[k] + (this.targetParams[k] - this.tweenStartParams[k]) * ease;
      }
      if (u >= 1) this.tweenActive = false;
    }

    // Pleural leak dynamics
    const leakGoal = this.pneumothoraxTargetOn ? 1.0 : 0.0;
    const leakRate = this.pneumothoraxTargetOn ? 0.45 : 0.30;
    this.pleuralLeak += (leakGoal - this.pleuralLeak) * (1 - Math.exp(-leakRate * dt));

    // Chest drain evacuates pleural air (time constant 3 s -> ~98% evacuated by 12 s)
    if (this.chestDrainActive) {
      this.drainElapsed += dt;
      this.pleuralLeak *= Math.exp(-dt / 3.0);
      if (this.pleuralLeak < 0.012 && !this.pneumothoraxTargetOn) {
        this.pleuralLeak = 0;
        this.chestDrainActive = false;
        this.drainElapsed = 0;
      }
    }

    // Bronchodilator: visible aerosol plume + smooth muscle relaxation toward healthy baseline
    if (this.bronchodilatorCooldown > 0) this.bronchodilatorCooldown = Math.max(0, this.bronchodilatorCooldown - dt);
    if (this.bronchodilatorBurstTimer > 0) {
      this.bronchodilatorBurstTimer = Math.max(0, this.bronchodilatorBurstTimer - dt);
      this.bronchodilatorBurst = Math.sin(((this.bronchodilatorBurstTimer / 2.4) * Math.PI));
      if (this.bronchodilatorBurst < 0.05 && this.bronchodilatorBurstTimer < 1e-4) this.bronchodilatorBurst = 0;
    } else {
      this.bronchodilatorBurst = 0;
    }
    if (this.bronchodilatorEffectTimer > 0) {
      this.bronchodilatorEffectTimer = Math.max(0, this.bronchodilatorEffectTimer - dt);
      // First-order relaxation toward relaxed baseline tone (time constant ~8 s)
      const relaxedTarget = 0.12;
      this.params.smoothMuscleTone += (relaxedTarget - this.params.smoothMuscleTone) * (1 - Math.exp(-dt / 8.0));
      this.targetParams.smoothMuscleTone = this.params.smoothMuscleTone;
    }

    // --- Brainstem oscillator & muscle pressure ---
    const sao2Pct = this.sao2True * 100;
    const hypoxicRRDrive = Math.max(0, 91 - sao2Pct) * 0.34 + Math.max(0, 83 - sao2Pct) * 0.85;
    const hypercapnicRRDrive = (this.paco2State - 40) * 0.20;
    const rrGoal = clamp(14 + hypoxicRRDrive + hypercapnicRRDrive, 5, 40);
    this.rrCurrent += (rrGoal - this.rrCurrent) * (1 - Math.exp(-dt / 3.5));

    let pMus = 0;
    const effort = clamp(this.params.respiratoryDrive, 0.3, 2.5) *
      (1 + 0.018 * Math.max(0, this.paco2State - 40) + 0.03 * Math.max(0, 92 - sao2Pct));

    if (this.fvcPhase === 'inhale_to_tlc') {
      pMus = 17.5;
      this.fvcElapsed += dt;
      const vTot = this.vL + this.vR;
      if (vTot >= TLC_LITERS * 0.985 || this.fvcElapsed >= 5.0) {
        this.fvcPhase = 'forced_exhale';
        this.fvcElapsed = 0;
        this.fvcStartV = vTot;
        this.fvcFev1 = 0;
        this.fvcPef = 0;
        this.fvcFlowVolume = [];
        this.fvcVolumeTime = [[0, 0]];
      }
    } else if (this.fvcPhase === 'forced_exhale') {
      pMus = -46.0;
      this.fvcElapsed += dt;
      if (this.fvcElapsed >= 6.0) {
        this.fvcPhase = 'done';
        this.fvcElapsed = 0;
        const vTot = this.vL + this.vR;
        this.lastFvc = Math.max(0.05, this.fvcStartV - vTot);
        this.lastFev1 = this.fvcFev1;
        this.lastRatio = this.lastFvc > 0.05 ? this.lastFev1 / this.lastFvc : 0;
        this.lastPef = this.fvcPef;
      }
    } else if (this.fvcPhase === 'done') {
      // Brief post-maneuver recovery at TLC before spontaneous breathing and capnography resume
      this.fvcElapsed += dt;
      pMus = 12.0;
      if (this.fvcElapsed >= 0.8) {
        this.fvcPhase = 'idle';
        this.fvcElapsed = 0;
        this.phase = 0;
      }
    } else if (this.inhaleHold) {
      pMus = 14.0;
      this.activeBreathRate *= Math.exp(-dt / 1.0);
    } else if (this.exhaleHold) {
      pMus = -16.0;
      this.activeBreathRate *= Math.exp(-dt / 1.0);
    } else {
      const rrHz = Math.max(3, this.rrCurrent) / 60;
      const prevPhase = this.phase;
      this.phase = (this.phase + rrHz * dt) % 1;
      const ti = this.inspiratoryFraction;
      this.activeBreathRate += (this.rrCurrent - this.activeBreathRate) * (1 - Math.exp(-dt / 3.0));
      if (this.phase < ti) {
        const u = this.phase / ti;
        pMus = 2.45 * effort * Math.pow(Math.sin(Math.PI * u), 1.1);
      } else {
        const u = (this.phase - ti) / (1 - ti);
        pMus = 0.35 * Math.exp(-u * 10.0);
      }
      void prevPhase;
    }

    const vTot = this.vL + this.vR;
    const tone = clamp(this.params.smoothMuscleTone, 0, 1);
    const surf = clamp(this.params.surfactant, 0, 1);

    // Poiseuille peripheral airway resistance: R_periph proportional to 1/r^4
    const rFactor = Math.max(0.34, 1.0 - 0.55 * tone);
    const poiseuilleFactor = 1 / Math.pow(rFactor, 4);
    const emphysemaCollapse = clamp((this.params.compliance - 0.16) / 0.08, 0, 1);
    // Expiratory airway narrowing in emphysema (collapsible small airways)
    const expCollapseMult = 1.0 + 1.9 * emphysemaCollapse;
    const expMultL = this.qL < 0 ? expCollapseMult : 1.0;
    const expMultR = this.qR < 0 ? expCollapseMult : 1.0;
    const tractionL = Math.pow(FRC_L_COMP / Math.max(0.3, this.vL), 0.55);
    const tractionR = Math.pow(FRC_R_COMP / Math.max(0.3, this.vR), 0.55);
    this.rAwL = (0.95 + 1.05 * poiseuilleFactor) * tractionL * expMultL;
    this.rAwR = (0.95 + 1.05 * poiseuilleFactor) * tractionR * expMultR;

    // Compliance-dependent relaxation volumes (elastic recoil determines unopposed FRC)
    const surfactantComplianceFactor = 0.40 + 0.60 * surf;
    const cLungBase = clamp(this.params.compliance, 0.02, 0.25);
    const cLungEff = cLungBase * surfactantComplianceFactor;
    const eLung = 1 / cLungEff;
    const eChest = 4.6;

    const restFraction = Math.pow(cLungBase / 0.16, 0.36) * (0.88 + 0.12 * surf);
    const vRelTot = FRC_TOT * restFraction;
    const vEqL0 = vRelTot * 0.45;
    const vEqR0 = vRelTot * 0.55;

    // Unstressed volume for transpulmonary elastic recoil reporting
    const vUnstressed = 1.55 * Math.pow(cLungBase / 0.16, 0.25);

    // Pleural coupling & unopposed recoil collapse on right during pneumothorax
    const leakR = this.pleuralLeak;
    const vEqR = vEqR0 * (1 - 0.50 * leakR);
    const vEqL = vEqL0 * (1 - 0.06 * leakR);
    const transmissionR = 1 - 0.80 * leakR;
    const transmissionL = 1 - 0.08 * leakR;
    const drainSuction = this.chestDrainActive ? 3.2 : 0;

    const elastL = eLung * 0.85 + eChest * 0.70;
    const elastR = eLung * 0.85 + eChest * 0.70;

    // Hysteresis term from surface tension / Laplace law (wider P-V loop when surfactant low)
    const hystScale = 2.2 * (1.0 - surf) * (eLung / 6.25);
    const hystL = hystScale * Math.tanh(this.qL * 0.9);
    const hystR = hystScale * Math.tanh(this.qR * 0.9);

    let qRawL = (pMus * transmissionL - elastL * (this.vL - vEqL) - hystL) / Math.max(0.15, this.rAwL);
    let qRawR = (pMus * transmissionR - elastR * (this.vR - vEqR) + drainSuction * leakR - hystR) / Math.max(0.15, this.rAwR);

    if (this.inhaleHold) {
      // Breath held with glottis closed: inspiratory recoil pressure trapped, zero net flow after equilibration
      qRawL = Math.min(qRawL, Math.max(0, (vTot * 1.08 - vTot)) * 0.0); // no inflation above current trapped volume
      qRawL = this.vL >= this.inhaleStartV * 1.12 ? 0 : Math.max(0, qRawL) * 0.05;
      qRawR = this.vR >= this.inhaleStartV * 0.55 ? 0 : Math.max(0, qRawR) * 0.05;
    }
    if (this.exhaleHold) {
      // Expiratory muscles relax once lung approaches functional residual + closure floor
      const closureFloor = 1.75;
      if (vTot <= closureFloor) qRawL = 0, qRawR = 0;
      else {
        qRawL = Math.min(0, qRawL);
        qRawR = Math.min(0, qRawR);
      }
    }

    // Dynamic expiratory flow limitation (only under positive pleural pressure forced efforts)
    const lungElasticRecoilL = Math.max(0.3, (1 / cLungBase) * 0.7 * Math.max(0.1, this.vL - RV_L_COMP));
    const lungElasticRecoilR = Math.max(0.3, (1 / cLungBase) * 0.7 * Math.max(0.1, this.vR - RV_R_COMP));
    const patencyFactor = clamp(1 - 0.40 * tone, 0.28, 1) * (1 - 0.34 * emphysemaCollapse);
    const toneCeilingDiv = 1 + 2.4 * tone * tone;
    const vMaxCapL = Math.max(0.25, (0.85 * Math.sqrt(lungElasticRecoilL) * patencyFactor) / toneCeilingDiv);
    const vMaxCapR = Math.max(0.28, (1.05 * Math.sqrt(lungElasticRecoilR) * patencyFactor) / toneCeilingDiv);
    const pPlApprox = -pMus * transmissionL + eChest * (vTot - vRelTot);
    const forcedEffort = this.fvcPhase === 'forced_exhale' || pPlApprox > 16;
    if (forcedEffort) {
      qRawL = softLimitNegative(qRawL, vMaxCapL);
      qRawR = softLimitNegative(qRawR, vMaxCapR);
    }

    // Smooth expiratory flow taper as lung approaches closing volume (residual volume floor)
    const closeL = RV_L_COMP * 0.80;
    const closeR = RV_R_COMP * 0.80;
    if (qRawL < 0) qRawL *= Math.tanh(Math.max(0, (this.vL - closeL) / 0.22));
    if (qRawR < 0) qRawR *= Math.tanh(Math.max(0, (this.vR - closeR) / 0.22));
    const minL = RV_L_COMP * 0.72;
    const minR = RV_R_COMP * 0.72;
    const maxL = TLC_LITERS * 0.45 * 1.04;
    const maxR = TLC_LITERS * 0.55 * 1.04;
    if (this.vL <= minL && qRawL < 0) qRawL = 0;
    if (this.vR <= minR && qRawR < 0) qRawR = 0;
    if (this.vL >= maxL && qRawL > 0) qRawL = 0;
    if (this.vR >= maxR && qRawR > 0) qRawR = 0;

    this.vL = clamp(this.vL + qRawL * dt, minL, maxL);
    this.vR = clamp(this.vR + qRawR * dt, minR, maxR);
    const qTot = qRawL + qRawR;
    this.qL = this.qL * 0.6 + qRawL * 0.4;
    this.qR = this.qR * 0.6 + qRawR * 0.4;

    // True tidal volume from inspiratory volume excursion and breath-period ventilation
    if (this.fvcPhase === 'idle' && !this.inhaleHold && !this.exhaleHold) {
      const nowInInhale = this.phase < this.inspiratoryFraction;
      if (nowInInhale && !this.wasInInhale) {
        const period = Math.max(0.6, this.timeSeconds - this.lastInhaleStartTime);
        this.lastInhaleStartTime = this.timeSeconds;
        this.lastBreathPeriod = period;
        this.inhaleStartV = this.vL + this.vR;
        this.inhalePeakV = this.inhaleStartV;
      }
      if (nowInInhale) {
        this.inhalePeakV = Math.max(this.inhalePeakV, this.vL + this.vR);
      } else if (this.wasInInhale) {
        const excursion = Math.max(0.06, this.inhalePeakV - this.inhaleStartV);
        this.lastVtMl = excursion * 1000;
        this.filteredVtMl = this.filteredVtMl * 0.6 + this.lastVtMl * 0.4;
        const period = Math.max(0.8, this.lastBreathPeriod);
        const vtL = this.lastVtMl / 1000;
        this.mvTargetState = clamp((vtL / period) * 60, 0.5, 38);
        this.vaTargetState = clamp(((vtL - DEAD_SPACE_L) / period) * 60, 0.2, 34);
      }
      this.wasInInhale = nowInInhale;
      this.mvLMin += (this.mvTargetState - this.mvLMin) * (1 - Math.exp(-dt / 2.2));
      this.vaLMin += (this.vaTargetState - this.vaLMin) * (1 - Math.exp(-dt / 2.2));
    } else if (this.inhaleHold || this.exhaleHold) {
      // Apnea: alveolar ventilation falls toward zero as breathing stops
      this.mvLMin *= Math.exp(-dt / 1.2);
      this.vaLMin *= Math.exp(-dt / 1.2);
    } else {
      this.mvLMin *= Math.exp(-dt / 2.0);
      this.vaLMin *= Math.exp(-dt / 2.0);
    }

    // FVC measurements
    if (this.fvcPhase === 'forced_exhale') {
      const exhaledNow = Math.max(0, this.fvcStartV - (this.vL + this.vR));
      const prevEntry = this.fvcVolumeTime.length ? this.fvcVolumeTime[this.fvcVolumeTime.length - 1] : ([Math.max(0, this.fvcElapsed - dt), 0] as [number, number]);
      if (this.fvcElapsed <= 1.0) {
        if (this.fvcElapsed >= 1.0) {
          const alpha = clamp((1.0 - prevEntry[0]) / Math.max(1e-6, this.fvcElapsed - prevEntry[0]), 0, 1);
          this.fvcFev1 = prevEntry[1] + (exhaledNow - prevEntry[1]) * alpha;
        } else {
          this.fvcFev1 = exhaledNow;
        }
      }
      const expFlow = Math.max(0, -qTot);
      if (this.fvcElapsed <= 1.5) this.fvcPef = Math.max(this.fvcPef, expFlow);
      this.fvcSampleTimer += dt;
      if (this.fvcSampleTimer >= 1 / 60) {
        this.fvcSampleTimer = 0;
        this.fvcFlowVolume.push([exhaledNow, expFlow]);
        this.fvcVolumeTime.push([this.fvcElapsed, exhaledNow]);
      }
    }

    // Ventilation updated breath-by-breath above (period-based minute and alveolar ventilation)

    // Arterial CO2 homeostasis driven by alveolar ventilation (non-singular, physiologically bounded at apnea)
    const vaEffective = Math.max(0, this.vaLMin);
    const paco2Equilibrium = clamp(40 * Math.pow(VA_REFERENCE_L_MIN / Math.max(0.35, vaEffective), 0.95), 11, 56);
    this.paco2Ss = paco2Equilibrium;
    this.paco2State += (paco2Equilibrium - this.paco2State) * (1 - Math.exp(-dt / 14));

    // Alveolar oxygen partial pressure
    const pb = 760 * Math.exp(-this.params.altitude / 8434);
    const pio2 = this.params.fiO2 * (pb - 47);
    const paco2 = this.paco2State;
    const pao2Alv = Math.max(1, pio2 - paco2 * (this.params.fiO2 + (1 - this.params.fiO2) / 0.8));
    this.pao2IdealState = pao2Alv;

    // Shunt fraction from V/Q mismatch and pneumothorax intrapulmonary shunt
    const collapseRightFrac = clamp(1 - (this.vR - RV_R_COMP) / (FRC_R_COMP - RV_R_COMP), 0, 1);
    const bronchospasmShunt = 0.02 + 0.20 * Math.pow(tone, 1.6);
    const pneumoShunt = 0.28 * leakR * (0.4 + 0.6 * collapseRightFrac);
    const atelectasisShunt = Math.max(0, 0.5 - surf) * 0.40;
    const shunt = clamp(bronchospasmShunt + pneumoShunt + atelectasisShunt, 0.015, 0.55);
    this.shuntFractionState = shunt;

    // Diffusing capacity limitation (emphysema/fibrosis/low surfactant reduce DLCO equilibration)
    const compNorm = clamp((this.params.compliance - 0.05) / 0.11, 0.12, 1.4);
    const diffEff = clamp(0.40 + 0.38 * compNorm + 0.12 * surf - 0.08 * (1 - surf), 0.25, 1.0);
    const dlGradient = Math.max(0, pao2Alv - 40) * (1 - diffEff) * 0.55;
    const idealCapPo2 = Math.max(5, pao2Alv - dlGradient);

    // Shunt blood mixing via oxygen content and Fick a-v difference
    const hemoglobin = clamp(this.params.hemoglobin, 5, 20);
    const sIdeal = hbSaturationFromPo2(idealCapPo2, paco2);
    const ccContent = oxygenContent(sIdeal, hemoglobin, idealCapPo2);
    const vo2MlMin = 250;
    this.cardiacOutput += (clamp(5.2 * (68 / Math.max(40, this.heartRateState)) * (1 + (14.5 - hemoglobin) * 0.03), 3.2, 9.0) - this.cardiacOutput) * (1 - Math.exp(-dt / 4));
    const avDiff = clamp((100 * vo2MlMin) / Math.max(2500, this.cardiacOutput * 1000), 2.8, 7.5);
    const cvTargetContent = ccContent - avDiff;
    // Invert content linearly by saturation with dissolved O2 estimate
    let cvSat = clamp(cvTargetContent / Math.max(5, 1.34 * hemoglobin), 0.04, 0.96);
    for (let it = 0; it < 5; it++) {
      const pvEst = po2FromSaturation(cvSat, paco2);
      const cEst = oxygenContent(cvSat, hemoglobin, pvEst);
      cvSat = clamp(cvSat + (cvTargetContent - cEst) / (1.34 * hemoglobin), 0.04, 0.98);
    }
    const cvPo2 = po2FromSaturation(cvSat, paco2);
    const cvContentExact = oxygenContent(cvSat, hemoglobin, cvPo2);
    const caMixed = (1 - shunt) * ccContent + shunt * cvContentExact;

    let saFrac = sIdeal;
    for (let it = 0; it < 6; it++) {
      const paEst = po2FromSaturation(saFrac, paco2);
      const cEst = oxygenContent(saFrac, hemoglobin, paEst);
      saFrac = clamp(saFrac + (caMixed - cEst) / (1.34 * hemoglobin), 0.2, 0.998);
    }
    this.sao2True = saFrac;
    const paCurve = po2FromSaturation(saFrac, paco2);
    this.pao2State += (paCurve - this.pao2State) * (1 - Math.exp(-dt / 0.9));
    this.spo2Display += (saFrac * 100 - this.spo2Display) * (1 - Math.exp(-dt / 1.35));

    // Heart rate adaptation
    const hrGoal = clamp(66 + Math.max(0, 94 - saFrac * 100) * 1.7 + Math.max(0, paco2 - 44) * 0.5 + Math.max(0, tone - 0.4) * 9, 50, 165);
    this.heartRateState += (hrGoal - this.heartRateState) * (1 - Math.exp(-dt / 2.8));

    // Plethysmogram & capnogram waveforms
    this.cardiacPhase = (this.cardiacPhase + (this.heartRateState / 60) * dt) % 1;
    const cp = this.cardiacPhase;
    const plethWave =
      Math.exp(-Math.pow((cp - 0.16) / 0.055, 2)) +
      0.42 * Math.exp(-Math.pow((cp - 0.39) / 0.075, 2)) +
      0.07;
    const capno = this.computeCapnogram();

    this.histSampleAccum += dt;
    if (this.histSampleAccum >= 1 / 60) {
      this.histSampleAccum -= 1 / 60;
      this.plethHistory.push(plethWave);
      if (this.plethHistory.length > 600) this.plethHistory.shift();
      this.capnoHistory.push(capno);
      if (this.capnoHistory.length > 600) this.capnoHistory.shift();
    }

    // Dynamic transpulmonary pressure with viscoelastic stress relaxation (updated every 1/120 s)
    this.stressVolState += (vTot - this.stressVolState) * (1 - Math.exp(-dt / 0.22));
    const visco = 6.5 * (vTot - this.stressVolState) + 0.22 * Math.tanh(qTot * 5);
    const pElasticDyn = eLung * (vTot - (FRC_TOT * restFraction)) + hystL + hystR + visco;
    this.loopAccum += dt;
    if (this.loopAccum >= 1 / 60) {
      this.loopAccum -= 1 / 60;
      this.pvLoop.push([pElasticDyn, vTot]);
      if (this.pvLoop.length > 420) this.pvLoop.shift();
    }
    this.fvAccum += dt;
    if (this.fvAccum >= 1 / 60) {
      this.fvAccum -= 1 / 60;
      if (this.fvcPhase === 'idle' && !this.inhaleHold && !this.exhaleHold) {
        this.liveFlowVolume.push([vTot - FRC_TOT, qTot]);
        if (this.liveFlowVolume.length > 420) this.liveFlowVolume.shift();
      }
    }

    // Expose elastic recoil pressure scaled with surface tension for placards & tests
    this.lastTranspulmonaryPressure = (eLung * Math.max(0.15, vTot - vUnstressed)) / Math.max(1.2, Math.pow(FRC_TOT / Math.max(0.4, vTot), 0.2)) + 4.5 * (1 - surf);
  }

  private lastTranspulmonaryPressure = 6.0;

  private capnoFilteredState = 0;
  private computeCapnogram(): number {
    const ph = this.phase;
    const ti = this.inspiratoryFraction;
    let target = 0;
    if (!this.inhaleHold && (this.fvcPhase === 'idle' || this.fvcPhase === 'done')) {
      if (ph >= ti) {
        // Expiration: phase II alveolar wash-in over first 14% of expiration, phase III sloped plateau to end-tidal
        const eu = clamp((ph - ti) / Math.max(0.1, 1 - ti), 0, 1);
        const upstroke = smoothstep(0, 0.14, eu);
        const etco2 = Math.max(0, this.paco2State - 2.5);
        target = etco2 * (0.88 + 0.12 * smoothstep(0, 1, eu)) * upstroke;
      } else {
        // Early inspiration: washout tail decaying smoothly to zero (rounded inspiratory downstroke)
        const iu = ph / Math.max(0.08, ti);
        const wash = Math.exp(-iu * 9.0) * (1 - smoothstep(0.12, 0.42, iu));
        const etco2 = Math.max(0, this.paco2State - 2.5);
        target = etco2 * 0.88 * wash;
      }
    }
    // Capnometer sampling line / sensor lag (tau ~ 85 ms)
    this.capnoFilteredState += (target - this.capnoFilteredState) * 0.16;
    return Math.max(0, this.capnoFilteredState);
  }

  private currentPMusApprox(): number {
    if (this.fvcPhase === 'inhale_to_tlc') return 17.5;
    if (this.fvcPhase === 'forced_exhale') return -46;
    if (this.inhaleHold) return 14;
    if (this.exhaleHold) return -16;
    const ti = this.inspiratoryFraction;
    if (this.phase < ti) {
      const u = this.phase / ti;
      const effort = clamp(this.params.respiratoryDrive, 0.3, 2.5);
      return 2.45 * effort * Math.pow(Math.sin(Math.PI * u), 1.1);
    }
    return 0;
  }

  getSummary(): PhysiologySummary {
    const vTot = this.vL + this.vR;
    const leftNorm = clamp((this.vL - RV_L_COMP) / (FRC_L_COMP * 2.15 - RV_L_COMP), 0, 1.35);
    const rightNorm = clamp((this.vR - RV_R_COMP) / (FRC_R_COMP * 2.15 - RV_R_COMP), 0, 1.35);
    const overallNorm = clamp((vTot - RV_L) / (TLC_LITERS - RV_L), 0, 1.2);
    const surf = clamp(this.params.surfactant, 0, 1);
    const atelectasis = clamp((0.45 - surf) * 2.4, 0, 0.62);
    const rightCollapse = clamp(this.pleuralLeak * 0.92 + Math.max(0, 0.65 - this.vR / FRC_R_COMP) * 0.4, 0, 0.98);
    const leftCollapse = clamp(atelectasis * 0.35 + Math.max(0, 0.6 - this.vL / FRC_L_COMP) * 0.3, 0, 0.6);

    const healthyRes = 2.0;
    const meanRes = 0.45 * this.rAwL + 0.55 * this.rAwR;
    const burst = this.bronchodilatorBurstTimer > 0
      ? Math.max(this.bronchodilatorBurst, Math.sin((this.bronchodilatorBurstTimer / 2.4) * Math.PI))
      : 0;

    return {
      timeSeconds: this.timeSeconds,
      volumeLiters: vTot,
      volumeLeftLiters: this.vL,
      volumeRightLiters: this.vR,
      leftVolumeNorm: leftNorm,
      rightVolumeNorm: rightNorm,
      lungVolumeFraction: clamp(0.12 + overallNorm * 1.15, 0.06, 1.25),
      tidalVolumeMl: this.filteredVtMl,
      lastTidalVolumeMl: this.lastVtMl,
      airflowLs: this.qL + this.qR,
      flowLeftLs: this.qL,
      flowRightLs: this.qR,
      minuteVentilationLMin: this.mvLMin,
      alveolarVentilationLMin: this.vaLMin,
      airwayResistanceLeft: this.rAwL,
      airwayResistanceRight: this.rAwR,
      airwayResistanceRatio: meanRes / healthyRes,
      bronchotonus: this.bronchotonusSafe,
      musclePressureCmH2O: this.currentPMusApprox(),
      pleuralPressureCmH2O: -this.currentPMusApprox() * (1 - 0.5 * this.pleuralLeak) + 4.6 * (vTot - FRC_TOT),
      transpulmonaryPressureCmH2O: this.lastTranspulmonaryPressure,
      hysteresisArea: (1 - surf) * 2.6,
      spo2: this.spo2Display,
      sao2: this.sao2True * 100,
      pao2: this.pao2State,
      pao2Ideal: this.pao2IdealState,
      paco2: this.paco2State,
      etco2: Math.max(0, this.paco2State - 2.5),
      capnogram: this.computeCapnogram(),
      plethValue: this.plethHistory[this.plethHistory.length - 1] ?? 0.5,
      cardiacPhase: this.cardiacPhase,
      heartRate: this.heartRateState,
      respiratoryRate: this.rrCurrent,
      cardiacOutputLMin: this.cardiacOutput,
      shuntFraction: this.shuntFractionState,
      pleuralLeak: this.pleuralLeak,
      rightCollapse,
      leftCollapse,
      pneumothoraxTargetOn: this.pneumothoraxTargetOn,
      chestDrainActive: this.chestDrainActive,
      chestDrainProgress: this.chestDrainActive ? clamp(this.drainElapsed / 12, 0, 1) : this.pleuralLeak < 0.02 ? 1 : 0,
      atelectasisFraction: atelectasis,
      surfactantValue: surf,
      bronchodilatorCooldown: this.bronchodilatorCooldown,
      bronchodilatorBurstActive: burst,
      bronchodilatorDosesGiven: this.bronchodilatorDosesGiven,
      inhaleHold: this.inhaleHold,
      exhaleHold: this.exhaleHold,
      paused: this.paused,
      fvcPhase: this.fvcPhase,
      fvcElapsed: this.fvcElapsed,
      fvcExhaledLiters: Math.max(0, this.fvcStartV - vTot),
      fvcStartVolumeLiters: this.fvcStartV,
      lastFev1: this.lastFev1,
      lastFvc: this.lastFvc,
      lastRatio: this.lastRatio,
      lastPef: this.lastPef,
      fvcFlowVolume: this.fvcFlowVolume.slice(),
      fvcVolumeTime: this.fvcVolumeTime.slice(),
      referenceFev1: this.referenceFev1,
      referenceFvc: this.referenceFvc,
      referenceRatio: this.referenceRatio,
      qualityNote: 'fixed-120hz-deterministic',
    };
  }

  regionalSpO2(region: 'airway' | 'leftLung' | 'rightLung' | 'vessel' | 'acinus' | 'pleura' | 'diaphragm'): number {
    const base = this.sao2True * 100;
    switch (region) {
      case 'rightLung':
        return clamp(base - this.shuntFractionState * 30 - this.pleuralLeak * 5, 35, 99.5);
      case 'leftLung':
        return clamp(base + 1.1 - this.shuntFractionState * 10, 40, 99.5);
      case 'vessel':
        return clamp(this.sao2True * 100 * 0.76, 30, 80);
      case 'acinus':
        return clamp(base - this.shuntFractionState * 7, 40, 99.5);
      default:
        return clamp(base, 40, 99.6);
    }
  }

  ventilationPerfusionRatio(region: 'leftLung' | 'rightLung' | 'acinus' = 'leftLung'): number {
    const baseVQ = 0.85;
    if (region === 'rightLung') {
      return clamp(baseVQ * (1 - 0.72 * this.pleuralLeak) * clamp(2.0 / (1 + this.bronchotonusSafe), 0.3, 1.4), 0.06, 3.5);
    }
    return clamp(baseVQ * clamp(2.0 / (1 + this.bronchotonusSafe), 0.35, 1.6), 0.12, 3.2);
  }

  get bronchotonusSafe(): number {
    return clamp(this.params.smoothMuscleTone, 0, 1);
  }

  advanceSimulated(seconds: number): void {
    const steps = Math.max(1, Math.ceil(seconds / FIXED_DT));
    const dt = seconds / steps;
    for (let i = 0; i < steps; i++) this.stepFixed(dt);
  }

  get bohrFactor(): number {
    return bohrFactor(this.paco2State);
  }
}
