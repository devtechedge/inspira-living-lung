# Architecture - INSPIRA: The Living Lung

## Overview

INSPIRA is a live, client-only WebGL 2.0 human respiratory specimen. There is **no backend** and **no pre-rendered video**: all motion comes from a deterministic 120 Hz physiological integrator driving a Three.js scene built from Blender-authored procedural GLBs.

```
┌──────────────────────────┐      parameters / actions       ┌─────────────────────────┐
│  React 19 HUD & Controls │ ──────────────────────────────▶ │  PhysiologySim (120 Hz) │
│  ControlsDock            │ ◀────────────────────────────── │  PhysiologySim.ts       │
│  TelemetryBar (Canvas2D) │      60 Hz throttled summary     └───────────┬─────────────┘
│  Placard / Help / Sheets │                                               │ read-only summary
│  Zustand store (actions) │                                               ▼
└────────────┬─────────────┘                               ┌─────────────────────────┐
             │ Web Audio unlock on first gesture            │  Stage.ts (render loop) │
┌────────────▼─────────────┐                               │  ├─ AnatomyRig.ts      │
│  AudioEngine.ts          │                               │  ├─ materials.ts       │
│  (procedural breath &    │                               │  ├─ Particles.ts       │
│   bronchodilator audio)  │                               │  └─ CameraRig.ts       │
└──────────────────────────┘                               └────────────┬────────────┘
                                                                         │ GLBs + manifest
                                                            ┌────────────▼────────────┐
                                                             │ public/assets/*.glb     │
                                                             │ public/assets/manifest.json │
                                                            └─────────────────────────┘
```

## Directory map

| Path | Responsibility |
| --- | --- |
| `scripts/blender/` | Blender 5.3 Python generators (`thorax.py`, `airways.py`, `acinus.py`, `common.py`, `textures.py`, `build_inspira.py`, `render_refs.py`). Deterministic seed `42017`. |
| `scripts/run_blender.py` | Stdlib-only orchestrator that locates Blender, runs `build_inspira.py` headless, and optimizes GLBs. |
| `scripts/optimize_glb.mjs` | `@gltf-transform` pipeline: WebP texture compression (`sharp`, quality 85, `EXT_texture_webp`), metadata sanitation, node/morph audit. |
| `scripts/validate-manifest.mjs` | Contract validator for node names, morph targets, `COLOR_0` vertex weights, triangle/size budgets. |
| `src/sim/` | Pure TypeScript physiological core: `PhysiologySim.ts`, `oxygen.ts` (Severinghaus, Bohr, Hüfner content), `scenarios.ts`, `types.ts`. No React/Three imports. |
| `src/engine/` | Three.js rendering: `Stage.ts` (scene, lights, post-bloom, loop, QA bridge), `AnatomyRig.ts` (GLB binding, morphs, constriction, flythrough lumen mode), `materials.ts` (`onBeforeCompile` shader extensions + shared uniforms), `Particles.ts` (O₂/CO₂ motes, RBC instancing, macrophage), `CameraRig.ts` (presets, transitions, Catmull-Rom bronchoscope spline), `manifest.ts`. |
| `src/ui/` | React HUD (`App.tsx`, `ControlsDock.tsx`, `TelemetryBar.tsx`, `Placard.tsx`, `metrics.ts`, `styles.css`), Zustand app store (`src/state/`). |
| `src/audio/` | `AudioEngine.ts` - gesture-gated Web Audio synthesis (airflow noise through biquad filters modulated by flow rate, bronchodilator burst hiss, optional mute). |
| `scripts/build-aa3d.mjs` | Offline bundle builder producing `dist-aa3d/` with relative paths (`base: './'`), local fonts, and `aa3d-meta.json`. |
| `scripts/aa3d-gate.mjs` | Local unofficial 21-check pre-flight gate against `dist-aa3d/` (WebGPU disabled). |

## Asset coordinate convention & rigging

- Blender world `(bx, by, bz)` maps to Three.js `(bx, bz, -by)`:
  - `-X` in Three = anatomical right lung (`55%` of volume); `+X` = anatomical left lung (`45%`).
  - Blender anterior `-Y` → Three anterior `+Z`.
  - Blender superior `+Z` → Three up `+Y`.
- Five fissure-separated lobes carry `Inflate` and `Deflate` morph targets (`Deflate` drives lobe collapse in right pneumothorax). Diaphragm has `Inhale_Dome`; heart has `Systole`.
- `airways.glb` includes inner and outer airway surfaces with `COLOR_0` encoding regional smooth-muscle constriction weights; the vertex shader narrows lumen radii with `uSmoothTone` and bronchodilator burst relief.
- **`Endoscope_Lumen`:** a dedicated open-ended swept tube along `flythrough_path` (190 rings × 32 radial segments) replicating Three.js `CatmullRomCurve3` centripetal Hermite tangents and arc-length parameterization. Its inner radius is `0.80×` local airway radius (clamped `≥ 0.023`), with parallel-transport frames so there is no Frenet torsion flip. During flythrough (`AnatomyRig.setFlythroughMode(true)`), this lumen is shown and external proximal airways, C-rings, distal bronchioles, and pulmonary/aortic vessels are hidden so nothing external can pierce the endoscopic field of view.

## Materials & optical modes

Shared uniforms (`createSharedUniforms()`) connect simulation state to custom `onBeforeCompile` hooks:

- `uTheatreMix`, `uTransillum`, `uFluorescence` - crossfade optical modes (Theatre surgical lighting, Transillumination backlit translucency, Fluorescence cyan-emerald airways against deep violet-crimson pleura).
- `uAirwayFocus` - `1` in Macro camera preset; dims pulmonary vessel albedo (`×0.26`) and boosts warm mucosal emissive on outer airways so the 12-generation bronchial tree stands out.
- `uHypoxemia` / `uPAO2Norm` - shift pleural and alveolar perfusion color toward cyanotic violet/blue when SpO₂ drops.
- Pleura Fresnel alpha is injected at `#include <alphamap_fragment>` using view-space normal dot view vector: translucent face-on, pearlescent and more opaque at grazing angles (`renderOrder = 8`, `depthWrite = false`).

## Render loop & determinism

- Physics advances in fixed `1/120 s` steps with an accumulator (capped catch-up steps per frame to avoid spiral of death).
- UI summary store updates at ~20-60 Hz, decoupled from render frame rate.
- Telemetry waveforms are written at 60 Hz on three different storage shapes:
  - Plethysmograph (PPG pleth) and capnogram (`EtCO₂`) use 600-sample ring buffers, a 10 s window, derived from flow, CO₂ wash-in/washout, and cardiac pulse.
  - The Pressure-Volume loop and live tidal Flow-Volume loop use 420-sample ring buffers, a 7 s window. The P-V loop uses viscoelastic stress-relaxation (`stressVolState` at `τ = 0.22 s`) so inhalation and exhalation limbs separate into a closed hysteresis loop.
  - The forced expiratory F-V curve from an FVC maneuver is stored per maneuver, not in a ring buffer; both forced and live loops use data-bounds auto-scaling.
- Cardiac cycle drives the `Systole` heart morph and pleth waveform.

## QA bridge

`window.__INSPRIA__` exposes deterministic hooks for tests (`getState`, `getRendererInfo`, `setParam`, `applyScenario`, `startFVC`, `runInstantFVC`, `advanceSimSeconds`, `setCamera`, `setOpticalMode`, `setGhostRibs`, `setFlyProgress`, `openInspectionPlacard`, `getLiveMetrics`, `togglePneumothorax`, `placeChestDrain`, `administerBronchodilator`, `toggleInhaleHold`, `toggleExhaleHold`, `resetHealthy`, `togglePause`, `debugRaycast`). `getTraces` is a method on the `Stage` instance, not on the window bridge. UI-affecting hooks delegate to the same Zustand `actions` used by real buttons, keeping E2E behavior faithful.

`window.__SCENE_STATE__` tracks `{ frames, elapsedSeconds, firstFrameMs }` for frame-rate and liveness verification.
