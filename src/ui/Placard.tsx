import { useEffect, useRef } from 'react';
import { useAppStore, actions } from '../state/store';
import { runtimeRef } from '../engine/Stage';
import { computeLiveMetrics } from './metrics';

export function Placard() {
  const placard = useAppStore((s) => s.placard);
  const simSummary = useAppStore((s) => s.simSummary);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    runtimeRef.stage?.setPlacardElement(rootRef.current);
    return () => runtimeRef.stage?.setPlacardElement(null);
  }, [placard]);

  if (!placard) return null;
  const metrics = computeLiveMetrics(placard.structureId, simSummary);

  return (
    <div className="placard-layer" aria-live="polite">
      <div className="placard-pin" ref={rootRef}>
        <span className="placard-dot" aria-hidden="true" />
        <div className="placard-card" role="dialog" aria-label={`Inspection: ${placard.title}`}>
          <div className="placard-head">
            <div>
              <div className="placard-eyebrow">Specimen inspection</div>
              <h3>{placard.title}</h3>
            </div>
            <button
              type="button"
              className="icon-btn placard-close"
              aria-label="Close inspection placard"
              onClick={() => actions.clearPlacard()}
            >
              ×
            </button>
          </div>
          <div className="placard-subtitle">{placard.subtitle}</div>
          <div className="placard-metrics">
            {metrics.map((m) => (
              <div className="placard-metric" key={m.label}>
                <span className="metric-label">{m.label}</span>
                <span className="metric-value">{m.value}</span>
              </div>
            ))}
          </div>
          <p className="placard-note">{placard.note}</p>
          <div className="placard-hint">Esc to close</div>
        </div>
      </div>
    </div>
  );
}
