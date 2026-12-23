# Deployment

INSPIRA is a static Vite site with no server functions, database, or runtime environment variables. Production is hosted on Vercel at **https://inspira-living-lung.vercel.app**.

## Vercel project

- Project: `inspira-living-lung` (team `devtechedge1`), linked to `devtechedge/inspira-living-lung`, production branch `main`.
- Framework preset: Vite. Root directory: repository root. Output directory: `dist`.
- Install command: `bun install --frozen-lockfile`. Build command: `bun run --bun build`.
- `vercel.json` is the source of truth for these commands and for response headers. Keep the project settings aligned when changing it.
- Automatic deployments for pushes to `main` are on. A manual production deploy is `vercel --prod --yes` from the repository root.

## Output layout and caching

- `index.html` is served with `Cache-Control: public, max-age=0, must-revalidate`.
- Vite emits hashed JS, CSS, and font files under `/static/`; that path is served with `public, max-age=31536000, immutable`.
- Runtime model assets stay under `/assets/`: five GLBs and `manifest.json`. They are not content-hashed, so they remain revalidated on every request.
- There is no client-side router. The catch-all rewrite was removed so missing `/assets/*` and `/static/*` URLs return a real 404 instead of HTML with status 200. The app only uses `/`.

## Security headers

`vercel.json` applies these headers to every route:

- `Content-Security-Policy`: same-origin scripts and fonts, a `data:` allowance for Vite-inlined font subsets, local images plus `data:` and `blob:` for Three.js textures, same-origin `connect-src` with `blob:`, no frames, no objects, no inline scripts, and `upgrade-insecure-requests`.
- `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`.
- `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()`.
- `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Resource-Policy: same-origin`.
- Vercel adds `Strict-Transport-Security` on the production alias.

The app uses inline `style` attributes for dynamic meter widths, so `style-src` keeps `'unsafe-inline'`; no inline script or `eval` is allowed. If a future change needs another origin in the CSP, update the policy and the live header check together.

## Post-deploy checklist

1. Confirm the production alias answers `200` with the canonical, Open Graph, and Twitter metadata in the HTML head.
2. Inspect headers on `/` and on a hashed `/static/*.js` file: CSP and baseline security headers on both; immutable cache only on `/static/*`; revalidated cache on index and `/assets/*.glb`; `404` on a missing `/assets/does-not-exist.js`.
3. Run the Playwright suite against the alias:

   ```powershell
   $env:E2E_BASE_URL = "https://inspira-living-lung.vercel.app"
   bun run --bun test:e2e
   ```

4. Run a live WebGL smoke at `1920x1080` and check for console errors, page errors, failed requests, and external requests.
5. Confirm `https://inspira-living-lung.vercel.app/social-preview.png` is byte-identical to `docs/screenshots/social-preview.png` and `public/social-preview.png`.
6. Upload the same PNG under GitHub Settings > General > Social preview. There is no API for that upload; the file is committed for a manual upload.

The GitHub social preview is separate from `og:image`: GitHub's card uses the uploaded image, while other unfurlers read `og:image` from the page.
