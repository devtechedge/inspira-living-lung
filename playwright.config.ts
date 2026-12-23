import { existsSync } from 'node:fs';
import { defineConfig } from '@playwright/test';

const EXTERNAL_URL = process.env.E2E_BASE_URL;
const WINDOWS_CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const executablePath = process.env.CHROME_PATH || (process.platform === 'win32' && existsSync(WINDOWS_CHROME) ? WINDOWS_CHROME : undefined);

const gpuArgs = process.platform === 'win32'
  ? ['--use-gl=angle', '--use-angle=default', '--enable-unsafe-swiftshader', '--disable-webgpu', '--ignore-gpu-blocklist']
  : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-webgpu', '--ignore-gpu-blocklist', '--no-sandbox'];

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 120000,
  expect: {
    timeout: 30000,
  },
  fullyParallel: false,
  workers: 1,
  reporter: [['list'], ['html', { outputFolder: 'playwright-report', open: 'never' }]],
  use: {
    baseURL: EXTERNAL_URL || 'http://127.0.0.1:4173',
    viewport: { width: 1600, height: 1000 },
    headless: true,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: {
      ...(executablePath ? { executablePath } : {}),
      args: gpuArgs,
    },
  },
  webServer: EXTERNAL_URL
    ? undefined
    : {
        command: process.platform === 'win32' ? 'bun run --bun vite preview --port 4173 --strictPort' : 'npm run preview',
        url: 'http://127.0.0.1:4173',
        reuseExistingServer: false,
        timeout: 60000,
      },
});
