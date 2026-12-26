import { defineConfig } from '@playwright/test'

const port = Number(process.env.E2E_FRONTEND_PORT ?? 5183)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('临时前端端口无效')
const baseURL = 'http://127.0.0.1:' + port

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
    command: `npm run dev -- --config e2e/vite.config.ts --port ${port} --strictPort`,
    url: baseURL,
  },
})
