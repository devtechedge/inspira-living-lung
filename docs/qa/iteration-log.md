# INSPIRA - Visual Inspection & Refinement Log

This document records the mandatory real-WebGL visual self-inspection and refinement cycles performed during development. Every screenshot referenced here was rendered **live by Three.js (WebGL 2.0)** in headless Chrome on hardware GPU (`ANGLE (Qualcomm, Qualcomm(R) Adreno(TM) X1-45 GPU (0x37314430) Direct3D11 vs_5_0 ps_5_0, D3D11)`), not pre-rendered offline video or Cycles stills.

Cycles reference stills (`blender/renders/*.png`) were produced separately and are used **only** as offline modeling references, never at runtime.

## Capture harness

`bun scripts/capture-visual-qa.mjs <outDir>` serves the production bundle (`dist`), drives the live scene via the `window.__INSPRIA__` QA bridge and real UI state store, and captures 16 screenshots (14 at 1920×1080 and 2 mobile captures at 780×1688 from a 390×844 viewport at 2×) while collecting `console.error` and `pageerror` events into `capture-errors.json`.

Scenarios covered in every pass:
1. `01-overview-theatre.png` - overview preset, theatre optics, healthy tidal breathing
2. `02-macro-bronchial.png` - macro preset, 12-generation bronchial tree focus
3. `03-flythrough-mid.png` - bronchoscope flythrough at `u = 0.17` (tracheal lumen)
4. `03b-flythrough-branches.png` - bronchoscope flythrough at `u = 0.46` (bronchial branches)
5. `04-acinus-macro.png` - satellite alveolar acinus (20 sacs + capillary loops + O₂/CO₂ motes)
6. `05-subphrenic-diaphragm.png` - subphrenic camera looking up at diaphragm domes
7. `06-optic-transillumination.png` - transillumination optical mode
8. `07-optic-fluorescence.png` - fluorescence optical mode
9. `08-ribs-solid-bone.png` - non-ghosted solid rib cage
10. `09-bronchospasm-constriction.png` - acute bronchospasm (smooth-muscle tone 0.84)
11. `10-pneumothorax-placard.png` - right pneumothorax with inspection placard
12. `11-emphysema-hyperinflation.png` - emphysema hyperinflation
13. `12-fvc-results-ui.png` - forced vital capacity results + live telemetry canvases
14. `13-placard-heart.png` - heart placard and metric readout
15. `14-mobile-overview.png` - 390×844 mobile overview
16. `15-mobile-sheet.png` - 390×844 mobile bottom control sheet

---

## Pass 1 - Baseline geometry, materials, and compositing audit

**Artifacts:** initial `qa/pass-1/` capture set (archived locally; not committed). Capture harness reported `0` console/page errors.

### Critique findings
1. **Ribcage geometry & parenting corruption.** Ribs crisscrossed above the lung apices, costal cartilages converged across the midline into spikes, and ghosted bone appeared as a doubled, offset shell. Root causes:
   - `rib_centerline` used `by = 0.02 - (RY + 0.02) * cos(phi)` (sign flipped, sweeping anterior ribs posteriorly) and false ribs 7-10 swept all the way to the sternum instead of forming a costal arch.
   - Blender parenting assigned `obj.parent = pivot` with `matrix_parent_inverse = pivot.matrix_world.inverted()` before `view_layer.update()`, so `pivot.matrix_world` was still identity and ribs were shifted up by the pivot Z offset (+3.15 units).
   - Ghost rib material used `DoubleSide`, doubling apparent opacity of front + back tube walls.
2. **Lung pleural surface grain.** High-contrast ORM roughness micro-glints plus strong normal maps (`normalScale` default) produced sparkly noise instead of wet visceral pleura.
3. **Opaque, undifferentiated anatomy.** Pleura opacity hid the internal bronchial tree, and pulmonary arterial vessels competed visually with airways in Macro view.
4. **Flythrough occlusions.** Camera at `u = 0.17` hit the outer-mucosa septum between the tracheal mesh and carina (`debugRaycast` hit `Airways_Proximal_1` / `Mat_Mucosa_Outer` at `y = 3.951`), and at `u = 0.55` sat outside the lumen among vessels.
5. **Acinus particle halo & cradle collision.** O₂/CO₂ motes random-walked outward into an external dust cloud around the satellite acinus; the satellite cradle intersected the main titanium collar ring.
6. **Brand block missing in GPU-composited frames 02-13.** `.brand-block` had a transparent background and disappeared in headless GPU layer compositing even though DOM `opacity` remained `1`.

### Refinements applied
- Rewrote rib centerline (`by = 0.02 + (RY + 0.02) * cos(phi)`), true ribs `k < 6` attaching to sternum levels `[3.96 … 2.78]`, false ribs `k = 6..9` terminating at anterolateral costal arch points, floating ribs `10-11` shortened (`s_max` 0.64 / 0.54). Fixed pivot matrix explicitly (`pivot.matrix_world = Matrix.Translation(...)`, `view_layer.update()`, cached `mw_piv`) and switched ghost materials to `FrontSide` (`opacity` 0.13 bone / 0.11 cartilage). Slimmed sternum and repositioned clavicles.
- Replaced pleural alpha with a **Fresnel-weighted `onBeforeCompile` injection** (`baseAlpha = 0.26*uTheatreMix + 0.20*uTransillum + 0.24*uFluorescence`, blended toward 0.88 at grazing angle `pow(1 - N·V, 2.35)`), removed `roughnessMap`, set `normalScale = 0.14`, `depthWrite = false`, `renderOrder = 8`.
- Added `uAirwayFocus` shader uniform (driven toward `1` in Macro view) to dim vessel albedo (`×0.26`) and boost warm ivory-cream airway emissive.
- Introduced a dedicated swept **`Endoscope_Lumen`** mesh (190 rings × 32 radial segments) along the exact centripetal Catmull-Rom `flythrough_path` (replicating Three.js non-uniform Hermite tangents in Python), with parallel-transport frames, monotone inner radius interpolation, inward normals/winding, tracheal ring impressions, and mucosal folds. Added `AnatomyRig.setFlythroughMode(on)` to hide external proximal airways, C-rings, distal bronchioles, and vessels while flying inside.
- Moved satellite acinus cradle and `AC_CENTRE` forward to Blender `(0, -3.85, 1.22)` (Three `(0, 1.22, 3.85)`) with a support stalk, and replaced mote random walk with **home-anchored spring-damped bounded offsets** (`±0.0045` jitter, flow-driven oscillation).
- Gave `.brand-block` an opaque glass card background (`rgba(11,13,16,0.78)`, `backdrop-filter: blur(14px)`, `z-index: 18`).

---

## Pass 2 - Structural verification of Pass 1 fixes

**Artifacts:** `qa/pass-2/` capture set. Capture harness reported `0` console/page errors.

### Verified fixed
- Rib barrel now cleanly encloses the lungs in `01_overview_theatre` and `08_ribs_solid_bone`; no crisscrossing midline spikes or floating clavicles; brand block visible in every frame.
- Pleural lobes are smooth, satin-silky, and translucent with pearlescent grazing rims; branching tree visible inside.
- External dust halo around the acinus eliminated (`04_acinus_macro` shows motes confined inside alveolar spaces).

### Remaining critique findings
1. **Flythrough vessel intrusion at `u = 0.46`:** although the endoscope lumen enclosed the camera, pulmonary artery/vein and aortic exterior tubes still crossed through the lumen lumen interior.
2. **Flythrough headlamp / mucosa over-brightness:** hot pink specular blow-out near the tunnel walls.
3. **Post-FVC telemetry flatline:** screenshot 12 showed a flat capnogram and collapsed live flow-volume loop even after maneuver completion. Root cause: `fvcPhase` stayed `'done'` permanently, failing `fvcPhase === 'idle'` guards for capnogram wash-in and live P-V / F-V ring buffers.
4. **Diaphragm / lung-base fit & placard overlap:** subphrenic diaphragm contour had a loose peripheral gap under the concave lobe bases; inspection placard occasionally overlapped the right-dock or quickbar pills.
5. **P-V loop too narrow to read:** viscoelastic hysteresis at 7 s ring-buffer period closed nearly on top of inspiration.

---

## Pass 3 - Endoscopy containment, physiology recovery, and UI placement

### Refinements applied
- Extended `flyHiddenNodes` / `flyHideExact` in `AnatomyRig.setFlythroughMode` to also hide `Pulmonary_Arteries`, `Pulmonary_Veins`, and `Aortic_Arch` during flythrough; softened headlamp target intensity (`0.075` with `0.0015` floor outside) and inner mucosa emissive (`0.14`).
- Added FVC `'done'` recovery branch in `PhysiologySim.ts`: 0.8 s at `pMus = 12 cmH₂O`, then transitions back to `'idle'` with `phase = 0` and spontaneous breathing. Added a Vitest regression test asserting capnogram peak `> 20 mmHg` and `liveFlowVolume.length > 200` after recovery.
- Widened P-V display loop hysteresis with viscoelastic stress-relaxation (`stressVolState` at `τ = 0.22 s`, `visco = 6.5*(vTot - stressVolState) + 0.22*tanh(5*qTot)`).
- Fitted diaphragm dome profile snugly under lung bases (`rx = 1.32, ry = 1.04`, `z = 1.775 + 0.135*r² + …` with matching `Inhale_Dome` morph drop), strengthened `Deflate` morph (`0.48` radial scale toward hilum + lateral/medial shift).
- Clamped projected placard pin positions away from the top bar, right dock, and telemetry bar, with automatic `flip-left` card-side switching on the left half of the viewport.
- Updated screenshot 12 capture to allow a **7.2 s real-time settle** after `runInstantFVC()` so real-time (non-sim-time) rendering and 60 Hz ring-buffer sampling repopulate.

### Verification results (`Pass 3` + final curated set in `docs/screenshots/`)
- Inspected `03-flythrough-mid.png` (clean pink mucosal ring tunnel), `03b-flythrough-branches.png` (open lumen, **zero external vessel/tube intrusions**), `12-fvc-results-ui.png` (FEV₁ **3.85 L**, FVC **4.82 L**, FEV₁/FVC **0.80**, PEF **5.6 L/s**, rounded recovered capnogram waves and P-V loop), `06-optic-transillumination.png`, and mobile views.
- Final capture run into `docs/screenshots/`: **16/16 frames, 0 console errors, 0 page errors** (`qa/capture-errors-final.json`).

---

## Automated quality gates run on the final build

| Gate | Result | Measured detail |
| --- | --- | --- |
| TypeScript strict typecheck (`tsc --noEmit`) | **Pass** | 0 errors (`strict: true`) |
| Vitest unit tests | **20 / 20 pass** | Two-compartment mechanics, Poiseuille resistance, Severinghaus/Bohr O₂, FVC obstructive/restrictive patterns, bronchodilator rescue, pneumothorax & chest drain, altitude hypoxemia, post-FVC recovery |
| Playwright E2E (`dist` preview) | **9 / 9 pass** | 8 runtime tests plus the social metadata test; real Chrome WebGL2 on hardware Adreno X1-45; 25.0 s total on the final build |
| Local AA-3D pre-flight gate (`dist-aa3d`) | **21 / 21 pass** (unofficial) | See numbers below |
| Asset contract validator | **All pass** | 5 GLBs, 10.75 MiB total (11,275,892 bytes), 305,519 triangles |

### Local AA-3D pre-flight gate measurements (`WebGPU` disabled)
- Bundle: `dist-aa3d/` - **12.94 MiB**, **55 regular files**, 0 symlinks, `index.html` at root, relative asset URLs.
- Loading overlay / canvas visible at **495 ms** after navigation.
- First rendered frame: **2.99 s** internal (`4,238 ms` wall after navigation) - well under 30 s.
- Frames rendered between 3 s and 13 s: **617 frames** (`frames3 = 185`, `frames13 = 802`, delta elapsed `10.28 s`) → **~60 FPS** on Adreno X1-45 via ANGLE D3D11.
- Max `requestAnimationFrame` pause in 3-13 s window: **19 ms** (limit 5,000 ms).
- Non-blank canvas checks: 3 s mean luminance `24.44`, std `41.71`, lit fraction `0.153`; 13 s mean `24.57`, std `41.95`, lit fraction `0.154`.
- Silent by default: **0 `AudioContext` instances** created pre-gesture; after click → 1 context with `state === 'running'`.
- Zero console errors, zero uncaught page errors, zero failed HTTP requests, **zero external network requests** (fully self-contained offline), zero WebGL shader compile/validation errors, zero authoring-tool names in shipped code or visible text.

The machine-readable report from this run is committed at [`docs/qa/aa3d-gate-report.json`](./aa3d-gate-report.json), and the final capture run reports zero console or page errors in [`docs/qa/capture-errors.json`](./capture-errors.json).

> **Disclaimer:** The local AA-3D pre-flight gate is an **unofficial** internal verification script modeled on publicly described AA-3D v2 bundle rules. It does **not** represent an official Artificial Analysis score or evaluation.
