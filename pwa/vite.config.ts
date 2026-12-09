/// <reference types="vitest/config" />
import { fileURLToPath, URL } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { defineConfig, loadEnv } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import { contentSecurityPolicy } from './build/contentSecurityPolicy'

// The web app is served by Laravel under /app/ (see routes/web.php), next
// to the API, so requests stay on the same origin and need no CORS.
const BASE = '/app/'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const apiProxy = env.VITE_API_PROXY || 'http://127.0.0.1:8000'

  return {
    base: BASE,
    plugins: [
      vue(),
      // The same defaults as src/lib/http.ts and src/lib/connectivity.ts.
      contentSecurityPolicy([env.VITE_API_BASE_URL ?? '/api/v1', env.VITE_HEALTH_URL ?? '/up']),
      // Only for the service worker, which keeps the app working without
      // signal. There is no web app manifest, so browsers don't offer to
      // install the app: Montana will have its own iOS and Android apps.
      VitePWA({
        // Never reload the page by surprise while someone is filling a form
        // at the field: the app asks before switching to a new version.
        registerType: 'prompt',
        injectRegister: false,
        manifest: false,
        workbox: {
          // Precache the whole app shell so it opens instantly, with or
          // without signal. API data is cached by the app itself (IndexedDB).
          globPatterns: ['**/*.{js,css,html,svg,png}'],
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
      include: ['src/**/*.spec.ts', 'build/**/*.spec.ts'],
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
