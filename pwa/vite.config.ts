/// <reference types="vitest/config" />
import { fileURLToPath, URL } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { defineConfig, loadEnv } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// The PWA is served by Laravel under /app/ (see routes/web.php), next to
// the API, so requests stay on the same origin and need no CORS.
const BASE = '/app/'
const THEME_COLOR = '#0b6e4f'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const apiProxy = env.VITE_API_PROXY || 'http://127.0.0.1:8000'

  return {
    base: BASE,
    plugins: [
      vue(),
      VitePWA({
        // Never reload the page by surprise while someone is filling a form
        // at the field: the app asks before switching to a new version.
        registerType: 'prompt',
        injectRegister: false,
        manifest: {
          name: 'Montana',
          short_name: 'Montana',
          description: 'Ligas de flag football: equipos, ligas y torneos.',
          lang: 'es-MX',
          start_url: BASE,
          scope: BASE,
          display: 'standalone',
          orientation: 'portrait',
          theme_color: THEME_COLOR,
          background_color: '#ffffff',
          icons: [
            { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
            { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
            {
              src: 'icon-maskable-512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          // Precache the whole app shell so it opens instantly, with or
          // without signal. API data is cached by the app itself (IndexedDB).
          globPatterns: ['**/*.{js,css,html,svg,png,webmanifest}'],
          navigateFallback: 'index.html',
          navigateFallbackAllowlist: [/^\/app\//],
          cleanupOutdatedCaches: true,
        },
      }),
    ],
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
    server: {
      proxy: {
        '/api': { target: apiProxy, changeOrigin: true },
        '/up': { target: apiProxy, changeOrigin: true },
      },
    },
    build: {
      outDir: '../public/app',
      emptyOutDir: true,
      target: 'es2022',
    },
    test: {
      environment: 'happy-dom',
      setupFiles: ['./src/__tests__/setup.ts'],
      include: ['src/**/*.spec.ts'],
      alias: {
        'virtual:pwa-register/vue': fileURLToPath(
          new URL('./src/__tests__/stubs/pwa-register.ts', import.meta.url),
        ),
      },
      restoreMocks: true,
      unstubGlobals: true,
      coverage: {
        provider: 'v8',
        include: ['src/**/*.{ts,vue}'],
        exclude: ['src/main.ts', 'src/env.d.ts', 'src/__tests__/**'],
        thresholds: { lines: 80, functions: 80, branches: 80, statements: 80 },
      },
    },
  }
})
