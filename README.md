# INSPIRA: The Living Lung

**An interactive 3D human respiratory specimen that breathes in real time.**

Five fissure-separated lung lobes, a 12-generation bronchial tree, a beating heart, a pivoting rib cage, a double-dome diaphragm and a satellite alveolar acinus, rendered live in WebGL 2 and driven by a deterministic 120 Hz physiological model. The anatomy is generated procedurally in Blender; the app is built with React, TypeScript, Three.js and Vite.

[![Live Demo](https://img.shields.io/badge/Live%20Demo-inspira--living--lung.vercel.app-e24b3e?style=flat-square)](https://inspira-living-lung.vercel.app)
[![CI](https://github.com/devtechedge/inspira-living-lung/actions/workflows/ci.yml/badge.svg)](https://github.com/devtechedge/inspira-living-lung/actions/workflows/ci.yml)
[![React 19](https://img.shields.io/badge/React-19-61dafb?style=flat-square&logo=react&logoColor=white)](https://react.dev)
[![Three.js 0.187](https://img.shields.io/badge/Three.js-0.187-000000?style=flat-square&logo=three.js&logoColor=white)](https://threejs.org)
[![TypeScript 5.9](https://img.shields.io/badge/TypeScript-5.9-3178c6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![License: MIT](https://img.shields.io/badge/License-MIT-e6b65c?style=flat-square)](LICENSE)

> **Educational model, not medical advice.** INSPIRA is a simplified mechanistic and gas-exchange teaching simulation. It is not a validated clinical decision tool, diagnostic device, or patient-specific predictor.

![INSPIRA overview in Theatre optics](docs/screenshots/01-overview-theatre.png)

## Live Demo

**https://inspira-living-lung.vercel.app**

> Static, client-side demo: no account, no backend, no uploads and no analytics. Reloading resets the specimen to healthy rest. All geometry, textures, fonts and audio come from the deployment or are synthesized in the browser.

## Screenshots

| Macro bronchial tree | Alveolar acinus macro |
| --- | --- |
| ![Macro bronchial tree](docs/screenshots/02-macro-bronchial.png) | ![Alveolar acinus macro](docs/screenshots/04-acinus-macro.png) |
| **Fluorescence optics** | **FVC results and telemetry** |
| ![Fluorescence optics](docs/screenshots/07-optic-fluorescence.png) | ![FVC results and telemetry](docs/screenshots/12-fvc-results-ui.png) |

The visual QA log holds all 16 reference captures, including mobile layouts, pathological states and the flythrough camera.

## What you can do

- **Explore five camera vantages:** Theatre Overview, Bronchial Macro, an endobronchial flythrough, the Alveolar Acinus macro, and Subphrenic.
- **Switch optical modes:** Theatre, Transillumination, and Fluorescence, with hypoxemia-driven color shifts and a Fresnel-weighted pleural surface.
- **Run spirometry:** a scripted FVC maneuver reports FEV1, FVC, FEV1/FVC, PEF and a forced flow-volume loop.
- **Apply conditions and rescue:** bronchospasm, emphysema, pulmonary fibrosis and high altitude; right pneumothorax with a chest drain; bronchodilator aerosol with cooldown.
- **Watch live physiology:** a 120 Hz two-compartment model drives lobes, diaphragm, ribs, heart, particles and live plethysmograph, capnogram, pressure-volume and flow-volume traces.
- **Listen if you choose:** synthesized breath and aerosol audio stays silent until your first pointer gesture; nothing is created on load.

## Stack

| Layer | Choice |
| --- | --- |
| 3D | Three.js 0.187, WebGL 2, custom `onBeforeCompile` shaders, GLB assets |
| App | React 19, TypeScript 5.9 (strict), Zustand 5, Vite 7 |
| Simulation | deterministic TypeScript two-compartment physiology at a fixed 120 Hz step |
| Anatomy | Blender 5.3 procedural pipeline, 5 optimized GLBs (10.75 MiB, 305,519 triangles) |
| Audio | Web Audio synthesis with gesture-gated start |
| Hosting | Vercel static deployment |

## Quick start

Requires **Bun 1.4+** (recommended; use the `--bun` flag path on Windows ARM64) or **Node 20.19+ / 22.12+**.

```bash
bun install
bun run --bun dev      # http://127.0.0.1:5173
bun run --bun ci       # typecheck, unit tests, manifest validation, production build
bun run --bun test:e2e # build and run the Playwright suite
```

Bun is the locked, tested path; the repository's only lockfile is `bun.lock`. Full commands, Windows notes, and the Blender regeneration pipeline live in the development guide.

## Docs

- [Controls and scenarios](docs/USAGE.md)
- [Physiological model](docs/MODEL.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Development and testing](docs/DEVELOPMENT.md)
- [Deployment and headers](docs/DEPLOYMENT.md)
- [QA and verification](docs/QA.md)
- [Security](SECURITY.md)
- [Provenance and licenses](docs/PROVENANCE.md)

## License

[MIT](LICENSE) (c) devtechedge. Font licenses are documented in the provenance notes.
