# Development and testing

## Requirements

- **Bun 1.4+** (recommended; use `bun run --bun <script>` on Windows ARM64)
- **Node 20.19+ or 22.12+** if you prefer an npm/Node workflow
- Optional, only for regenerating anatomy: **Blender 5.3** and Python 3. The orchestrator uses the standard library and runs Blender's bundled NumPy.

The project uses `bun.lock` as its only lockfile. CI and Vercel install from it with a frozen lockfile.

## Install and run

```bash
bun install
bun run --bun dev        # http://127.0.0.1:5173
bun run --bun build      # production bundle in dist/
bun run --bun preview    # serve dist/ at http://127.0.0.1:4173
```

On Windows ARM64, where Bun is native arm64 and system Node may be x64, run package scripts with `bun run --bun <script>` so Vite, esbuild, and sharp use the native runtime. The prebuilt GLBs are committed, so you do not need Blender or sharp to build and run the site.

## Scripts

| Command | Purpose |
| --- | --- |
| `bun run --bun dev` | Vite development server on port 5173 |
| `bun run --bun typecheck` | Strict TypeScript check (`tsc --noEmit`) |
| `bun run --bun test` | Vitest unit suite (20 tests) |
| `bun run --bun validate:manifest` | GLB node, morph, COLOR_0, and size-budget contracts |
| `bun run --bun build` | Typecheck and production build into `dist/` |
| `bun run --bun build:aa3d` | Self-contained offline bundle in `dist-aa3d/` |
| `bun scripts/aa3d-gate.mjs` | Local 21-check AA-3D-style pre-flight gate (unofficial) |
| `bun run --bun test:e2e` | Build and run the Playwright suite against the local preview |
| `bun scripts/capture-visual-qa.mjs <outDir>` | Capture the 16 reference screenshots from a production build |
| `bun run --bun ci` | Typecheck, unit tests, manifest validation, and production build |

`test:e2e` runs `bun run --bun build` first through its `pretest:e2e` script. To run the same suite against a deployment, set `E2E_BASE_URL`:

```powershell
$env:E2E_BASE_URL = "https://inspira-living-lung.vercel.app"
bun run --bun test:e2e
```

Playwright runs headless Chrome with ANGLE / SwiftShader on Linux and ANGLE D3D11 on the Windows reference machine. On Linux CI the software rasterizer is slow, so the boot test asserts monotonic frame liveness rather than a hardware frame-rate floor.

## Build outputs

- `dist/` contains `index.html`, hashed JS/CSS/font files under `static/`, and the runtime model assets under `assets/` (`*.glb` plus `manifest.json`).
- `dist-aa3d/` is a relative-path offline build produced by `scripts/build-aa3d.mjs`; `dist-aa3d/aa3d-meta.json` labels it.
- `qa/`, `test-results/`, and `playwright-report/` are local outputs and are gitignored.

## Regenerating the 3D anatomy

```bash
# 1. Generate the GLBs, manifest, and textures in Blender 5.3, then optimize to WebP
python scripts/run_blender.py

# 2. Optional: render offline Cycles CPU reference stills into blender/renders/
python scripts/run_blender.py --render

# 3. Verify node/morph/COLOR_0 contracts and budgets
bun run validate:manifest
```

`scripts/run_blender.py` finds Blender in its standard Windows install locations or through `BLENDER_PATH`, runs it headless with `--factory-startup` and `--python-exit-code 1`, and then runs the GLB optimizer. Exported GLBs are stripped of authoring-tool generator strings.

The geometry, textures, and audio are fully procedural. See [PROVENANCE.md](PROVENANCE.md) for the generator details, font licenses, and the list of committed versus regenerable files.

## Repository map

- `src/sim/` - pure TypeScript physiological core (no React or Three.js imports)
- `src/engine/` - Three.js stage, anatomy rig, materials, particles, camera rig
- `src/ui/` - React HUD, controls, telemetry canvases, placard, styles
- `src/audio/` - gesture-gated Web Audio synthesis
- `scripts/` - Blender generators, GLB optimizer, bundle builder, QA and capture harnesses
- `tests/unit/` - Vitest domain tests
- `tests/e2e/` - Playwright browser and metadata tests
- `docs/` - architecture, model, usage, QA, provenance, and screenshot evidence

See [ARCHITECTURE.md](ARCHITECTURE.md) for the system design and [QA.md](QA.md) for the latest measured verification results.
