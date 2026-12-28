import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  base: process.env.NODE_ENV === 'production' ? '/static/dist/' : '/',
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'bundle-size-limit',
      generateBundle(_, bundle) {
        for (const asset of Object.values(bundle)) {
          if (asset.type !== 'chunk' || asset.name === 'vendor-anime4k') continue
          const limit = asset.name === 'vendor-hls' ? 700 : 280
          if (Buffer.byteLength(asset.code) > limit * 1024)
            this.error(`${asset.name} exceeds ${limit} KiB`)
        }
      },
    },
  ],
  resolve: {
    alias: {
      '@': path.resolve(rootDir, './src'),
    },
  },
  server: {
    port: 5173,
    host: '127.0.0.1',
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:5000',
        changeOrigin: true,
      },
      '/cache': {
        target: 'http://127.0.0.1:5000',
        changeOrigin: true,
      },
      '/static': {
        target: 'http://127.0.0.1:5000',
        changeOrigin: true,
      },
      // OAuth-маршруты бэкенда (вход/выход/callback) — иначе в dev их перехватывает SPA
      '^/(login|logout|auth/callback)': {
        target: 'http://127.0.0.1:5000',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: '../static/dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/hls.js')) return 'vendor-hls'
          if (id.includes('node_modules/anime4k-webgpu')) return 'vendor-anime4k'
          if (
            id.includes('node_modules/react/') ||
            id.includes('node_modules/react-dom/')
          ) {
            return 'vendor-react'
          }
          return undefined
        },
      },
    },
  },
})
