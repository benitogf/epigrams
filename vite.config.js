import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import path from 'path'

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      filename: 'service.worker.js',
      workbox: {
        globPatterns: ['**/*.{js,css,html,png,jpg,gif,svg,eot,ttf,woff,woff2}'],
        globIgnores: ['**/index.html'],
        navigateFallback: null,
        skipWaiting: true,
        clientsClaim: false,
        importScripts: ['./update-shell.js'],
        runtimeCaching: [
          {
            urlPattern: ({ request }) => request.mode === 'navigate',
            handler: 'NetworkFirst',
            options: {
              cacheName: 'epigrams-pages',
              plugins: [{ requestWillFetch: async ({ request }) => new Request(request, { cache: 'reload' }) }],
            },
          },
          {
            urlPattern: /^https:\/\/benitogf\.github\.io\/epigrams\/.*/i,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'epigrams-cache',
              expiration: {
                maxEntries: 100,
                maxAgeSeconds: 60 * 60 * 24 * 30,
              },
            },
          },
        ],
      },
      manifest: false,
    }),
  ],
  base: './',
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  build: {
    outDir: 'docs',
    rollupOptions: {
      input: {
        main: path.resolve(__dirname, 'index.html'),
      },
    },
  },
  server: {
    port: 5173,
  },
})
