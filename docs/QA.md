# Quality Assurance — INSPIRA

All QA below is executed locally against production builds. Hardware GPU used on the reference machine:

- **GPU:** Qualcomm Adreno X1-45 (`0x37314430`)
- **API:** WebGL 2.0 (`OpenGL ES 3.0 Chromium`) via `ANGLE (Qualcomm, Qualcomm(R) Adreno(TM) X1-45 GPU (0x37314430) Direct3D11 vs_5_0 ps_5_0, D3D11)`
- **Browser:** Google Chrome (headless), WebGPU explicitly disabled (`--disable-webgpu`) for gate runs

## Commands

> On Windows ARM64 with Bun installed natively (`arm64`) alongside x64 Node, prefix Node-based scripts with `bun run --bun` (or run `.mjs` scripts directly with `bun`) so native modules like `sharp` and Vite esbuild use the ARM64 binaries.

| Command | Purpose |
| --- | --- |
| `bun run --bun typecheck` | Strict TypeScript typecheck (`tsc --noEmit`) |
| `bun run --bun test` | Vitest unit test suite (`tests/unit/physiology.test.ts`) |
| `bun run --bun validate:manifest` | GLB contract check (nodes, morphs, `COLOR_0`, budgets, metadata) |
| `bun run --bun build` | Production web build into `dist/` |
| `bun run --bun build:aa3d` | Self-contained offline bundle build into `dist-aa3d/` |
| `bun scripts/aa3d-gate.mjs` | Unofficial local AA-3D pre-flight gate (21 checks) |
| `./node_modules/.bin/playwright test` | 8 Playwright E2E tests (serves `dist/` on `127.0.0.1:4173`) |
| `E2E_BASE_URL=https://<host> ./node_modules/.bin/playwright test` | Run identical E2E suite against a live deployed URL |
| `bun scripts/capture-visual-qa.mjs docs/screenshots` | Capture 16 live WebGL screenshots + console/page error log |

## Latest local results

- **TypeScript:** 0 errors.
- **Unit tests (Vitest):** **20 / 20 passed** (~0.93 s test time).
- **Asset manifest validator:** all contract checks passed.
  - 5 optimized GLBs, total **11,275,892 bytes (10.75 MiB)**, **305,519 triangles**.
  - Budgets: `< 28 MiB`, `< 550,000` triangles.
  - Morph targets verified on 5 lung lobes (`Inflate`, `Deflate`), diaphragm (`Inhale_Dome`), heart (`Systole`); `COLOR_0` verified on airway meshes; all generator strings sanitized.
- **Playwright E2E:** **8 / 8 passed** in **21.0 s** on real hardware WebGL2.
- **Unofficial local AA-3D pre-flight gate:** **21 / 21 passed** on `dist-aa3d` (12.55 MiB, 50 files).
  - Report saved to `qa/aa3d-gate-report.json`; canvas luminance snapshots saved to `qa/gate-3s.png` and `qa/gate-13s.png` (both `qa/` gitignored).

## Visual QA

Four distinct inspection-and-refinement cycles were run, inspecting real WebGL screenshots with a vision model and logging concrete geometry, material, lighting, and UI defects. Full details are in [`docs/qa/iteration-log.md`](./qa/iteration-log.md). The final verified 16-image set lives in `docs/screenshots/` (`0` console/page errors during capture).

## Testing against a live deployment

1. Build locally and verify `dist/` is current (`bun run --bun build`).
2. Set `E2E_BASE_URL` to the HTTPS origin (no trailing path needed):
   - Bash: `E2E_BASE_URL="https://inspira-living-lung.vercel.app" ./node_modules/.bin/playwright test`
   - PowerShell: `$env:E2E_BASE_URL="https://inspira-living-lung.vercel.app"; ./node_modules/.bin/playwright test`
3. When `E2E_BASE_URL` is set, `playwright.config.ts` skips the local `webServer` and hits the remote origin directly.

## Live production verification

Verified against the deployed Vercel production URL **https://inspira-living-lung.vercel.app**:

- Root document: `HTTP 200` (public, no deployment-protection wall).
- Full Playwright suite against `E2E_BASE_URL=https://inspira-living-lung.vercel.app`: **8 / 8 passed (31.0 s)** — boot, FVC, bronchospasm + bronchodilator rescue, fibrosis, pneumothorax + chest drain, altitude hypoxemia, camera/optics/keyboard/audio/placard interactions, and mobile 390×844 tabs/sheets.
- Live WebGL smoke check (1920×1080, hardware Adreno X1-45 via ANGLE D3D11):
  - Non-blank render (`meanLum = 24.0`, `stdLum = 41.45`, lit fraction `0.2036`), screenshot visually inspected (`qa/live-production.png`).
  - **0 console errors, 0 page errors, 0 failed/HTTP ≥400 requests, 0 external network requests** (all scripts, fonts, and GLBs loaded from the same origin).
  - Full machine-readable report: [`docs/qa/live-verification.json`](./qa/live-verification.json).

## Disclaimer

The local AA-3D pre-flight gate is an **unofficial** self-check inspired by publicly described AA-3D v2 submission rules (self-contained static bundle, WebGPU-disabled startup, frame-count liveness, non-blank canvas, silent-until-gesture audio, clean console/network, no authoring-tool names). Passing it does **not** constitute an official Artificial Analysis evaluation or score.
