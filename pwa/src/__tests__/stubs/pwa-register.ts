// Stand-in for vite-plugin-pwa's `virtual:pwa-register/vue` in tests
// (aliased in vite.config.ts). Tests drive the refs directly.
import { ref } from 'vue'
import { vi } from 'vitest'

export const needRefresh = ref(false)
export const offlineReady = ref(false)
export const updateServiceWorker = vi.fn<(reloadPage?: boolean) => Promise<void>>(async () => {})
export const registration = { update: vi.fn(async () => {}) }

type Registration = typeof registration

interface Options {
  onRegisteredSW?: (swUrl: string, registration: Registration | undefined) => void
}

export function useRegisterSW(options: Options = {}) {
  options.onRegisteredSW?.('/app/sw.js', registration)

  return { needRefresh, offlineReady, updateServiceWorker }
}

export function resetPwaRegister(): void {
  needRefresh.value = false
  offlineReady.value = false
  updateServiceWorker.mockClear()
  registration.update.mockClear()
}
