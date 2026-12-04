/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/vue" />

declare global {
  interface ImportMetaEnv {
    readonly VITE_API_BASE_URL?: string
    readonly VITE_HEALTH_URL?: string
  }
}

declare module 'vue-router' {
  interface RouteMeta {
    /** Only signed-in users can open the route. */
    requiresAuth?: boolean
    /** Only signed-out users can open the route (login, register). */
    guestOnly?: boolean
  }
}

export {}
