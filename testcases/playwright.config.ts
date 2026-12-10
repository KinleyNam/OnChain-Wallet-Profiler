import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const baseURL = 'http://127.0.0.1:4177';

export default defineConfig({
  testMatch: ['UserAcceptanceTest.ts', 'FunctionalTest.ts'],
  outputDir: '../test-results/browser',
  use: { baseURL, browserName: 'chromium', reducedMotion: 'reduce', trace: 'retain-on-failure' },
  webServer: {
    command: 'npm exec vite -- --host 127.0.0.1 --port 4177 --strictPort',
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    url: baseURL,
    env: { VITE_API_BASE_URL: '' },
  },
});
