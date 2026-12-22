import { test, expect, type Page } from '@playwright/test';

async function waitReady(page: Page) {
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__INSPRIA__?.getState?.().ready), null, { timeout: 45000 });
  await expect(page.locator('[data-testid="loading-overlay"]')).toHaveCount(0);
}

const getState = (page: Page) => page.evaluate(() => (window as any).__INSPRIA__.getState());

async function applyScenario(page: Page, scenario: string, seconds: number) {
  await page.evaluate(({ scenario, seconds }) => {
    const api = (window as any).__INSPRIA__;
    api.applyScenario(scenario);
    api.advanceSimSeconds(seconds);
  }, { scenario, seconds });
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
    const st = await getState(page);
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
    const st2 = await getState(page);
    expect(st2.frames).toBeGreaterThanOrEqual(f0 + 3);
    expect(errors).toEqual([]);
  });

  test('runs FVC maneuver and reports plausible healthy FEV1, FVC, and ratio', async ({ page }) => {
    const errors = watchErrors(page);
    await waitReady(page);
    await page.getByTestId('btn-fvc').click();
    // Deterministically complete the maneuver on the live ODE integrator for test speed
    const summary = await page.evaluate(() => (window as any).__INSPRIA__.runInstantFVC());
    expect(summary.lastFvc).toBeGreaterThan(3.2);
    expect(summary.lastFvc).toBeLessThan(6.4);
    expect(summary.lastRatio).toBeGreaterThan(0.72);
    expect(summary.lastRatio).toBeLessThan(0.90);
    await expect(page.getByTestId('res-ratio')).not.toHaveText('—');
    expect(errors).toEqual([]);
  });

  test('bronchospasm drops FEV1/FVC and bronchodilator rescue reverses obstruction', async ({ page }) => {
    await waitReady(page);
    await applyScenario(page, 'bronchospasm', 45);
    const acute = await page.evaluate(() => (window as any).__INSPRIA__.runInstantFVC());
    expect(acute.lastRatio).toBeLessThan(0.70);

    await page.evaluate(() => {
      const api = (window as any).__INSPRIA__;
      api.administerBronchodilator();
      api.advanceSimSeconds(45);
    });
    const relieved = await page.evaluate(() => (window as any).__INSPRIA__.runInstantFVC());
    expect(relieved.lastRatio).toBeGreaterThan(acute.lastRatio + 0.06);
  });

  test('fibrosis shows restrictive pattern (preserved/high ratio, reduced FVC)', async ({ page }) => {
    await waitReady(page);
    const healthyFvc = await page.evaluate(() => (window as any).__INSPRIA__.runInstantFVC().lastFvc);
    await applyScenario(page, 'fibrosis', 40);
    const fib = await page.evaluate(() => (window as any).__INSPRIA__.runInstantFVC());
    expect(fib.lastRatio).toBeGreaterThan(0.88);
    expect(fib.lastFvc).toBeLessThan(healthyFvc * 0.8);
  });

  test('pneumothorax and chest drain recovery update oxygenation and pleural state', async ({ page }) => {
    await waitReady(page);
    await page.evaluate(() => {
      const api = (window as any).__INSPRIA__;
      api.togglePneumothorax(true);
      api.advanceSimSeconds(35);
    });
    const ptx = await getState(page);
    expect(ptx.summary.spo2).toBeLessThan(95);

    await page.getByTestId('btn-chest-drain').click();
    await page.evaluate(() => (window as any).__INSPRIA__.advanceSimSeconds(60));
    const drained = await getState(page);
    expect(drained.summary.spo2).toBeGreaterThan(ptx.summary.spo2 + 1.5);
  });

  test('altitude scenario produces hypoxemia', async ({ page }) => {
    await waitReady(page);
    await applyScenario(page, 'altitude', 45);
    const alt = await getState(page);
    expect(alt.summary.spo2).toBeLessThan(91);
  });

  test('camera presets, optical modes, keyboard shortcuts, placard, and audio gesture unlock', async ({ page }) => {
    const errors = watchErrors(page);
    await waitReady(page);

    for (const preset of ['macro', 'acinus', 'subphrenic', 'overview']) {
      await page.locator(`[data-camera="${preset}"]`).click();
      await expect.poll(async () => (await getState(page)).cameraPreset).toBe(preset);
    }
    await page.locator('[data-camera="flythrough"]').click();
    await expect.poll(async () => (await getState(page)).cameraPreset).toBe('flythrough');
    await expect(page.getByTestId('flythrough-panel')).toBeVisible();
    await page.getByTestId('btn-exit-flythrough').click();
    await expect.poll(async () => (await getState(page)).cameraPreset).not.toBe('flythrough');

    for (const mode of ['transillumination', 'fluorescence', 'theatre']) {
      await page.locator(`[data-optic="${mode}"]`).first().click();
      await expect.poll(async () => (await getState(page)).opticalMode).toBe(mode);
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
    await page.evaluate(() => (window as any).__INSPRIA__.openInspectionPlacard('acinus'));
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

test.describe('INSPIRA social metadata and static controls', () => {
  test('exposes canonical, Open Graph and Twitter metadata plus discovery files', async ({ page, request }) => {
    await page.goto('/');

    await expect(page).toHaveTitle('INSPIRA: The Living Lung | Interactive 3D Respiration');
    await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /12-generation airway tree/);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://inspira-living-lung.vercel.app/');
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute('content', 'INSPIRA: The Living Lung');
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', 'https://inspira-living-lung.vercel.app/social-preview.png');
    await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute('content', 'summary_large_image');
    await expect(page.locator('link[rel="icon"]')).toHaveAttribute('href', '/favicon.svg');
    await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute('href', '/apple-touch-icon.png');

    const social = await request.get('/social-preview.png');
    expect(social.status()).toBe(200);
    expect(social.headers()['content-type']).toContain('image/png');
    const socialBytes = (await social.body()).length;
    expect(socialBytes).toBeGreaterThan(50_000);
    expect(socialBytes).toBeLessThan(1_000_000);

    const favicon = await request.get('/favicon.svg');
    expect(favicon.status()).toBe(200);
    expect(favicon.headers()['content-type']).toContain('image/svg+xml');
    expect(await favicon.text()).toContain('<svg');

    const robots = await request.get('/robots.txt');
    expect(robots.status()).toBe(200);
    expect(await robots.text()).toContain('Sitemap: https://inspira-living-lung.vercel.app/sitemap.xml');

    const sitemap = await request.get('/sitemap.xml');
    expect(sitemap.status()).toBe(200);
    expect(await sitemap.text()).toContain('https://inspira-living-lung.vercel.app/');
  });
});
