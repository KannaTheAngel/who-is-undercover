import { defineConfig } from 'vite'

const backend = 'http://localhost:8787'
const proxy = {
  '/api': { target: backend, changeOrigin: false },
  '/ws': { target: 'ws://localhost:8787', ws: true, changeOrigin: false },
}

export default defineConfig({
  server: {
    proxy,
  },
  preview: {
    proxy,
  },
})
