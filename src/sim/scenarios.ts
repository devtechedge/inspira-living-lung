import type { PhysiologyParams, ScenarioKey } from './types';

export interface ScenarioDefinition {
  key: ScenarioKey;
  label: string;
  shortLabel: string;
  blurb: string;
  params: Partial<PhysiologyParams>;
  pneumothorax?: boolean;
}

export const HEALTHY_PARAMS: PhysiologyParams = {
  respiratoryDrive: 1.0,
  smoothMuscleTone: 0.12,
  compliance: 0.16,
  surfactant: 0.95,
  hemoglobin: 14.5,
  altitude: 0,
  fiO2: 0.21,
};

export const SCENARIOS: ScenarioDefinition[] = [
  {
    key: 'healthy',
    label: 'Healthy Rest',
    shortLabel: 'Healthy',
    blurb: 'Unlaboured tidal breathing, patent small airways, high dynamic compliance.',
    params: { ...HEALTHY_PARAMS },
    pneumothorax: false,
  },
  {
    key: 'bronchospasm',
    label: 'Acute Bronchospasm',
    shortLabel: 'Bronchospasm',
    blurb: 'Smooth-muscle contraction narrows small bronchioles; Poiseuille resistance rises and FEV1/FVC falls.',
    params: {
      smoothMuscleTone: 0.84,
      compliance: 0.15,
      surfactant: 0.92,
      respiratoryDrive: 1.35,
      altitude: 0,
      fiO2: 0.21,
    },
    pneumothorax: false,
  },
  {
    key: 'emphysema',
    label: 'Emphysema',
    shortLabel: 'Emphysema',
    blurb: 'Loss of elastic recoil and surfactant surface area reduces recoil pressure, causing air trapping and expiratory collapse.',
    params: {
      compliance: 0.24,
      surfactant: 0.58,
      smoothMuscleTone: 0.38,
      respiratoryDrive: 1.15,
      altitude: 0,
      fiO2: 0.21,
    },
    pneumothorax: false,
  },
  {
    key: 'fibrosis',
    label: 'Pulmonary Fibrosis',
    shortLabel: 'Fibrosis',
    blurb: 'Stiff fibrotic parenchyma drops lung compliance; reduced diffusing capacity lowers arterial PO2.',
    params: {
      compliance: 0.048,
      surfactant: 0.78,
      smoothMuscleTone: 0.16,
      respiratoryDrive: 1.4,
      altitude: 0,
      fiO2: 0.21,
    },
    pneumothorax: false,
  },
  {
    key: 'altitude',
    label: 'High Altitude 4,500 m',
    shortLabel: 'Altitude 4.5 km',
    blurb: 'Barometric pressure falls to ~433 mmHg, reducing inspired PO2 and triggering hypoxic hyperventilation.',
    params: {
      altitude: 4500,
      fiO2: 0.21,
      compliance: 0.16,
      smoothMuscleTone: 0.14,
      surfactant: 0.95,
      respiratoryDrive: 1.0,
    },
    pneumothorax: false,
  },
];

export function scenarioByKey(key: ScenarioKey): ScenarioDefinition {
  return SCENARIOS.find((s) => s.key === key) ?? SCENARIOS[0];
}
