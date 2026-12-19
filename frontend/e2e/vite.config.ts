import { defineConfig } from 'vite'
import app from '../vite.config'

const port = Number(process.env.E2E_BACKEND_PORT ?? 18080)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('临时后端端口无效')

export default defineConfig({
  ...app,
  server: {
    ...app.server,
    proxy: { '/api': 'http://127.0.0.1:' + port },
  },
})
