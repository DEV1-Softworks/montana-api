import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory } from 'vue-router'
import { forgetDroppedPlayer } from '@/api/teams'
import App from '@/App.vue'
import { configureOutbox } from '@/lib/outbox'
import { createAppRouter } from '@/router'
import { useAuthStore } from '@/stores/auth'

/** Mount the whole app at `path`, wired as main.ts does, signed in when given a token. */
export async function mountApp(path: string, { token = null }: { token?: string | null } = {}) {
  const pinia = createPinia()
  setActivePinia(pinia)

  const auth = useAuthStore()
  await auth.restore()
  auth.token = token
  configureOutbox({
    getToken: () => auth.token,
    onUnauthorized: () => void auth.expireSession(),
    onSent: forgetDroppedPlayer,
  })

  const router = createAppRouter(createMemoryHistory())
  await router.push(path)
  await router.isReady()

  const wrapper = mount(App, { global: { plugins: [pinia, router] } })
  await flushPromises()

  return { wrapper, router, auth }
}

/** A response the test sends when it is ready, to look at the app while it waits. */
export function deferred<T>() {
  const handle: { resolve?: (value: T) => void } = {}
  const promise = new Promise<T>((resolve) => {
    handle.resolve = resolve
  })

  return { promise, resolve: (value: T) => handle.resolve?.(value) }
}
