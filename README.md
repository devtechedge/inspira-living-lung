# INSPIRA — The Living Lung

[![CI](https://github.com/devtechedge/inspira-living-lung/actions/workflows/ci.yml/badge.svg)](https://github.com/devtechedge/inspira-living-lung/actions/workflows/ci.yml)

An interactive, live-rendered 3D human respiratory specimen. Five fissure-separated lung lobes, a 12-generation bronchial tree with vertex-weighted smooth-muscle constriction, pulmonary vasculature, a beating heart with coronary vessels, a costovertebral-pivoted rib cage, a muscular double-dome diaphragm, and a satellite alveolar acinus with capillary loops and gas-exchange particles — all driven in real time by a **deterministic 120 Hz two-compartment physiological simulator** in the browser.

**Live deployment:** https://inspira-living-lung.vercel.app

> **Educational model — not medical advice.** INSPIRA is a simplified mechanistic and gas-exchange teaching simulation. It is not a validated clinical decision tool, diagnostic device, or patient-specific predictor.

![INSPIRA overview in Theatre optics](docs/screenshots/01_overview_theatre.png)

## Highlights

- **Live Three.js (0.186.0) WebGL 2.0 rendering** — no pre-rendered video. Five optimized GLBs (~10.75 MiB, ~305.5k triangles total) loaded from local `public/assets/`.
- **100% procedural anatomy & textures** — generated headlessly in Blender 5.3 from Python scripts with fixed seed `42017`; PBR maps synthesized numerically and compressed to WebP.
- **12-generation bronchial tree** — inner/outer lumen surfaces with `COLOR_0` constriction weights driven by smooth-muscle tone and Poiseuille (`1/r⁴`) airway resistance.
- **First-person bronchoscope flythrough** — centripetal Catmull-Rom flight along the tracheobronchial tree inside a dedicated spline-swept `Endoscope_Lumen` tunnel so nothing external intrudes into the camera view.
- **Satellite alveolar acinus** — 20 alveolar sacs wrapped in capillary loops with instanced red blood cells and home-anchored O₂/CO₂ gas-exchange particles on a separate titanium cradle.
- **Three optical modes** — Theatre surgical optics, Transillumination, and Fluorescence, with Fresnel-weighted translucent pleura and hypoxemia-driven cyanotic color shifts.
- **Live telemetry canvases** — plethysmograph (PPG), capnogram (`EtCO₂` with phase II/III morphology), pressure–volume hysteresis loop, and live/forced flow–volume loops on 7 s ring buffers.
- **Spirometry & rescue** — scripted FVC maneuver (`idle → inhale_to_tlc → forced_exhale → done → idle`), obstructive/restrictive pattern classification, and bronchodilator aerosol burst with cooldown and temporary smooth-muscle relaxation.
- **Gesture-gated Web Audio** — procedural breath sound synthesis; **zero `AudioContext` instances created before first user gesture**, so the scene is silent by default.
- **Self-contained offline bundle** — `dist-aa3d/` uses relative asset paths and bundled fonts with zero external network requests.

## Gallery (real runtime WebGL captures)

| | |
| --- | --- |
| ![Macro bronchial tree](docs/screenshots/02_macro_bronchial.png) | ![Bronchoscope flythrough](docs/screenshots/03_flythrough_mid.png) |
| ![Alveolar acinus macro](docs/screenshots/04_acinus_macro.png) | ![Transillumination](docs/screenshots/06_optic_transillumination.png) |
| ![Fluorescence](docs/screenshots/07_optic_fluorescence.png) | ![Pneumothorax](docs/screenshots/10_pneumothorax_placard.png) |
| ![FVC results and telemetry](docs/screenshots/12_fvc_results_ui.png) | ![Mobile layout](docs/screenshots/14_mobile_overview.png) |

All 16 final verified captures (desktop 1920×1080 and mobile 390×844) are in `docs/screenshots/`. See [`docs/qa/iteration-log.md`](docs/qa/iteration-log.md) for the four visual inspection and refinement cycles that produced them.

---

## Controls

### Mouse / touch
- **Drag** — orbit specimen; **scroll / pinch** — zoom; **right-drag** — pan.
- Click anatomical structures (lung lobes, airways, cartilage, diaphragm, heart, vessels, aorta, acinus, macrophage, thorax bones) to open a **metrics inspection placard** with live regional values and descriptions.
- **Mobile (≤900 px width):** bottom tab bar opens the Controls, Telemetry, or Camera bottom sheet. Placards, menus, and sheets adapt to narrow screens with no horizontal overflow.

### Keyboard shortcuts

| Key | Action |
| --- | --- |
| `1` | Camera preset: Overview |
| `2` | Camera preset: Macro bronchial tree |
| `3` | Camera preset: Bronchoscope flythrough (press again / `Esc` to exit) |
| `4` | Camera preset: Alveolar acinus macro |
| `5` | Camera preset: Subphrenic (diaphragm) view |
| `g` / `G` | Toggle ghost (translucent) ribs vs. solid bone |
| `p` / `P` | Pause / resume physiological simulation |
| `m` / `M` | Mute / unmute synthesized breath audio |
| `?` | Open / close keyboard & controls help dialog |
| `Esc` | Close placard / help dialog / mobile sheet, or exit flythrough |

### Camera & optical controls
- **Cameras:** Overview, Macro Bronchial, Flythrough (with progress scrubber and exit button), Acinus Macro, Subphrenic.
- **Optics:** Theatre, Transillumination, Fluorescence (top quickbar pills or controls panel).
- **Ribcage:** Ghost ribs toggle (`g`), Rib oscillation, and pleural translucency handled automatically by optical mode.

### Scenarios & interventions
| Scenario | Mechanistic change | Expected physiology |
| --- | --- | --- |
| **Healthy Rest** | Baseline compliance `0.16 L/cmH₂O`, tone `0.12`, surfactant `0.95` | FEV₁/FVC ~0.75–0.88, SpO₂ ~97–98%, EtCO₂ ~40 mmHg |
| **Acute Bronchospasm** | Smooth-muscle tone `0.84` (`1/r⁴` Poiseuille resistance surge), drive `1.35` | FEV₁/FVC `< 0.70`, prolonged forced expiration, V/Q shunt → lower SpO₂ |
| **Emphysema** | Compliance `0.24`, surfactant `0.58`, loss of radial tethering | Hyperinflation, elevated FRC, expiratory airway collapse, flow limitation |
| **Pulmonary Fibrosis** | Compliance `0.048` (stiff parenchyma), diffusing capacity reduction | Restrictive pattern: FVC `< 80%` reference with preserved/high FEV₁/FVC, hypoxemia |
| **High Altitude 4,500 m** | Barometric pressure drops to ~433 mmHg (`FiO₂` 0.21) | Reduced inspired PO₂ → arterial hypoxemia with compensatory hyperventilation and lower PaCO₂ |
| **Right Pneumothorax** (toggle) | Pleural leak `pleuralLeak` decouples right lung from chest wall; right lobe `Deflate` morph activates | Right lobe collapse, shunt increase and SpO₂ drop; **chest drain** applies suction to re-expand lung |
| **Bronchodilator** | 2.4 s aerosol burst (audible on unmuted device), 12 s cooldown, 32 s relaxation window | Reverses smooth-muscle tone in bronchospasm and improves FEV₁/FVC and peak flow |
| **FVC Maneuver** | Maximal inspiration to TLC then forced exhalation | Produces FEV₁, FVC, FEV₁/FVC, PEF, and forced flow–volume envelope; auto-recovers to tidal breathing |

---

## Physiological model & equations

All integration runs at fixed `dt = 1/120 s` (`src/sim/PhysiologySim.ts`):

1. **Two-compartment mechanical ODE (left `45%`, right `55%` volumes)**
   - Muscle pressure `pMus(t)` from active inspiratory sinusoid / expiratory decay, modulated by `respiratoryDrive`, or scripted during breath holds and FVC phases (`pMus = -46.0` expiratory driving term during forced exhalation in model units).
   - Effective compliance `C_eff = C_base · (0.40 + 0.60 · surfactant)`, elastance `E = 1 / C_eff` plus chest-wall elastance (`4.6`) and surface-tension hysteresis `hyst ∝ 2.2(1 - surf)`.
   - Airway resistance `R_aw = (0.95 + 1.05 / rFactor⁴) · traction(V) · expMult(q)`, where `rFactor = max(0.34, 1 - 0.55 · tone)` is the **Poiseuille `1/r⁴`** radius factor and `expMult` adds expiratory small-airway collapse in emphysema (`1 + 1.9 · emphysemaCollapse`).
   - Flow `q = (pMus · transmission - elastance · (V - V_eq) - hysteresis) / R_aw`, with forced-expiratory **dynamic flow limitation** soft ceiling `V̇_max ∝ √(elasticRecoil) · patencyFactor` and closing-volume `tanh` taper near residual volume (`RV = 1.2 L`, `FRC = 2.4 L`, `TLC = 5.85 L`).
2. **Alveolar gas exchange & ventilation equilibrium**
   - Alveolar ventilation `V̇_A = (V_T - V_D) · f` with anatomical dead space `V_D = 0.15 L`.
   - Barometric pressure with altitude `h`: `P_B = 760 · exp(-h / 8434)` mmHg; inspired `P_IO2 = (P_B - 47) · FiO₂`.
   - Alveolar gas equation: `P_AO2 = P_IO2 - P_ACO2 · (FiO₂ + (1 - FiO₂)/0.8)` with `R = 0.8`.
   - Bounded PaCO₂ ventilation equilibrium: `PaCO₂* = clamp(40 · (4.9 / V̇_A)^0.95, 11, 56)` mmHg (apnea decays alveolar ventilation → PaCO₂ rises during inhale hold).
3. **O₂–haemoglobin dissociation, Bohr shift & shunt (`src/sim/oxygen.ts`)**
   - Bohr factor: `f_Bohr = 10^(0.0022·(PaCO₂ - 40) - 0.48·(pH - 7.4))`.
   - Severinghaus saturation: `S = 1 / (23400/(p³ + 150p) + 1)` where `p = P_O2 / f_Bohr`.
   - Capillary content gradient reduced by diffusing capacity loss (fibrosis); arterial content mixes capillary and deoxygenated shunt blood: `C_a = (1 - shunt)·C_c + shunt·C_v` (`shunt` bounded `0.015–0.55` from bronchospasm, pneumothorax, and atelectasis).
   - Oxygen content (Hüfner): `C_O2 = 1.34 · Hb · S + 0.0031 · P_O2`; arterial PO₂ inverted from mixed saturation, with `PaO₂` low-pass lag `τ = 0.9 s` and SpO₂ display lag `τ = 1.35 s`.
4. **Capnogram & waveform morphology**
   - Phase II alveolar wash-in (`smoothstep`), sloped phase III plateau, inspiratory exponential washout, and first-order sensor lag — gated off during apnea and FVC forced exhalation, and automatically resumed after the post-FVC recovery state.

Reference thresholds used by HUD and tests:
- Obstructive ventilatory defect: **FEV₁/FVC < 0.70** (healthy baseline reference FVC learned from initial healthy FVC run, nominal ~4.62–4.82 L).
- Restrictive pattern: **FVC < 80% of reference FVC** with **FEV₁/FVC > 0.88**.
- Bronchodilator rescue test verifies measurable FEV₁/FVC and peak-flow recovery from bronchospasm.

---

## Running locally

### Requirements
- **Node.js 20+** or **Bun 1.4+** (Bun recommended on Windows ARM64 so native modules and Vite run on arm64 rather than x64 emulation).
- Optional for regenerating anatomy: **Blender 5.3** and Python 3 (only stdlib required for the orchestrator; NumPy ships inside Blender).

```bash
# Install dependencies
bun install                 # or npm install

# Start dev server (http://127.0.0.1:5173)
bun run --bun dev            # or npm run dev

# Typecheck + unit tests + asset contract validation + production build
bun run --bun ci             # or npm run ci
```

### Windows ARM64 / Bun notes
On Snapdragon X / Windows ARM64 laptops where Bun is native `arm64` and system Node may be `x64`, native addons (`sharp`, `esbuild`) and bundler binaries should run under Bun:
- Run package scripts with `bun run --bun <script>` (e.g. `bun run --bun build`, `bun run --bun test`).
- Run `.mjs` pipeline scripts directly with `bun scripts/optimize_glb.mjs` or `bun scripts/aa3d-gate.mjs`.
- Prebuilt optimized GLBs are committed to `public/assets/`, so normal web builds, tests, and deployments **do not require Blender or `sharp` optimization** to be re-run.

## Regenerating the 3D anatomy

```bash
# 1. Generate all 5 GLBs, manifest.json, and textures in Blender 5.3 + optimize to WebP
python scripts/run_blender.py
# (equivalently: blender -b --factory-startup --python-exit-code 1 --python scripts/blender/build_inspira.py
#                 then: bun scripts/optimize_glb.mjs)

# 2. Optional: render offline Cycles CPU reference stills into blender/renders/
python scripts/run_blender.py --render

# 3. Verify node/morph/COLOR_0 contracts and budgets
bun run validate:manifest
```

`scripts/run_blender.py` finds Blender in standard Windows install locations or via `BLENDER_PATH` environment variable, runs headless with `--factory-startup` and `--python-exit-code 1`, and runs the GLB optimizer. Exported GLBs are stripped of authoring-tool generator strings (`asset.generator = "inspira-procedural-pipeline"`).

## Testing & quality gates

See [`docs/QA.md`](docs/QA.md) for full commands and measured results, and [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for system design.

Measured on a Snapdragon X laptop with Qualcomm Adreno X1-45 GPU (`ANGLE ... D3D11`, WebGL 2.0, WebGPU disabled):
- **TypeScript:** 0 errors (`strict: true`).
- **Vitest unit tests:** **20 / 20 passed** (dissociation curve, Bohr shift, Poiseuille resistance, obstructive/restrictive FVC patterns, bronchodilator rescue, breath-hold CO₂ retention, pneumothorax/chest drain, altitude hypoxemia, post-FVC recovery regression).
- **Playwright E2E:** **8 / 8 passed** in ~21 s against real Chrome WebGL2 hardware rendering (and verified against the deployed production URL).
- **Unofficial local AA-3D pre-flight gate (`scripts/aa3d-gate.mjs`):** **21 / 21 checks passed** on `dist-aa3d` (12.55 MiB, 50 regular files, 0 symlinks):
  - Loading overlay/canvas visible at ~1.12 s; first rendered frame ~3.61 s internal (~5.62 s wall).
  - **617 frames rendered between 3 s and 13 s (~60 FPS)**; max rAF pause in 3–13 s window **19 ms** (limit 5,000 ms).
  - Non-blank canvas at 3 s and 13 s (luminance mean/std/lit-fraction verified via `pngjs`).
  - Silent before first gesture (0 `AudioContext` instances), Web Audio `running` after click.
  - Zero console errors, zero page errors, zero failed HTTP requests, zero external network requests, zero shader compile errors, zero AI/authoring-tool names in shipped code or visible text.
  - Resize-safe canvas backing store; mobile 390×844 layout without horizontal overflow.

> **Unofficial gate notice:** `scripts/aa3d-gate.mjs` is a local pre-flight check modeled on publicly described AA-3D bundle requirements. Passing it is **not** an official Artificial Analysis score, ranking, or endorsement.

## Deployment

Configured for **Vercel** (`vercel.json`: Vite framework, `npm run build`, output `dist/`, SPA rewrite to `/index.html`). All assets are served statically from `dist/assets/`; no serverless functions or external services are required.

## Provenance & license

- 100% procedural geometry, textures, and audio — see [`docs/PROVENANCE.md`](docs/PROVENANCE.md) for details and font licenses (Space Grotesk and JetBrains Mono under SIL OFL 1.1).
- Project source code licensed under the [MIT License](LICENSE).
