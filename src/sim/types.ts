export interface PhysiologyParams {
  respiratoryDrive: number; // 0.4 .. 2.2 multiplier
  smoothMuscleTone: number; // T_b 0 .. 1
  compliance: number; // lung compliance L/cmH2O (0.02 fibrosis .. 0.25 emphysema; 0.16 normal)
  surfactant: number; // 0 .. 1
  hemoglobin: number; // g/dL 6 .. 16
  altitude: number; // m 0 .. 8000
  fiO2: number; // 0.21 .. 1.0
}

export interface FVCResults {
  fev1Liters: number;
  fvcLiters: number;
  ratio: number;
  pefLs: number;
  timestamp: number;
}

export type FVCPhase = 'idle' | 'inhale_to_tlc' | 'forced_exhale' | 'done';

export type ScenarioKey = 'healthy' | 'bronchospasm' | 'emphysema' | 'fibrosis' | 'altitude';

export interface PhysiologySummary {
  timeSeconds: number;
  // Volumes and flows
  volumeLiters: number;
  volumeLeftLiters: number;
  volumeRightLiters: number;
  leftVolumeNorm: number; // 0..1 relative RV..TLC per compartment
  rightVolumeNorm: number;
  lungVolumeFraction: number; // overall normalized stretch (drives bones & Inhale_Dome)
  tidalVolumeMl: number;
  lastTidalVolumeMl: number;
  airflowLs: number; // + inspiration, - expiration
  flowLeftLs: number;
  flowRightLs: number;
  minuteVentilationLMin: number;
  alveolarVentilationLMin: number;
  airwayResistanceLeft: number;
  airwayResistanceRight: number;
  airwayResistanceRatio: number; // relative to healthy baseline ~2 cmH2O*s/L
  bronchotonus: number; // effective smooth muscle tone 0..1 driving shader constriction
  // Respiratory mechanics pressures
  musclePressureCmH2O: number;
  pleuralPressureCmH2O: number;
  transpulmonaryPressureCmH2O: number;
  hysteresisArea: number;
  // Blood gases and circulation
  spo2: number; // percent, filtered pulse-oximetry value
  sao2: number; // true arterial oxygen saturation percent
  pao2: number; // arterial mmHg estimate
  pao2Ideal: number; // ideal alveolar PO2 mmHg
  paco2: number; // mmHg
  etco2: number; // end-tidal mmHg (instant capnogram value)
  capnogram: number; // instantaneous exhaled CO2 mmHg (0..PaCO2)
  plethValue: number; // arterial plethysmogram signal 0..1
  cardiacPhase: number; // 0..1 cardiac cycle phase for systole morph
  heartRate: number; // bpm
  respiratoryRate: number; // breaths/min (current rhythm)
  cardiacOutputLMin: number;
  shuntFraction: number; // 0..0.6
  // Pathology & rescue states
  pleuralLeak: number; // 0 sealed .. 1 fully open pneumothorax
  rightCollapse: number; // 0..1 morph weight collapsing right lung lobes
  leftCollapse: number; // 0..1 morph weight collapsing left lung lobes
  pneumothoraxTargetOn: boolean;
  chestDrainActive: boolean;
  chestDrainProgress: number; // 0..1 progress of current drain treatment
  atelectasisFraction: number; // surfactant-driven small sac collapse fraction
  surfactantValue: number;
  bronchodilatorCooldown: number; // seconds remaining before next aerosol can be given
  bronchodilatorBurstActive: number; // 0..1 visual aerosol plume intensity (0..1)
  bronchodilatorDosesGiven: number;
  // Spirometry / maneuvers
  inhaleHold: boolean;
  exhaleHold: boolean;
  paused: boolean;
  fvcPhase: FVCPhase;
  fvcElapsed: number;
  fvcExhaledLiters: number;
  fvcStartVolumeLiters: number;
  lastFev1: number | null;
  lastFvc: number | null;
  lastRatio: number | null;
  lastPef: number | null;
  fvcFlowVolume: Array<[number, number]>; // [volume exhaled L, expiratory flow L/s]
  fvcVolumeTime: Array<[number, number]>; // [time s, volume exhaled L]
  referenceFev1: number;
  referenceFvc: number;
  referenceRatio: number;
  qualityNote: string;
}
