import { useEffect, useRef } from 'react';
import { useAppStore } from '../state/store';
import { runtimeRef } from '../engine/Stage';

export function TelemetryBar() {
  const s = useAppStore((st) => st.simSummary);
  const fps = useAppStore((st) => st.fps);
  const frames = useAppStore((st) => st.frames);
  const quality = useAppStore((st) => st.quality);

  const plethRef = useRef<HTMLCanvasElement | null>(null);
  const capnoRef = useRef<HTMLCanvasElement | null>(null);
  const fvRef = useRef<HTMLCanvasElement | null>(null);
  const pvRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const stage = runtimeRef.stage;
      if (!stage) return;
      const tr = stage.getTraces();

      // Plethysmogram trace
      drawWave(plethRef.current, tr.pleth, '#E24B3E', 0, 1.6);
      // Capnography CO2 trace scaled relative to baseline 40 mmHg (dynamic range 0..60)
      drawWave(capnoRef.current, tr.capno, '#E8B457', 0, 70);

      // Flow-Volume loop (x = volume exhaled/relative, y = flow)
      const cFv = fvRef.current;
      if (cFv) {
        const ctx = cFv.getContext('2d');
        if (ctx) {
          const { w, h } = prepCanvas(cFv, ctx);
          drawGrid(ctx, w, h);
          const isForced = tr.fvForced.length > 6;
          const ptsDraw = isForced ? tr.fvForced : tr.fvLive;
          if (ptsDraw.length > 4) {
            let minV = Infinity, maxV = -Infinity, maxPosF = 0, maxNegF = 0;
            for (const [v, q] of ptsDraw) {
              if (v < minV) minV = v;
              if (v > maxV) maxV = v;
              if (q > maxPosF) maxPosF = q;
              if (-q > maxNegF) maxNegF = -q;
            }
            const spanV = Math.max(isForced ? 1.2 : 0.3, maxV - minV) * 1.06;
            const maxF = Math.max(isForced ? 3.5 : 0.7, maxPosF * 1.12, maxNegF * 1.25);
            const zeroY = isForced ? h * 0.90 : h * 0.52;
            const upSpan = zeroY - 5;
            const downSpan = h - 5 - zeroY;
            ctx.strokeStyle = 'rgba(255,255,255,0.12)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(4, zeroY);
            ctx.lineTo(w - 4, zeroY);
            ctx.stroke();

            ctx.strokeStyle = isForced ? '#E24B3E' : '#E8B457';
            ctx.lineWidth = 1.7;
            ctx.beginPath();
            ptsDraw.forEach(([v, q], i) => {
              const u = spanV > 0 ? (v - minV) / (maxV - minV || 1) : 0;
              const x = 6 + Math.max(0, Math.min(1, u)) * (w - 12);
              const y = q >= 0
                ? zeroY - (q / maxF) * upSpan * 0.9
                : zeroY + (Math.abs(q) / maxF) * downSpan * 0.85;
              const cy = Math.max(3, Math.min(h - 3, y));
              if (i === 0) ctx.moveTo(x, cy);
              else ctx.lineTo(x, cy);
            });
            ctx.stroke();
          }
        }
      }

      // Pressure-Volume loop hysteresis trace
      const cPv = pvRef.current;
      if (cPv) {
        const ctx = cPv.getContext('2d');
        if (ctx) {
          const { w, h } = prepCanvas(cPv, ctx);
          drawGrid(ctx, w, h);
          const pts = tr.pv;
          if (pts.length > 3) {
            let minX = 999, maxX = -999, minY = 999, maxY = -999;
            for (const [x, y] of pts) {
              if (x < minX) minX = x;
              if (x > maxX) maxX = x;
              if (y < minY) minY = y;
              if (y > maxY) maxY = y;
            }
            const spanX = Math.max(2.5, maxX - minX + 1.0);
            const spanY = Math.max(0.3, maxY - minY + 0.15);
            const cx = (minX + maxX) / 2;
            const cy = (minY + maxY) / 2;
            ctx.strokeStyle = '#E8DCC8';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            pts.forEach(([px, py], i) => {
              const sx = w / 2 + ((px - cx) / spanX) * (w - 14);
              const sy = h / 2 - ((py - cy) / spanY) * (h - 12);
              if (i === 0) ctx.moveTo(sx, sy);
              else ctx.lineTo(sx, sy);
            });
            ctx.stroke();
          }
        }
      }
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);

  const ratio = s?.lastRatio ?? null;
  const spo2Class = s && s.spo2 < 90 ? 'vital-val danger' : 'vital-val';

  return (
    <section className="telemetry-bar" aria-label="Live physiological telemetry">
      <div className="trace-grid">
        <div className="trace-cell">
          <div className="trace-label">Plethysmogram</div>
          <canvas ref={plethRef} className="trace-canvas" aria-label="Arterial pulse waveform" />
        </div>
        <div className="trace-cell">
          <div className="trace-label">Capnogram CO₂</div>
          <canvas ref={capnoRef} className="trace-canvas" aria-label="Capnography waveform" />
        </div>
        <div className="trace-cell">
          <div className="trace-label">Flow–Volume</div>
          <canvas ref={fvRef} className="trace-canvas" aria-label="Flow volume loop" />
        </div>
        <div className="trace-cell hide-narrow">
          <div className="trace-label">Pressure–Volume</div>
          <canvas ref={pvRef} className="trace-canvas" aria-label="Pressure volume loop" />
        </div>
      </div>

      <div className="vitals-grid">
        <div className="vital">
          <span className="vital-label">SpO₂</span>
          <span className={spo2Class} data-testid="vital-spo2">{s ? s.spo2.toFixed(1) : '—'}<small>%</small></span>
        </div>
        <div className="vital">
          <span className="vital-label">HR</span>
          <span className="vital-val">{s ? Math.round(s.heartRate) : '—'}<small>bpm</small></span>
        </div>
        <div className="vital">
          <span className="vital-label">RR</span>
          <span className="vital-val">{s ? s.respiratoryRate.toFixed(1) : '—'}<small>/min</small></span>
        </div>
        <div className="vital">
          <span className="vital-label">Vt</span>
          <span className="vital-val">{s ? Math.round(s.tidalVolumeMl) : '—'}<small>mL</small></span>
        </div>
        <div className="vital">
          <span className="vital-label">FEV₁/FVC</span>
          <span className={`vital-val ${ratio !== null && ratio < 0.7 ? 'danger' : 'gold'}`} data-testid="vital-ratio">
            {ratio !== null ? ratio.toFixed(2) : '—'}
          </span>
        </div>
      </div>

      <div className="telemetry-meta-line" aria-label="Render telemetry">
        <span>{quality.toUpperCase()}</span>
        <span>{fps} fps</span>
        <span data-testid="frame-counter">{frames} frames</span>
      </div>
    </section>
  );
}

function prepCanvas(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D): { w: number; h: number } {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth || 120;
  const h = canvas.clientHeight || 56;
  const bw = Math.round(w * dpr);
  const bh = Math.round(h * dpr);
  if (canvas.width !== bw || canvas.height !== bh) {
    canvas.width = bw;
    canvas.height = bh;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { w, h };
}

function drawGrid(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.strokeStyle = 'rgba(235, 220, 200, 0.055)';
  ctx.lineWidth = 1;
  for (let x = 0; x < w; x += 22) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  for (let y = 0; y < h; y += 18) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }
}

function drawWave(canvas: HTMLCanvasElement | null, data: number[], color: string, minV: number, maxV: number): void {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const { w, h } = prepCanvas(canvas, ctx);
  drawGrid(ctx, w, h);
  if (!data.length) return;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  const n = data.length;
  for (let i = 0; i < n; i++) {
    const u = i / (n - 1);
    const val = Math.max(minV, Math.min(maxV, data[i]));
    const y = h - 5 - ((val - minV) / (maxV - minV)) * (h - 10);
    const x = 3 + u * (w - 6);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
}

function drawFvCurve(
  ctx: CanvasRenderingContext2D,
  pts: Array<[number, number]>,
  w: number,
  h: number,
  maxV: number,
  maxF: number,
  color: string,
  _unused: boolean,
  zeroYOverride?: number,
): void {
  if (pts.length < 3) return;
  const zeroY = zeroYOverride ?? h * 0.72;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  pts.forEach(([v, q], i) => {
    // Exhaled volume from left (0) to right (maxV); inspiratory flow plotted negative (down), expiratory up
    const x = 6 + Math.min(1, Math.max(0, v / maxV)) * (w - 12);
    const y = zeroY - (q / maxF) * (h * 0.62);
    const clampedY = Math.max(3, Math.min(h - 3, y));
    if (i === 0) ctx.moveTo(x, clampedY);
    else ctx.lineTo(x, clampedY);
  });
  ctx.stroke();
}
