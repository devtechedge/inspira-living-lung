# Provenance & Asset Attribution - INSPIRA

## Geometry & textures

**100% of the 3D geometry and PBR texture maps in this repository are procedurally authored in code** inside this project (`scripts/blender/*.py`). No third-party 3D meshes, scanned anatomy datasets, downloaded textures, HDRI environment maps, or pre-rendered video loops are used.

- **Generator:** Blender 5.3 (headless `blender.exe -b --factory-startup --python-exit-code 1 --python scripts/blender/build_inspira.py`) with fixed deterministic seed `42017`.
- **Textures:** procedural albedo, normal/bump, and ORM maps synthesized with NumPy inside Blender and packed into GLBs, then transcoded to WebP (quality 85, `EXT_texture_webp`) by `scripts/optimize_glb.mjs` using `sharp`.
- **Node materials:** Three.js `MeshStandardMaterial` / `MeshPhysicalMaterial` extended with `onBeforeCompile` shader snippets (`src/engine/materials.ts`) driven by shared uniforms. Environment reflections come from Three.js procedural PMREM `RoomEnvironment` (built into `three`, no external HDR file).
- **Instancing & particles:** RBCs along capillary loops, O₂ and CO₂ motes, and macrophage geometry are procedural Three.js primitives instanced/billboarded at runtime (`src/engine/Particles.ts`).
- **Audio:** synthesized at runtime with the Web Audio API (filtered noise + gain envelopes); zero audio sample files.
- **Fonts:**
  - Space Grotesk - via `@fontsource/space-grotesk` (SIL Open Font License 1.1)
  - JetBrains Mono - via `@fontsource/jetbrains-mono` (SIL Open Font License 1.1)
  - Both are self-hosted and bundled by Vite into `dist/static/`; the app makes **zero external font or CDN requests**.

## Committed vs. regenerable files

| File group | In git? | Reason |
| --- | --- | --- |
| `public/assets/*.glb`, `public/assets/manifest.json` | **Yes** | Runtime production assets; lets CI and Vercel build without requiring a Blender install. |
| `blender/manifest.json`, `blender/build_report.json`, `blender/optimize_report.json` | **Yes** | Build provenance and `validate:manifest` contract checks. |
| `blender/renders/*.png` | **Yes** | Offline Cycles CPU reference stills (documentation / modeling reference only - never loaded at runtime). |
| `blender/inspira.blend`, `blender/raw_glb/`, `blender/tmp_tex/` | No (gitignored) | Large intermediate binaries (~31 MB `.blend`, ~38 MB raw GLBs, ~25 MB raw textures) regenerable deterministically with `python scripts/run_blender.py --render`. |
| `src/`, `scripts/`, `tests/`, `docs/` | **Yes** | Source code, generators, tests, and verified documentation screenshots. |

## Runtime libraries

- `three@0.187.0` (MIT) - WebGL 2.0 rendering, PMREM environment, postprocessing bloom (`EffectComposer` / `UnrealBloomPass`), morph targets, Catmull-Rom curves.
- `react` / `react-dom` (`^19.1.0`, MIT) - HUD and overlay UI.
- `zustand` (`^5.0.5`, MIT) - lightweight UI state store.
- Toolchain: Vite 7, TypeScript 5.9, Vitest 4, Playwright 1.66, `@gltf-transform/core` and `@gltf-transform/extensions` 4.2 (MIT), `sharp` (Apache-2.0), `pngjs` (MIT).
