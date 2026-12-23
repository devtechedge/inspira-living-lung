/**
 * Captures real runtime WebGL screenshots of the production build across all camera vantages,
 * optical modes, pathologies, FVC outputs, inspection placards, and mobile layouts.
 * Usage: node scripts/capture-visual-qa.mjs <outDir> [baseUrl]
 * Default baseUrl starts a local static server on dist/ so no dev server is needed.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

const OUT = path.resolve(process.argv[2] || 'qa/pass-1');
const EXTERNAL = process.argv[3] || '';
const DIST = path.resolve('dist');
const CHROME_PATH = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
fs.mkdirSync(OUT, { recursive: true });

const MIME = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.glb': 'model/gltf-binary', '.woff2': 'font/woff2', '.png': 'image/png' };
let server = null;
let origin = EXTERNAL;
if (!origin) {
  server = http.createServer((req, res) => {
    let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (rel === '/') rel = '/index.html';
    const f = path.resolve(DIST, '.' + rel);
    if (!f.startsWith(DIST) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${server.address().port}`;
}

const browser = await chromium.launch({
  executablePath: fs.existsSync(CHROME_PATH) ? CHROME_PATH : undefined,
  headless: true,
  args: ['--use-gl=angle', '--use-angle=default', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-webgpu'],
});

const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
const page = await context.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));

const run = (code) => page.evaluate((code) => {
  const api = window.__INSPRIA__;
  const fn = new Function('api', code);
  return fn(api);
}, code);

async function snap(name, settleMs = 1500) {
  await page.waitForTimeout(settleMs);
  await page.screenshot({ path: path.join(OUT, name) });
  console.log(`[capture] ${name}`);
}

await page.goto(origin + '/', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => Boolean(window.__INSPRIA__?.getState?.().ready), null, { timeout: 45000 });
await page.waitForTimeout(2500);

// 01 Overview healthy theatre
await snap('01_overview_theatre.png', 1800);

// 02 Bronchial macro preset
await page.locator('[data-camera="macro"]').click();
await snap('02_macro_bronchial.png', 2600);

// 03 Endobronchial flythrough: settle transition first, then pin exact positions
await page.locator('[data-camera="flythrough"]').click();
await page.waitForTimeout(1900);
await run('api.setFlyProgress(0.17)');
await snap('03_flythrough_mid.png', 380);
await run('api.setFlyProgress(0.46)');
await snap('03b_flythrough_branches.png', 380);
await page.getByTestId('btn-exit-flythrough').click();
await page.waitForTimeout(1700);

// 04 Acinus camera preset
await page.locator('[data-camera="acinus"]').click();
await snap('04_acinus_macro.png', 2600);

// 05 Subphrenic diaphragm view
await page.locator('[data-camera="subphrenic"]').click();
await snap('05_subphrenic_diaphragm.png', 2600);

// Back to overview
await page.locator('[data-camera="overview"]').click();
await page.waitForTimeout(2200);

// 06 Transillumination
await page.locator('[data-optic="transillumination"]').first().click();
await snap('06_optic_transillumination.png', 2000);

// 07 Fluorescence
await page.locator('[data-optic="fluorescence"]').first().click();
await snap('07_optic_fluorescence.png', 2000);

// 08 Solid bone ribs (ghost off) in Theatre
await page.locator('[data-optic="theatre"]').first().click();
await page.getByTestId('btn-ghost-ribs').click();
await snap('08_ribs_solid_bone.png', 2200);
await page.getByTestId('btn-ghost-ribs').click(); // back to ghost on

// 09 Bronchospasm in macro view (constricted bronchi)
await page.locator('[data-camera="macro"]').click();
await run('api.applyScenario("bronchospasm"); api.advanceSimSeconds(40)');
await snap('09_bronchospasm_constriction.png', 2600);

// 10 Pneumothorax collapse with right lung placard open, overview
await page.locator('[data-camera="overview"]').click();
await run('api.resetHealthy(); api.togglePneumothorax(true); api.advanceSimSeconds(40); api.openInspectionPlacard("lung_right")');
await snap('10_pneumothorax_placard.png', 2800);

// 11 Emphysema hyperinflation overview (close placard first)
await page.keyboard.press('Escape');
await run('api.applyScenario("emphysema"); api.advanceSimSeconds(60)');
await snap('11_emphysema_hyperinflation.png', 2000);

// 12 FVC healthy results on HUD
await run('api.resetHealthy(); api.advanceSimSeconds(20)');
await page.locator('[data-optic="theatre"]').first().click();
await run('api.runInstantFVC()');
await snap('12_fvc_results_ui.png', 7200);

// 13 Placard open on heart in overview
await run('api.openInspectionPlacard("heart")');
await snap('13_placard_heart.png', 1400);
await page.keyboard.press('Escape');

// 14 Mobile 390x844 healthy overview
const mctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const mp = await mctx.newPage();
await mp.goto(origin + '/', { waitUntil: 'domcontentloaded' });
await mp.waitForFunction(() => Boolean(window.__INSPRIA__?.getState?.().ready), null, { timeout: 45000 });
await mp.waitForTimeout(3000);
await mp.screenshot({ path: path.join(OUT, '14_mobile_overview.png') });
console.log('[capture] 14_mobile_overview.png');

await mp.locator('[data-mobile-tab]').nth(1).click();
await mp.waitForTimeout(800);
await mp.screenshot({ path: path.join(OUT, '15_mobile_sheet.png') });
console.log('[capture] 15_mobile_sheet.png');

fs.writeFileSync(path.join(OUT, 'capture-errors.json'), JSON.stringify({ consoleAndPageErrors: errors }, null, 2));
console.log(`[capture] console/page errors during capture: ${errors.length}`);

await mctx.close();
await context.close();
await browser.close();
if (server) server.close();
