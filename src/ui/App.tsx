import { useEffect, useRef } from 'react';
import { useAppStore, actions } from '../state/store';
import { Stage, runtimeRef } from '../engine/Stage';
import type { CameraPresetKey } from '../engine/manifest';
import { ControlsSections, ViewsSection } from './ControlsDock';
import { TelemetryBar } from './TelemetryBar';
import { Placard } from './Placard';

const KEY_PRESETS: Record<string, CameraPresetKey> = {
  '1': 'overview',
  '2': 'macro',
  '3': 'flythrough',
  '4': 'acinus',
  '5': 'subphrenic',
};

export function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ready = useAppStore((s) => s.ready);
  const loadProgress = useAppStore((s) => s.loadProgress);
  const loadError = useAppStore((s) => s.loadError);
  const labCollapsed = useAppStore((s) => s.labCollapsed);
  const helpOpen = useAppStore((s) => s.helpOpen);
  const muted = useAppStore((s) => s.muted);
  const audioStatus = useAppStore((s) => s.audioStatus);
  const mobileTab = useAppStore((s) => s.mobileTab);
  const mobileSheetOpen = useAppStore((s) => s.mobileSheetOpen);
  const cameraPreset = useAppStore((s) => s.cameraPreset);
  const opticalMode = useAppStore((s) => s.opticalMode);
  const s = useAppStore((st) => st.simSummary);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const stage = new Stage(canvas);
    runtimeRef.stage = stage;
    void stage.load();
    return () => {
      stage.dispose();
      runtimeRef.stage = null;
    };
  }, []);

  // Global keyboard map (ignores text inputs for single-letter shortcuts)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      const isInput = tag === 'input' || tag === 'textarea' || tag === 'select';

      if (e.key === 'Escape') {
        if (useAppStore.getState().helpOpen) {
          useAppStore.getState().setHelpOpen(false);
          return;
        }
        if (useAppStore.getState().placard) {
          actions.clearPlacard();
          return;
        }
        if (useAppStore.getState().mobileSheetOpen) {
          useAppStore.getState().closeMobileSheet();
          return;
        }
        if (useAppStore.getState().cameraPreset === 'flythrough') {
          actions.exitFlythrough();
        }
        return;
      }

      if (isInput || e.metaKey || e.ctrlKey || e.altKey) return;

      if (KEY_PRESETS[e.key]) {
        e.preventDefault();
        actions.setCameraPreset(KEY_PRESETS[e.key]);
      } else if (e.key === 'm' || e.key === 'M') {
        actions.setMuted(!useAppStore.getState().muted);
      } else if (e.key === 'p' || e.key === 'P') {
        actions.togglePause();
      } else if (e.key === 'g' || e.key === 'G') {
        actions.setGhostRibs(!useAppStore.getState().ghostRibs);
      } else if (e.key === '?') {
        useAppStore.getState().toggleHelp();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="app-shell">
      <canvas ref={canvasRef} className="stage-canvas" aria-label="Live 3D human respiratory specimen" />

      {/* Top-left brand identity block */}
      <header className="brand-block">
        <div className="brand-title-row">
          <span className="brand-pulse" aria-hidden="true" />
          <h1>INSPIRA</h1>
        </div>
        <div className="brand-subtitle">The Living Lung · Interactive Human Respiration</div>
        <div className="disclaimer-pill" title="Educational physiological simulation only">Educational model — not medical advice</div>
      </header>

      {/* Top-right quick status & help controls */}
      <div className="top-quickbar">
        <div className="optics-pill-group" role="group" aria-label="Quick optical illumination switch">
          {(['theatre', 'transillumination', 'fluorescence'] as const).map((m) => (
            <button
              key={m}
              type="button"
              className={`pill-btn ${opticalMode === m ? 'active' : ''}`}
              data-quick-optic={m}
              onClick={() => actions.setOpticalMode(m)}
            >
              {m === 'theatre' ? 'Theatre' : m === 'transillumination' ? 'Transillumination' : 'Fluorescence'}
            </button>
          ))}
        </div>
        <button
          type="button"
          className={`icon-pill-btn ${muted ? '' : 'sound-active'}`}
          data-testid="btn-mute"
          aria-label={muted ? 'Unmute physiological audio' : 'Mute physiological audio'}
          aria-pressed={muted}
          onClick={() => actions.setMuted(!muted)}
        >
          {muted ? 'Muted' : audioStatus === 'locked' ? 'Sound · click to enable' : 'Sound On'}
        </button>
        <button
          type="button"
          className="icon-pill-btn"
          data-testid="btn-help"
          aria-label="Open controls and model guide"
          onClick={() => useAppStore.getState().toggleHelp()}
        >
          ?
        </button>
      </div>

      {/* Left quick camera rail */}
      <nav className="camera-rail" aria-label="Camera vantages">
        {(
          [
            ['overview', 'Overview', '1'],
            ['macro', 'Bronchial', '2'],
            ['flythrough', 'Flythrough', '3'],
            ['acinus', 'Acinus', '4'],
            ['subphrenic', 'Subphrenic', '5'],
          ] as Array<[CameraPresetKey, string, string]>
        ).map(([key, label, k]) => (
          <button
            key={key}
            type="button"
            className={`rail-chip ${cameraPreset === key ? 'active' : ''}`}
            data-rail-camera={key}
            aria-pressed={cameraPreset === key}
            onClick={() => actions.setCameraPreset(key)}
          >
            <span>{label}</span>
            <kbd>{k}</kbd>
          </button>
        ))}
      </nav>

      {/* Desktop Physiology Lab dock */}
      <aside className={`lab-dock ${labCollapsed ? 'collapsed' : ''}`} aria-label="Physiology Lab controls">
        <div className="dock-header">
          <div>
            <div className="dock-eyebrow">Physiology Lab</div>
            <h2>Respiratory Control</h2>
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label={labCollapsed ? 'Expand Physiology Lab' : 'Collapse Physiology Lab'}
            aria-expanded={!labCollapsed}
            onClick={() => useAppStore.getState().setLabCollapsed(!labCollapsed)}
          >
            {labCollapsed ? '‹' : '›'}
          </button>
        </div>
        {!labCollapsed && (
          <div className="dock-scroll">
            <ControlsSections mode="desktop" />
            <div className="dock-section desktop-only-views">
              <ViewsSection />
            </div>
          </div>
        )}
      </aside>

      {/* Bottom telemetry strip */}
      <TelemetryBar />

      {/* Mobile condensed vitals & tab bar (<=700px) */}
      <div className="mobile-vitals" aria-label="Mobile vital signs">
        <span className={s && s.spo2 < 90 ? 'danger' : ''}>SpO₂ <strong>{s ? s.spo2.toFixed(0) : '—'}%</strong></span>
        <span>HR <strong>{s ? Math.round(s.heartRate) : '—'}</strong></span>
        <span>FEV₁/FVC <strong>{s?.lastRatio != null ? s.lastRatio.toFixed(2) : '—'}</strong></span>
      </div>

      {mobileSheetOpen && (
        <div className="mobile-sheet" role="dialog" aria-label={`Mobile ${mobileTab} controls`}>
          <div className="mobile-sheet-head">
            <strong>{mobileTab === 'ventilate' ? 'Ventilate' : mobileTab === 'condition' ? 'Condition & Spirometry' : 'Views & Inspection'}</strong>
            <button type="button" className="icon-btn" aria-label="Close control sheet" onClick={() => useAppStore.getState().closeMobileSheet()}>
              ×
            </button>
          </div>
          <div className="mobile-sheet-body">
            <ControlsSections mode={mobileTab} />
          </div>
        </div>
      )}

      <nav className="mobile-tabbar" role="tablist" aria-label="Mobile control tabs">
        {(['ventilate', 'condition', 'views'] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={mobileSheetOpen && mobileTab === t}
            className={`mobile-tab-btn ${mobileSheetOpen && mobileTab === t ? 'active' : ''}`}
            data-mobile-tab={t}
            onClick={() => useAppStore.getState().setMobileTab(t)}
          >
            {t === 'ventilate' ? 'Ventilate' : t === 'condition' ? 'Condition' : 'Views'}
          </button>
        ))}
      </nav>

      {/* 3D-anchored inspection placard */}
      <Placard />

      {/* Help / guide modal */}
      {helpOpen && <HelpModal />}

      {/* Loading & error overlay */}
      {(!ready || loadError) && (
        <div className="loading-overlay" data-testid="loading-overlay">
          <div className="loading-card">
            <div className="loading-eyebrow">Cardiorespiratory Simulation</div>
            <h2>INSPIRA</h2>
            {loadError ? (
              <>
                <p className="loading-error" role="alert">Unable to initialise specimen: {loadError}</p>
                <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
                  Retry Loading
                </button>
              </>
            ) : (
              <>
                <p>Preparing procedural anatomy, shaders, and 120 Hz physiological engine…</p>
                <div className="loading-bar-track" aria-label="Loading progress" role="progressbar" aria-valuenow={Math.round(loadProgress * 100)} aria-valuemin={0} aria-valuemax={100}>
                  <div className="loading-bar-fill" style={{ width: `${Math.round(loadProgress * 100)}%` }} />
                </div>
                <div className="loading-pct">{Math.round(loadProgress * 100)}%</div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function HelpModal() {
  return (
    <div className="modal-backdrop" onClick={() => useAppStore.getState().setHelpOpen(false)}>
      <div className="help-modal" role="dialog" aria-modal="true" aria-label="Controls and physiological guide" onClick={(e) => e.stopPropagation()}>
        <div className="help-head">
          <div>
            <div className="dock-eyebrow">Reference Guide</div>
            <h2>Exploring INSPIRA</h2>
          </div>
          <button type="button" className="icon-btn" aria-label="Close help" onClick={() => useAppStore.getState().setHelpOpen(false)}>
            ×
          </button>
        </div>
        <div className="help-body">
          <p>
            INSPIRA stages a living cardiorespiratory specimen authored procedurally in 3D software and rendered live in your browser.
            Every breath deforms ribs, diaphragm, pleural lobes, and alveolar sacs directly from a fixed 120 Hz physiological simulation.
          </p>
          <h3>Keyboard & Pointer Controls</h3>
          <ul className="help-list">
            <li><kbd>1</kbd>–<kbd>5</kbd> Camera vantages: Overview, Bronchial Macro, Endobronchial Flythrough, Alveolar Acinus, Subphrenic.</li>
            <li><kbd>Drag</kbd> / <kbd>Wheel</kbd> Orbit and zoom; right-drag or Shift-drag to pan.</li>
            <li><kbd>Click anatomy</kbd> Inspect live regional physiology; <kbd>Esc</kbd> closes placards, sheets, or exits flythrough.</li>
            <li><kbd>P</kbd> Pause/resume simulation · <kbd>M</kbd> Mute/unmute Web Audio · <kbd>G</kbd> Toggle ghost ribs · <kbd>?</kbd> Help.</li>
          </ul>
          <h3>What to Try</h3>
          <ul className="help-list">
            <li>Run a baseline <strong>FVC maneuver</strong>, then trigger <strong>Pulmonary Fibrosis</strong> or <strong>Acute Bronchospasm</strong> and compare FEV₁/FVC and the Flow–Volume loop.</li>
            <li>During bronchospasm, press <strong>Administer Bronchodilator</strong> and watch mucosal constriction relax and obstruction resolve.</li>
            <li>Induce a right <strong>Pneumothorax</strong>, then <strong>Place Chest Drain</strong> to evacuate pleural air and re-expand the right lobes.</li>
            <li>Switch to <strong>Transillumination</strong> to silhouette vessels, or <strong>Fluorescence</strong> for spectral autofluorescence; press <kbd>4</kbd> for capillary gas exchange in the acinus.</li>
          </ul>
          <p className="help-disclaimer">
            Educational physiological model only — simplified lumped parameters and synthetic haemodynamics; not for diagnosis, treatment, or clinical decisions.
            Typography: Space Grotesk and JetBrains Mono (SIL Open Font License 1.1).
          </p>
        </div>
      </div>
    </div>
  );
}
