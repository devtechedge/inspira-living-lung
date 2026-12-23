# Quality assurance and verification

All checks below ran against a production build, and the final browser checks also ran against the deployed production alias. Local reference hardware:

- **Machine:** Snapdragon X laptop, Windows ARM64
- **GPU:** Qualcomm Adreno X1-45 (`0x37314430`)
- **API:** WebGL 2.0 (`OpenGL ES 3.0 Chromium`) through ANGLE D3D11
- **Browser:** headless Google Chrome, WebGPU disabled (`--disable-webgpu`)
- **Runtime:** Bun 1.4.4 for build and test commands; Playwright driver on Node

## Commands

| Command | Purpose |
| --- | --- |
| `bun run --bun typecheck` | Strict TypeScript check (`tsc --noEmit`) |
| `bun run --bun test` | Vitest unit suite (`tests/unit/physiology.test.ts`) |
| `bun run --bun validate:manifest` | GLB contract check: nodes, morphs, `COLOR_0`, budgets, metadata |
| `bun run --bun build` | Production build into `dist/` |
| `bun run --bun build:aa3d` | Self-contained offline bundle into `dist-aa3d/` |
| `bun scripts/aa3d-gate.mjs` | Local 21-check AA-3D-style pre-flight gate (unofficial) |
| `bun run --bun test:e2e` | Build first, then run the 9-test Playwright suite against `127.0.0.1:4173` |
| `bun scripts/capture-visual-qa.mjs <outDir>` | Capture the 16 reference screenshots, plus console/page error log |
| `bun run --bun ci` | Typecheck, unit tests, manifest validation, production build |
| `bun audit --production` | Production dependency audit |
| `bun audit` | Full dependency audit, including dev tooling |

`test:e2e` runs `bun run --bun build` through its `pretest:e2e` script. To point the same spec at a deployment, set `E2E_BASE_URL` and run `bunx playwright test`.

## Local results on the final tree

- **TypeScript strict typecheck:** 0 errors (`strict: true`).
- **Vitest unit tests:** **20 / 20 passed** (1.46 s run).
- **Asset manifest validator:** all contract checks passed.
  - 5 optimized GLBs, **11,275,892 bytes (10.75 MiB)**, **305,519 triangles**.
  - Budgets: `< 28 MiB`, `< 550,000` triangles.
  - Morph targets on 5 lung lobes (`Inflate`, `Deflate`), diaphragm (`Inhale_Dome`), heart (`Systole`); `COLOR_0` on airway meshes.
- **Playwright E2E:** **9 / 9 passed** in **25.0 s** on hardware WebGL2. Eight tests cover the live simulation, cameras, optics, audio, placard and mobile layout; the ninth covers canonical, Open Graph, Twitter, favicon, robots, sitemap and the social card.
- **Dependency audit:** `bun audit --production` reported no vulnerabilities (7 packages); full `bun audit` reported no vulnerabilities (197 packages). Dependabot covers future updates.
- **AA-3D-style pre-flight gate:** **21 / 21 passed** on `dist-aa3d` (12.94 MiB, 55 files). The sanitized report is at [`docs/qa/aa3d-gate-report.json`](./qa/aa3d-gate-report.json).
  - Loading overlay or canvas visible at 495 ms after navigation; first rendered frame at 2.99 s internal (4,238 ms wall).
  - 617 frames rendered between 3 s and 13 s (`frames3 = 185`, `frames13 = 802`), about 60 FPS on Adreno X1-45 through ANGLE D3D11.
  - Max `requestAnimationFrame` pause in the 3-13 s window: 19 ms.
  - Non-blank canvas: 3 s mean luminance 24.44, std 41.71, lit fraction 0.153; 13 s mean 24.57, std 41.95, lit fraction 0.154.
  - Silent before gesture: 0 `AudioContext` instances; after click: 1 running context.
  - Zero console errors, page errors, failed requests, external requests, WebGL shader errors, or authoring-tool names in shipped code and visible text.
- **Visual capture run:** 16 / 16 frames, 0 console errors, 0 page errors. The error log is at [`docs/qa/capture-errors.json`](./qa/capture-errors.json).

## Visual QA

Three logged inspection-and-refinement passes were followed by a final curated capture set. The passes inspected real WebGL screenshots and recorded geometry, material, lighting, and UI defects in [`docs/qa/iteration-log.md`](./qa/iteration-log.md). The 16 final captures in [`docs/screenshots/`](./screenshots/) cover desktop at 1920x1080 and a mobile 390x844 viewport captured at 2x (780x1688).

The README uses five of those captures plus the social card. The social card is 1280x640, 393,145 bytes, and is mirrored byte-for-byte at `public/social-preview.png` and `docs/screenshots/social-preview.png`.

## Live production verification

Verified against **https://inspira-living-lung.vercel.app** after the final deployment:

- **Root document:** HTTP 200, public, with canonical URL, Open Graph and Twitter metadata, the branded SVG favicon and the apple-touch icon.
- **Playwright suite:** **9 / 9 passed in 24.4 s** with `E2E_BASE_URL=https://inspira-living-lung.vercel.app`.
- **Live visual capture:** 16 / 16 frames, 0 console errors, 0 page errors.
- **Live WebGL smoke at 1920x1080:** ready in 1,735 ms; 1 frame at ready and 122 frames 2 s later; screenshot mean luminance 24.29, std 41.55, lit fraction 0.1640; 0 console errors, 0 page errors, 0 failed requests, 0 external requests.
- **Headers on `/`:** CSP, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`, and HSTS are present.
- **CSP:** the first live run failed four tests because Vite inlines some font subsets as `data:` fonts. The policy now allows `font-src 'self' data:`; the suite re-ran green.
- **Caching:** a hashed `/static/*.js` file returns `Cache-Control: public, max-age=31536000, immutable`; `/` and `/assets/*.glb` return `public, max-age=0, must-revalidate`. `/assets/manifest.json` is also revalidated.
- **Missing paths:** `/assets/does-not-exist.js` returns 404 `text/plain`; the former catch-all rewrite no longer turns missing assets into HTML 200 responses.
- **Social card:** the live `/social-preview.png` is 393,145 bytes with SHA-256 `6390e4c151216382f68b9be1637dfd12ab3c284e9b67515df358c36061b741a2`, identical to both committed copies.
- **Machine-readable smoke report:** [`docs/qa/live-verification.json`](./qa/live-verification.json).

## Gate disclaimer

The local AA-3D pre-flight gate is an **unofficial** self-check modeled on publicly described AA-3D v2 bundle rules: self-contained static bundle, WebGPU-disabled startup, frame-count liveness, non-blank canvas, silent-until-gesture audio, clean console and network, and no authoring-tool names. Passing it does **not** constitute an official Artificial Analysis evaluation or score.
