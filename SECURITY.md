# Security policy

INSPIRA: The Living Lung is a static, client-side educational simulation. This policy covers the repository and the deployment at https://inspira-living-lung.vercel.app. It is a scope and reporting guide, not a claim that the project is free of vulnerabilities.

## What the app does and does not hold

- **No accounts, roles, or sessions.** There is no sign-in, cookie, token, or server-side state.
- **No backend or database.** The site is static files on Vercel. It makes no API calls, stores nothing in `localStorage` or `sessionStorage`, and sends no analytics or telemetry.
- **No user content or uploads.** All text, geometry, textures, and audio are fixed in the repository or generated locally in the browser.
- **No payments or personal data.** It does not ask for names, email addresses, health data, or any other input.
- **No third-party runtime requests.** Fonts, scripts, models, and images are served from the same origin. The only external links are ordinary documentation links in the README.

The simulation is a teaching model, not a medical device or clinical decision tool. See the educational disclaimer in the README and the model limitations in [docs/MODEL.md](docs/MODEL.md).

## Threat model and controls

| Surface | Assessment |
| --- | --- |
| Cross-site scripting | React escapes rendered text. The application source contains no `dangerouslySetInnerHTML`, `innerHTML`, `eval`, or `new Function`. There is no user-controlled text. A CSP allows scripts only from the same origin and blocks objects and framing. |
| Injection, auth bypass, IDOR | Not applicable: there is no server, database, query language, login, or role check. |
| Secrets | No runtime secrets are needed. `.env*` files are ignored except the commented `.env.example`. No credentials are committed. Vercel deployment credentials live in the local CLI store and are not part of the repository. |
| Network and CORS | The production alias sets `Access-Control-Allow-Origin: *` on static files, which is expected for public read-only assets; no credentials or private data exist to expose. The CSP restricts fetch, image, font, and script origins. |
| Third-party supply chain | Runtime dependencies are pinned in `bun.lock`; CI and Vercel install with `--frozen-lockfile`. Dependabot covers the `bun` and `github-actions` ecosystems. `bun audit --production` is part of CI. |
| Client-side integrity | A visitor can change their own local copy or call the QA bridge; this affects only their browser. No server trusts the client. |
| Denial of service | Rendering is local to the visitor's device and the site has no server-side resources to exhaust. Vercel's own platform limits are outside this repository. |
| Framing and clickjacking | `frame-ancestors 'none'` and `X-Frame-Options: DENY`. |
| Information leakage | No cookies, storage, analytics, or third-party embeds. Referrer policy is `strict-origin-when-cross-origin`. |

### QA bridge

The production bundle exposes `window.__INSPRIA__` so the Playwright suite and screenshot harness can drive the same Zustand actions used by the interface. It can change only in-page simulation state and read rendering information. It has no server authority and no access to sensitive data.

### Dependency status

On 2026-12-24, after upgrading the development toolchain:

- `bun audit --production`: no vulnerabilities found (7 packages checked).
- `bun audit`: no vulnerabilities found (197 packages checked).
- TypeScript `strict` is on; `tsc --noEmit` runs in CI.
- The lockfile is the only install source in CI and on Vercel. Dependabot is configured for weekly patch/minor updates with majors ignored and no auto-merge.

These results are a point-in-time check, not a permanent guarantee.

## Reporting

Please report a suspected vulnerability privately. Use the **Security** tab of the repository to open a private vulnerability report, or email **devtechedge@gmail.com** if private reporting is unavailable. Do not include secrets or personal data in a public issue. There is no bug bounty programme or guaranteed response time; reports are reviewed on a best-effort basis.

## Out of scope

- Vulnerabilities in GitHub, Vercel, or a visitor's browser that the project cannot fix.
- Attacks that require physical access to a visitor's device or control of their browser extensions.
- The accuracy or clinical suitability of the physiological model. That is an educational limitation, not a security issue.
- Social engineering, spam, or automated scanner output without a reproducible impact.
