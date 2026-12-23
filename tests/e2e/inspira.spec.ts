import { test, expect, type Page } from '@playwright/test';

async function waitReady(page: Page) {
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__INSPRIA__?.getState?.().ready), null, { timeout: 45000 });
  await expect(page.locator('[data-testid="loading-overlay"]')).toHaveCount(0);
}

async function qa<T = any>(page: Page, expr: string, arg?: unknown): Promise<T> {
  return page.evaluate(({ code, a }) => {
    const body = code.includes(';') ? code : `return (${code});`;
    const fn = new Function('a', `const api = window.__INSPRIA__; ${body}`);
    return fn(a);
  }, { code: expr, a: arg }) as Promise<T>;
}

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  return errors;
}

test.describe('INSPIRA live cardiorespiratory specimen', () => {
  test('boots live 3D scene with healthy baseline, rising frame counter, and silent-by-default audio', async ({ page }) => {
    const errors = watchErrors(page);
    await waitReady(page);
    const st = await qa(page, 'api.getState()');
    expect(st.summary.spo2).toBeGreaterThan(93);
    expect(st.summary.spo2).toBeLessThan(100.5);
    expect(st.summary.heartRate).toBeGreaterThan(55);
    expect(st.summary.heartRate).toBeLessThan(90);
    expect(st.summary.tidalVolumeMl).toBeGreaterThan(280);
    expect(st.summary.tidalVolumeMl).toBeLessThan(850);
    expect(st.audioStatus).toBe('locked');

    const f0 = st.frames;
    // On CPU software rasterizers (e.g. Linux CI SwiftShader) frame rate is a few FPS,
    // so assert monotonic frame liveness rather than a hardware-GPU frame rate floor.
    await page.waitForFunction(
      (prev) => (window as any).__INSPRIA__.getState().frames >= prev + 3,
      f0,
      { timeout: 30000 },
    );
    const st2 = await qa(page, 'api.getState()');
    expect(st2.frames).toBeGreaterThanOrEqual(f0 + 3);
    expect(errors).toEqual([]);
  });

  test('runs FVC maneuver and reports plausible healthy FEV1, FVC, and ratio', async ({ page }) => {
    const errors = watchErrors(page);
    await waitReady(page);
    await page.getByTestId('btn-fvc').click();
    // Deterministically complete the maneuver on the live ODE integrator for test speed
    const summary = await qa(page, 'api.runInstantFVC()');
    expect(summary.lastFvc).toBeGreaterThan(3.2);
    expect(summary.lastFvc).toBeLessThan(6.4);
    expect(summary.lastRatio).toBeGreaterThan(0.72);
    expect(summary.lastRatio).toBeLessThan(0.90);
    await expect(page.getByTestId('res-ratio')).not.toHaveText('—');
    expect(errors).toEqual([]);
  });

  test('bronchospasm drops FEV1/FVC and bronchodilator rescue reverses obstruction', async ({ page }) => {
    await waitReady(page);
    await qa(page, 'api.applyScenario("bronchospasm"); api.advanceSimSeconds(45)');
    const acute = await qa(page, 'api.runInstantFVC()');
    expect(acute.lastRatio).toBeLessThan(0.70);

    await qa(page, 'api.administerBronchodilator(); api.advanceSimSeconds(45)');
    const relieved = await qa(page, 'api.runInstantFVC()');
    expect(relieved.lastRatio).toBeGreaterThan(acute.lastRatio + 0.06);
  });

  test('fibrosis shows restrictive pattern (preserved/high ratio, reduced FVC)', async ({ page }) => {
    await waitReady(page);
    const healthyFvc = await qa(page, 'api.runInstantFVC().lastFvc');
    await qa(page, 'api.applyScenario("fibrosis"); api.advanceSimSeconds(40)');
    const fib = await qa(page, 'api.runInstantFVC()');
    expect(fib.lastRatio).toBeGreaterThan(0.88);
    expect(fib.lastFvc).toBeLessThan(healthyFvc * 0.8);
  });

  test('pneumothorax and chest drain recovery update oxygenation and pleural state', async ({ page }) => {
    await waitReady(page);
    await qa(page, 'api.togglePneumothorax(true); api.advanceSimSeconds(35)');
    const ptx = await qa(page, 'api.getState().summary');
    expect(ptx.spo2).toBeLessThan(95);

    await page.getByTestId('btn-chest-drain').click();
    await qa(page, 'api.advanceSimSeconds(60)');
    const drained = await qa(page, 'api.getState().summary');
    expect(drained.spo2).toBeGreaterThan(ptx.spo2 + 1.5);
  });

  test('altitude scenario produces hypoxemia', async ({ page }) => {
    await waitReady(page);
    await qa(page, 'api.applyScenario("altitude"); api.advanceSimSeconds(45)');
    const alt = await qa(page, 'api.getState().summary');
    expect(alt.spo2).toBeLessThan(91);
  });

  test('camera presets, optical modes, keyboard shortcuts, placard, and audio gesture unlock', async ({ page }) => {
    const errors = watchErrors(page);
    await waitReady(page);

    for (const preset of ['macro', 'acinus', 'subphrenic', 'overview']) {
      await page.locator(`[data-camera="${preset}"]`).click();
      await expect.poll(async () => (await qa(page, 'api.getState().cameraPreset'))).toBe(preset);
    }
    await page.locator('[data-camera="flythrough"]').click();
    await expect.poll(async () => (await qa(page, 'api.getState().cameraPreset'))).toBe('flythrough');
    await expect(page.getByTestId('flythrough-panel')).toBeVisible();
    await page.getByTestId('btn-exit-flythrough').click();
    await expect.poll(async () => (await qa(page, 'api.getState().cameraPreset'))).not.toBe('flythrough');

    for (const mode of ['transillumination', 'fluorescence', 'theatre']) {
      await page.locator(`[data-optic="${mode}"]`).first().click();
      await expect.poll(async () => (await qa(page, 'api.getState().opticalMode'))).toBe(mode);
    }

    // Audio unlock on genuine pointer gesture + mute keyboard shortcut
    await page.mouse.click(640, 420);
    await page.waitForTimeout(400);
    await page.keyboard.press('m');
    // Help modal via '?' and close via Escape
    await page.keyboard.press('?');
    await expect(page.getByRole('dialog', { name: /Controls and physiological guide/i })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: /Controls and physiological guide/i })).toHaveCount(0);

    // Placard open & Escape dismiss
    await qa(page, 'api.openInspectionPlacard("acinus")');
    await expect(page.locator('.placard-card')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.placard-card')).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  test('mobile viewport (390x844) exposes bottom tabs, sheets, and has no horizontal overflow', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    const errors = watchErrors(page);
    await waitReady(page);

    await expect(page.locator('.mobile-tabbar')).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);

    // Open each mobile tab sheet
    const tabs = page.locator('[data-mobile-tab]');
    const count = await tabs.count();
    expect(count).toBeGreaterThanOrEqual(3);
    for (let i = 0; i < count; i++) {
      await tabs.nth(i).click();
      await expect(page.locator('.mobile-sheet')).toBeVisible();
    }
    expect(errors).toEqual([]);
    await context.close();
  });
});
