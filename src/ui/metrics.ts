import type { PhysiologySummary } from '../sim/types';
import type { PlacardMetric } from '../engine/manifest';

export function computeLiveMetrics(id: string, s: PhysiologySummary | null): PlacardMetric[] {
  if (!s) return [];
  switch (id) {
    case 'airway':
    case 'cartilage':
      return [
        { label: 'Airflow', value: `${s.airflowLs >= 0 ? '+' : ''}${s.airflowLs.toFixed(2)} L/s` },
        { label: 'Airway R', value: `${(s.airwayResistanceRatio * 2).toFixed(2)} cmH₂O·s/L` },
        { label: 'Muscle tone', value: `${Math.round(s.bronchotonus * 100)}%` },
      ];
    case 'lung_right':
      return [
        { label: 'Right lung', value: `${s.volumeRightLiters.toFixed(2)} L` },
        { label: 'Pleural leak', value: `${Math.round(s.pleuralLeak * 100)}%` },
        { label: 'Total lungs', value: `${s.volumeLiters.toFixed(2)} L` },
      ];
    case 'lung_left':
      return [
        { label: 'Left vol', value: `${s.volumeLeftLiters.toFixed(2)} L` },
        { label: 'Tidal vol', value: `${Math.round(s.tidalVolumeMl)} mL` },
        { label: 'SpO₂', value: `${s.spo2.toFixed(1)}%` },
      ];
    case 'diaphragm':
      return [
        { label: 'Muscle P', value: `${s.musclePressureCmH2O.toFixed(1)} cmH₂O` },
        { label: 'Pleural P', value: `${s.pleuralPressureCmH2O.toFixed(1)} cmH₂O` },
        { label: 'RR', value: `${s.respiratoryRate.toFixed(1)} /min` },
      ];
    case 'heart':
      return [
        { label: 'Heart rate', value: `${Math.round(s.heartRate)} bpm` },
        { label: 'Cardiac output', value: `${s.cardiacOutputLMin.toFixed(2)} L/min` },
        { label: 'SaO₂', value: `${s.sao2.toFixed(1)}%` },
      ];
    case 'vessel':
    case 'aorta':
      return [
        { label: 'Perfusion flow', value: `${s.cardiacOutputLMin.toFixed(2)} L/min` },
        { label: 'PaO₂', value: `${Math.round(s.pao2)} mmHg` },
        { label: 'SpO₂', value: `${s.spo2.toFixed(1)}%` },
      ];
    case 'acinus':
    case 'macrophage':
      return [
        { label: 'Alveolar PO₂', value: `${Math.round(s.pao2Ideal)} mmHg` },
        { label: 'SpO₂', value: `${s.spo2.toFixed(1)}%` },
        { label: 'Surfactant', value: `${Math.round(s.surfactantValue * 100)}%` },
        { label: 'Atel. sacs', value: `${Math.round(s.atelectasisFraction * 100)}%` },
      ];
    default:
      return [
        { label: 'FEV₁/FVC', value: s.lastRatio !== null ? s.lastRatio.toFixed(2) : 'Run FVC' },
        { label: 'Lung vol', value: `${s.volumeLiters.toFixed(2)} L` },
        { label: 'Minute vent', value: `${s.minuteVentilationLMin.toFixed(1)} L/min` },
      ];
  }
}
