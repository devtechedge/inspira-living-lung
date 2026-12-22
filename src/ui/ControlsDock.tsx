import { useAppStore, actions } from '../state/store';
import { SCENARIOS } from '../sim/scenarios';
import type { ScenarioKey } from '../sim/types';
import type { CameraPresetKey, OpticalMode } from '../engine/manifest';

interface SliderSpec {
  key: 'respiratoryDrive' | 'smoothMuscleTone' | 'compliance' | 'surfactant' | 'hemoglobin' | 'altitude' | 'fiO2';
  label: string;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
  hint?: string;
}

const SLIDERS: SliderSpec[] = [
  { key: 'respiratoryDrive', label: 'Breathing Drive', min: 0.4, max: 2.2, step: 0.01, format: (v) => `${v.toFixed(2)}×` },
  { key: 'smoothMuscleTone', label: 'Smooth Muscle Tone', min: 0, max: 1, step: 0.01, format: (v) => `${Math.round(v * 100)}%`, hint: 'Bronchial constriction (Poiseuille 1/r⁴)' },
  { key: 'compliance', label: 'Lung Compliance', min: 0.02, max: 0.25, step: 0.001, format: (v) => `${v.toFixed(3)} L/cmH₂O` },
  { key: 'surfactant', label: 'Surfactant Activity', min: 0, max: 1, step: 0.01, format: (v) => `${Math.round(v * 100)}%` },
  { key: 'hemoglobin', label: 'Hemoglobin', min: 6, max: 16, step: 0.1, format: (v) => `${v.toFixed(1)} g/dL` },
  { key: 'altitude', label: 'Altitude', min: 0, max: 8000, step: 50, format: (v) => `${Math.round(v)} m` },
  { key: 'fiO2', label: 'Inspired O₂ (FiO₂)', min: 0.21, max: 1.0, step: 0.01, format: (v) => `${Math.round(v * 100)}%` },
];

export function ControlsSections({ mode }: { mode: 'desktop' | 'ventilate' | 'condition' | 'views' }) {
  const showV = mode === 'desktop' || mode === 'ventilate';
  const showC = mode === 'desktop' || mode === 'condition';
  const showViews = mode === 'views';

  return (
    <>
      {showV && <VentilationSection />}
      {showC && <ConditionSection />}
      {showV && <SpirometrySection />}
      {showViews && <ViewsSection />}
    </>
  );
}

function SectionHeader({ title, sub }: { title: string; sub?: string }) {
  return (
    <div className="section-head">
      <h3>{title}</h3>
      {sub && <span>{sub}</span>}
    </div>
  );
}

function VentilationSection() {
  const uiParams = useAppStore((s) => s.uiParams);
  const summary = useAppStore((s) => s.simSummary);

  return (
    <div className="dock-section">
      <SectionHeader title="Ventilation & Mechanics" sub="Live ODE parameters" />
      <div className="sliders-wrap">
        {SLIDERS.map((sp) => {
          const val = uiParams[sp.key];
          return (
            <label className="slider-row" key={sp.key}>
              <span className="slider-top">
                <span className="slider-name">{sp.label}</span>
                <span className="slider-value">{sp.format(val)}</span>
              </span>
              <input
                type="range"
                aria-label={sp.label}
                data-param={sp.key}
                min={sp.min}
                max={sp.max}
                step={sp.step}
                value={Number(val.toFixed(4))}
                onChange={(e) => actions.setParam(sp.key, Number(e.target.value))}
              />
              {sp.hint && <span className="slider-hint">{sp.hint}</span>}
            </label>
          );
        })}
      </div>

      <div className="btn-grid-2">
        <button
          type="button"
          className={`btn ${summary?.inhaleHold ? 'btn-warn active' : ''}`}
          data-testid="btn-inhale-hold"
          aria-pressed={!!summary?.inhaleHold}
          onClick={() => actions.toggleInhaleHold()}
        >
          {summary?.inhaleHold ? 'Release Inhale' : 'Inhale Hold'}
        </button>
        <button
          type="button"
          className={`btn ${summary?.exhaleHold ? 'btn-warn active' : ''}`}
          data-testid="btn-exhale-hold"
          aria-pressed={!!summary?.exhaleHold}
          onClick={() => actions.toggleExhaleHold()}
        >
          {summary?.exhaleHold ? 'Release Exhale' : 'Exhale Hold'}
        </button>
      </div>
    </div>
  );
}

function ConditionSection() {
  const summary = useAppStore((s) => s.simSummary);
  const activeScenario = useAppStore((s) => s.activeScenario);

  const cd = summary?.bronchodilatorCooldown ?? 0;
  const burst = summary?.bronchodilatorBurstActive ?? 0;
  const ptxOn = summary?.pneumothoraxTargetOn ?? false;
  const leak = summary?.pleuralLeak ?? 0;
  const drainActive = summary?.chestDrainActive ?? false;
  const drainProg = summary?.chestDrainProgress ?? 0;

  return (
    <div className="dock-section">
      <SectionHeader title="Condition & Rescue" sub="Continuous pathophysiology" />
      <div className="scenario-grid">
        {SCENARIOS.map((sc) => (
          <button
            key={sc.key}
            type="button"
            className={`chip-scenario ${activeScenario === sc.key ? 'active' : ''}`}
            data-scenario={sc.key}
            title={sc.blurb}
            onClick={() => actions.applyScenario(sc.key as ScenarioKey)}
          >
            {sc.shortLabel}
          </button>
        ))}
      </div>

      <div className="rescue-stack">
        <div>
          <button
            type="button"
            className="btn btn-primary full-width"
            data-testid="btn-bronchodilator"
            disabled={cd > 0.05}
            onClick={() => actions.administerBronchodilator()}
          >
            {cd > 0.05 ? `Bronchodilator Cooldown ${Math.ceil(cd)}s` : 'Administer Bronchodilator'}
          </button>
          {cd > 0.05 && (
            <div className="progress-track" aria-hidden="true">
              <div className="progress-fill gold" style={{ width: `${Math.max(0, (1 - cd / 12) * 100)}%` }} />
            </div>
          )}
          {burst > 0.05 && (
            <div className="live-badge" data-testid="aerosol-active">Inhaled β₂-agonist aerosol descending airways</div>
          )}
        </div>

        <div className="btn-grid-2">
          <button
            type="button"
            className={`btn ${ptxOn ? 'btn-danger active' : ''}`}
            data-testid="btn-pneumothorax"
            aria-pressed={ptxOn}
            onClick={() => actions.togglePneumothorax()}
          >
            {ptxOn ? 'Seal Pleura' : 'Pneumothorax'}
          </button>
          <button
            type="button"
            className={`btn ${drainActive ? 'btn-teal active' : ''}`}
            data-testid="btn-chest-drain"
            onClick={() => actions.placeChestDrain()}
          >
            {drainActive ? 'Draining…' : 'Chest Drain'}
          </button>
        </div>

        {(leak > 0.01 || drainActive) && (
          <div className="status-strip" data-testid="pleural-status">
            <div className="status-row">
              <span>Pleural air pressure leak</span>
              <strong>{Math.round(leak * 100)}%</strong>
            </div>
            <div className="progress-track">
              <div className={`progress-fill ${drainActive ? 'teal' : 'danger'}`} style={{ width: `${leak * 100}%` }} />
            </div>
            {drainActive && <div className="micro-note">Negative-pressure evacuation {Math.round(drainProg * 100)}%</div>}
          </div>
        )}

        <div className="btn-grid-3">
          <button
            type="button"
            className={`btn btn-small ${summary?.paused ? 'btn-warn active' : ''}`}
            data-testid="btn-pause"
            onClick={() => actions.togglePause()}
          >
            {summary?.paused ? 'Resume' : 'Pause'}
          </button>
          <button type="button" className="btn btn-small" data-testid="btn-reset" onClick={() => actions.resetHealthy()}>
            Reset Healthy
          </button>
        </div>
      </div>
    </div>
  );
}

function SpirometrySection() {
  const s = useAppStore((st) => st.simSummary);
  const phase = s?.fvcPhase ?? 'idle';
  const running = phase === 'inhale_to_tlc' || phase === 'forced_exhale';
  const ratio = s?.lastRatio ?? null;
  const interpretation: string = ratio === null
    ? 'Run maneuver for spirometric indices'
    : ratio < 0.7
      ? 'Obstructive pattern (model output)'
      : ratio > 0.94 && (s?.lastFvc ?? 0) < (s?.referenceFvc ?? 4.8) * 0.85
        ? 'Restricted pattern (model output)'
        : 'Within reference range (model output)';

  return (
    <div className="dock-section">
      <SectionHeader title="Spirometry & Maneuvers" sub="FEV₁ · FVC · Flow–Volume" />
      <button
        type="button"
        className="btn btn-vermilion full-width"
        data-testid="btn-fvc"
        disabled={running}
        onClick={() => actions.startFVC()}
      >
        {phase === 'inhale_to_tlc' ? 'Inhaling to TLC…' : phase === 'forced_exhale' ? `Forced Expiration ${Math.min(6, s?.fvcElapsed ?? 0).toFixed(1)}s / 6.0s` : 'Run Forced Vital Capacity (FVC)'}
      </button>

      {running && (
        <div className="progress-track" data-testid="fvc-progress">
          <div
            className="progress-fill vermilion"
            style={{ width: `${phase === 'forced_exhale' ? ((s?.fvcElapsed ?? 0) / 6) * 100 : 12}%` }}
          />
        </div>
      )}

      <div className="fvc-results" data-testid="fvc-results">
        <div className="fvc-cell">
          <span>FEV₁</span>
          <strong data-testid="res-fev1">{s?.lastFev1 !== null && s?.lastFev1 !== undefined ? `${s.lastFev1.toFixed(2)} L` : '—'}</strong>
        </div>
        <div className="fvc-cell">
          <span>FVC</span>
          <strong data-testid="res-fvc">{s?.lastFvc !== null && s?.lastFvc !== undefined ? `${s.lastFvc.toFixed(2)} L` : '—'}</strong>
        </div>
        <div className="fvc-cell highlight">
          <span>FEV₁/FVC</span>
          <strong data-testid="res-ratio">{ratio !== null ? ratio.toFixed(2) : '—'}</strong>
        </div>
        <div className="fvc-cell">
          <span>PEF</span>
          <strong>{s?.lastPef !== null && s?.lastPef !== undefined ? `${s.lastPef.toFixed(1)} L/s` : '—'}</strong>
        </div>
      </div>
      <div className="micro-note" data-testid="fvc-interpretation">{interpretation}</div>
      <div className="micro-note muted">
        Model baseline ref: FEV₁ {s ? s.referenceFev1.toFixed(2) : '—'} L · ratio {s ? s.referenceRatio.toFixed(2) : '—'}
      </div>
    </div>
  );
}

export function ViewsSection() {
  const opticalMode = useAppStore((s) => s.opticalMode);
  const cameraPreset = useAppStore((s) => s.cameraPreset);
  const ghostRibs = useAppStore((s) => s.ghostRibs);
  const flyProgress = useAppStore((s) => s.flythroughProgress);
  const flySpeed = useAppStore((s) => s.flythroughSpeed);

  const presets: Array<{ key: CameraPresetKey; label: string; k: string }> = [
    { key: 'overview', label: 'Theatre Overview', k: '1' },
    { key: 'macro', label: 'Bronchial Macro', k: '2' },
    { key: 'flythrough', label: 'Endobronchial Flythrough', k: '3' },
    { key: 'acinus', label: 'Alveolar Acinus', k: '4' },
    { key: 'subphrenic', label: 'Subphrenic View', k: '5' },
  ];

  const optics: Array<{ key: OpticalMode; label: string }> = [
    { key: 'theatre', label: 'Theatre' },
    { key: 'transillumination', label: 'Transillumination' },
    { key: 'fluorescence', label: 'Fluorescence' },
  ];

  return (
    <div className="dock-section">
      <SectionHeader title="Views & Illumination" sub="Optical modes · vantages" />
      <div className="optics-label">Illumination mode</div>
      <div className="segmented-row" role="group" aria-label="Optical illumination mode">
        {optics.map((o) => (
          <button
            key={o.key}
            type="button"
            className={`seg-btn ${opticalMode === o.key ? 'active' : ''}`}
            data-optic={o.key}
            aria-pressed={opticalMode === o.key}
            onClick={() => actions.setOpticalMode(o.key)}
          >
            {o.label}
          </button>
        ))}
      </div>

      <div className="optics-label">Camera vantages</div>
      <div className="preset-list">
        {presets.map((p) => (
          <button
            key={p.key}
            type="button"
            className={`preset-btn ${cameraPreset === p.key ? 'active' : ''}`}
            data-camera={p.key}
            aria-pressed={cameraPreset === p.key}
            onClick={() => actions.setCameraPreset(p.key)}
          >
            <span>{p.label}</span>
            <kbd>{p.k}</kbd>
          </button>
        ))}
      </div>

      {cameraPreset === 'flythrough' && (
        <div className="flythrough-panel" data-testid="flythrough-panel">
          <div className="status-row">
            <span>Bronchoscope position</span>
            <strong>{Math.round(flyProgress * 100)}%</strong>
          </div>
          <input
            type="range"
            aria-label="Flythrough scrub position"
            min={0.005}
            max={0.995}
            step={0.002}
            value={Number(flyProgress.toFixed(4))}
            onChange={(e) => actions.setFlythroughProgress(Number(e.target.value))}
          />
          <div className="status-row">
            <span>Advance speed</span>
            <strong>{flySpeed.toFixed(2)}</strong>
          </div>
          <input
            type="range"
            aria-label="Flythrough advance speed"
            min={0}
            max={0.25}
            step={0.005}
            value={Number(flySpeed.toFixed(3))}
            onChange={(e) => actions.setFlythroughSpeed(Number(e.target.value))}
          />
          <button type="button" className="btn full-width" data-testid="btn-exit-flythrough" onClick={() => actions.exitFlythrough()}>
            Exit Flythrough
          </button>
        </div>
      )}

      <button
        type="button"
        className={`btn full-width ${ghostRibs ? 'active btn-ghost-active' : ''}`}
        data-testid="btn-ghost-ribs"
        aria-pressed={ghostRibs}
        onClick={() => actions.setGhostRibs(!ghostRibs)}
      >
        Ghost Rib Cage: {ghostRibs ? 'On' : 'Off'}
      </button>

      <div className="optics-label">Inspect anatomy</div>
      <div className="inspect-grid">
        <button type="button" className="btn btn-small" data-inspect="airway" onClick={() => openQuickInspect('airway')}>Trachea</button>
        <button type="button" className="btn btn-small" data-inspect="lung_right" onClick={() => openQuickInspect('lung_right')}>R. Lung</button>
        <button type="button" className="btn btn-small" data-inspect="heart" onClick={() => openQuickInspect('heart')}>Heart</button>
        <button type="button" className="btn btn-small" data-inspect="acinus" onClick={() => openQuickInspect('acinus')}>Acinus</button>
      </div>
      <div className="micro-note muted">Or click directly on the 3D anatomy to inspect structure state.</div>
    </div>
  );
}

function openQuickInspect(id: string): void {
  const api = (window as unknown as { __INSPRIA__?: { openInspectionPlacard: (id: string) => string } }).__INSPRIA__;
  api?.openInspectionPlacard(id);
}

export { SpirometrySection, VentilationSection, ConditionSection };
