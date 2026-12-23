/**
 * Local AA-3D v2 style automated gate for the offline bundle in dist-aa3d/.
 * Serves dist-aa3d over a local static HTTP server and verifies structural and live-runtime rules
 * with WebGPU disabled. This is an unofficial local pre-flight check, not an official AA score.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { PNG } from 'pngjs';

const ROOT = process.cwd();
const DIST = path.join(ROOT, 'dist-aa3d');
const OUT_DIR = path.join(ROOT, 'qa');
const CHROME_PATH = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.svg': 'image/svg+xml',
};

const results = [];
function check(name, pass, detail) {
  results.push({ name, pass: Boolean(pass), detail });
  console.log(`${pass ? '  PASS' : '  FAIL'} ${name}${detail !== undefined ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`);
}

function walk(dir) {
  let bytes = 0;
  const files = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    const st = fs.lstatSync(p);
    if (st.isSymbolicLink()) {
      throw new Error(`Symlink found in bundle (forbidden): ${p}`);
    }
    if (ent.isDirectory()) {
      const sub = walk(p);
      bytes += sub.bytes;
      files.push(...sub.files);
    } else {
      bytes += st.size;
      files.push(p);
    }
  }
  return { bytes, files };
}

async function startServer() {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url || '/', 'http://127.0.0.1');
    let rel = decodeURIComponent(u.pathname);
    if (rel === '/' || rel === '') rel = '/index.html';
    const full = path.resolve(DIST, '.' + rel);
    if (!full.startsWith(DIST) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(full).pipe(res);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return { server, origin: `http://127.0.0.1:${port}` };
}

function analyzePng(buf) {
  const png = PNG.sync.read(buf);
  const n = png.width * png.height;
  let sum = 0;
  let sum2 = 0;
  let nonDark = 0;
  const sampleStride = 4 * 3;
  let samples = 0;
  for (let i = 0; i < png.data.length; i += sampleStride) {
    const r = png.data[i], g = png.data[i + 1], b = png.data[i + 2];
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    sum += lum;
    sum2 += lum * lum;
    if (lum > 35) nonDark++;
    samples++;
  }
  const mean = sum / samples;
  const variance = Math.max(0, sum2 / samples - mean * mean);
  return { meanLum: Number(mean.toFixed(2)), stdLum: Number(Math.sqrt(variance).toFixed(2)), litFraction: Number((nonDark / samples).toFixed(3)), pixels: n };
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  check('index.html exists at bundle root', fs.existsSync(path.join(DIST, 'index.html')), DIST);
  const tree = walk(DIST); // throws on symlinks
  check('No symlinks in bundle', true, `${tree.files.length} regular files`);
  const mib = tree.bytes / 1048576;
  check('Bundle size <= 500 MiB', mib <= 500, `${mib.toFixed(2)} MiB`);

  // Forbidden authoring / AI model / maker names in text-shipped files and GLB JSON metadata
  const forbidden = [/blender/i, /openai/i, /anthropic/i, /chatgpt/i, /gpt-[345]/i, /claude/i, /gemini/i, /deepseek/i, /kimi/i, /moonshot/i, /copilot/i, /workbuddy/i, /three\.js author/i];
  const badFiles = [];
  for (const f of tree.files) {
    const ext = path.extname(f).toLowerCase();
    if (['.js', '.css', '.html', '.json'].includes(ext)) {
      const txt = fs.readFileSync(f, 'utf8');
      for (const rx of forbidden) {
        if (rx.test(txt)) badFiles.push(`${path.basename(f)} matches ${rx}`);
      }
    }
  }
  check('Zero AI/tool/authoring-tool names in shipped code/markup', badFiles.length === 0, badFiles.slice(0, 5));

  const { server, origin } = await startServer();
  const browser = await chromium.launch({
    executablePath: fs.existsSync(CHROME_PATH) ? CHROME_PATH : undefined,
    headless: true,
    args: [
      '--disable-webgpu',
      '--disable-features=WebGPU',
      '--use-gl=angle',
      '--use-angle=default',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
      '--autoplay-policy=document-user-activation-required',
    ],
  });

  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  await context.addInitScript(() => {
    try {
      Object.defineProperty(navigator, 'gpu', { get: () => undefined, configurable: true });
    } catch {}
    window.__rafTimes = [];
    const origRaf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (cb) => origRaf((t) => {
      window.__rafTimes.push(performance.now());
      if (window.__rafTimes.length > 6000) window.__rafTimes.splice(0, 1000);
      return cb(t);
    });
    window.__audioContextsCreated = 0;
    const OrigAC = window.AudioContext || window.webkitAudioContext;
    if (OrigAC) {
      const WrappedAC = function (...args) {
        window.__audioContextsCreated += 1;
        return new OrigAC(...args);
      };
      WrappedAC.prototype = OrigAC.prototype;
      window.AudioContext = WrappedAC;
      window.webkitAudioContext = WrappedAC;
    }
  });

  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];
  const externalRequests = [];
  const shaderErrors = [];

  const page = await context.newPage();
  page.on('console', (msg) => {
    const txt = msg.text();
    if (/Shader Error|GL_INVALID_OPERATION|WebGL: INVALID/i.test(txt) || (msg.type() === 'error' && /THREE\.WebGLProgram/i.test(txt))) shaderErrors.push(txt.slice(0, 400));
    if (msg.type() === 'error') consoleErrors.push(txt.slice(0, 400));
  });
  page.on('pageerror', (err) => pageErrors.push(String(err).slice(0, 400)));
  page.on('request', (req) => {
    const u = req.url();
    if (!u.startsWith(origin) && !u.startsWith('data:') && !u.startsWith('blob:')) externalRequests.push(u);
  });
  page.on('requestfailed', (req) => failedRequests.push(`${req.url()} ${req.failure()?.errorText || ''}`));
  page.on('response', (res) => {
    if (res.status() >= 400) failedRequests.push(`${res.status()} ${res.url()}`);
  });

  const tNav = Date.now();
  await page.goto(`${origin}/`, { waitUntil: 'domcontentloaded' });

  // Early visibility check: loading overlay or canvas must appear promptly
  await page.waitForSelector('canvas, [data-testid="loading-overlay"]', { timeout: 15000 });
  const loadingSeenEarly = await page.locator('[data-testid="loading-overlay"]').count() > 0 || await page.locator('canvas').count() > 0;
  check('Visible loading overlay/canvas on initial load', loadingSeenEarly, `${Date.now() - tNav} ms after navigation`);

  // No fullscreen or dialog/modal open on load
  const initialChrome = await page.evaluate(() => ({
    fullscreen: Boolean(document.fullscreenElement),
    modalOpen: Boolean(document.querySelector('.help-modal, dialog[open]')),
    audioContextsCreated: window.__audioContextsCreated || 0,
  }));
  check('No fullscreen or help dialog auto-opened on load', !initialChrome.fullscreen && !initialChrome.modalOpen, initialChrome);
  check('AudioContext not created before first user gesture (silent by default)', initialChrome.audioContextsCreated === 0, initialChrome.audioContextsCreated);

  await page.waitForFunction(() => window.__SCENE_STATE__ && window.__SCENE_STATE__.ready === true && window.__SCENE_STATE__.frames >= 1, null, { timeout: 30000 });
  const firstFrameMs = await page.evaluate(() => {
    const w = window;
    if (!w.__firstFramePerf) {
      w.__firstFramePerf = performance.now();
    }
    return w.__firstFramePerf;
  });
  // Measure first-frame wall time relative to navigation start
  const firstFrameWallMs = await page.evaluate(() => {
    const nav = performance.getEntriesByType('navigation')[0];
    return performance.now() - (nav ? nav.startTime : 0);
  });
  const rendererInfo = await page.evaluate(() => window.__INSPRIA__?.getRendererInfo?.());
  check('First frame < 30 s (WebGPU disabled)', firstFrameWallMs < 30000, { firstFrameWallMs: Math.round(firstFrameWallMs), rendererInfo, navWaitMs: Date.now() - tNav });

  // Measure window between 3s and 13s after first frame
  const firstFrameEpoch = await page.evaluate(() => performance.now());
  await page.waitForTimeout(3000);
  const s3 = await page.evaluate(() => ({
    now: performance.now(),
    state: { frames: window.__SCENE_STATE__.frames, elapsedSeconds: window.__SCENE_STATE__.elapsedSeconds },
  }));
  const shot3 = await page.locator('canvas').first().screenshot();
  fs.writeFileSync(path.join(OUT_DIR, 'gate-3s.png'), shot3);
  const stats3 = analyzePng(shot3);

  // Verify resizing does not break canvas between 3s and 13s (do a quick resize round-trip inside window but mostly leave stable)
  await page.waitForTimeout(10000);
  const s13 = await page.evaluate(() => {
      const raf = window.__rafTimes || [];
      let maxPause = 0, maxWindowPause = 0;
      const tEnd = performance.now();
      for (let i = 1; i < raf.length; i++) {
        const d = raf[i] - raf[i - 1];
        maxPause = Math.max(maxPause, d);
        if (raf[i] >= tEnd - 10200 && raf[i - 1] >= tEnd - 10400) maxWindowPause = Math.max(maxWindowPause, d);
      }
      return {
        now: performance.now(),
        state: { frames: window.__SCENE_STATE__.frames, elapsedSeconds: window.__SCENE_STATE__.elapsedSeconds },
        rafCount: raf.length,
        maxRafPauseMs: maxPause,
        maxWindowRafPauseMs: maxWindowPause,
      };
  });
  const shot13 = await page.locator('canvas').first().screenshot();
  fs.writeFileSync(path.join(OUT_DIR, 'gate-13s.png'), shot13);
  const stats13 = analyzePng(shot13);

  const framesDelta = s13.state.frames - s3.state.frames;
  const elapsedDelta = s13.state.elapsedSeconds - s3.state.elapsedSeconds;
  check('Scene reports rising frame count and running time (3s -> 13s)', framesDelta > 0 && elapsedDelta > 5, { frames3: s3.state.frames, frames13: s13.state.frames, framesDelta, elapsedDelta: Number(elapsedDelta.toFixed(2)) });
  check('>= 100 frames rendered between 3 s and 13 s', framesDelta >= 100, { framesDelta, approxFps: Number((framesDelta / ((s13.now - s3.now) / 1000)).toFixed(1)) });
  check('Max rAF pause < 5 s (3–13 s window)', s13.maxWindowRafPauseMs < 5000, { windowMaxMs: Math.round(s13.maxWindowRafPauseMs), startupMaxMs: Math.round(s13.maxRafPauseMs) });
  check('Canvas non-blank at 3 s', stats3.stdLum > 6 && stats3.litFraction > 0.05, stats3);
  check('Canvas non-blank at 13 s', stats13.stdLum > 6 && stats13.litFraction > 0.05, stats13);

  // Audio remains locked/silent until user gesture, unlocks cleanly after gesture
  const preGestureAudio = await page.evaluate(() => window.__INSPRIA__?.getState?.().audioStatus);
  await page.mouse.click(960, 540);
  await page.waitForTimeout(500);
  const postGestureAudio = await page.evaluate(() => ({
    acCreated: window.__audioContextsCreated || 0,
    status: window.__INSPRIA__?.getState?.().audioStatus,
  }));
  check('Silent before gesture, Web Audio unlocks on gesture', preGestureAudio === 'locked' && postGestureAudio.acCreated > 0, { preGestureAudio, postGestureAudio });

  // Resize safety
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.waitForTimeout(600);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.waitForTimeout(600);
  const afterResize = await page.evaluate(() => {
    const c = document.querySelector('canvas');
    return { w: c?.width || 0, h: c?.height || 0, frames: window.__SCENE_STATE__.frames };
  });
  check('Resize-safe canvas backing store updates', afterResize.w > 800 && afterResize.h >= 700, afterResize);

  // Visible text check for forbidden names
  const bodyText = await page.evaluate(() => document.body.innerText.toLowerCase());
  const visibleForbidden = ['blender', 'openai', 'anthropic', 'claude', 'chatgpt', 'kimi', 'moonshot', 'gemini', 'workbuddy', 'copilot'].filter((w) => bodyText.includes(w));
  check('No AI/model/authoring-tool names in visible page text', visibleForbidden.length === 0, visibleForbidden);

  check('Zero console errors', consoleErrors.length === 0, consoleErrors.slice(0, 6));
  check('Zero uncaught page errors', pageErrors.length === 0, pageErrors.slice(0, 6));
  check('Zero failed HTTP requests', failedRequests.length === 0, failedRequests.slice(0, 6));
  check('Zero external network requests (fully self-contained)', externalRequests.length === 0, externalRequests.slice(0, 6));
  check('Zero WebGL shader compile/validation errors', shaderErrors.length === 0, shaderErrors.slice(0, 4));

  await browser.close();
  server.close();

  const failed = results.filter((r) => !r.pass);
  const report = { timestamp: new Date().toISOString(), origin, passed: failed.length === 0, checks: results, consoleErrors, pageErrors, rendererInfo };
  fs.writeFileSync(path.join(OUT_DIR, 'aa3d-gate-report.json'), JSON.stringify(report, null, 2));
  console.log(`\n[aa3d-gate] ${results.length - failed.length}/${results.length} checks passed. Report: qa/aa3d-gate-report.json`);
  if (failed.length) process.exit(1);
}

main().catch((err) => {
  console.error('[aa3d-gate] fatal:', err);
  process.exit(2);
});
