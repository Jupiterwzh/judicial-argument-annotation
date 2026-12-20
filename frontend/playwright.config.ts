import { defineConfig } from '@playwright/test'

const baseURL = 'http://127.0.0.1:5183'

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.e2e.ts',
  workers: 1,
  use: {
    baseURL,
    channel: process.platform === 'win32' ? 'msedge' : undefined,
    viewport: { width: 1440, height: 900 },
    screenshot: 'only-on-failure',
  },
  grepInvert: process.env.E2E_EXTENSION ? undefined : /@extension/,
  webServer: {
    command: 'npm run dev -- --config e2e/vite.config.ts --port 5183 --strictPort',
    url: baseURL,
  },
})
