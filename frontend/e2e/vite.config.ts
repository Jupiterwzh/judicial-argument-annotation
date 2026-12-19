import { defineConfig } from 'vite'
import app from '../vite.config'

export default defineConfig({
  ...app,
  server: {
    ...app.server,
    proxy: { '/api': 'http://127.0.0.1:18080' },
  },
})
