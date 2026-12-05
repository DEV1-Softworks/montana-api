import { createPinia } from 'pinia'
import { createApp } from 'vue'
import App from './App.vue'
import { forgetDroppedPlayer } from './api/teams'
import { startConnectivityMonitor } from './lib/connectivity'
import { configureOutbox, startOutbox } from './lib/outbox'
import { createAppRouter } from './router'
import { useAuthStore } from './stores/auth'
import './styles/main.css'

async function bootstrap(): Promise<void> {
  const app = createApp(App)
  const pinia = createPinia()
  app.use(pinia)

  // Restore the saved session before routing, so the app opens signed in
  // even with no signal.
  const auth = useAuthStore(pinia)
  await auth.restore()

  configureOutbox({
    getToken: () => auth.token,
    onUnauthorized: () => void auth.expireSession(),
    onSent: forgetDroppedPlayer,
  })
  startConnectivityMonitor()
  startOutbox()

  app.use(createAppRouter())
  app.mount('#app')
}

bootstrap().catch(() => {
  // Usually means the browser blocks storage (e.g. some private modes).
  const root = document.getElementById('app')

  if (root) {
    root.innerHTML =
      '<p class="boot">No se pudo iniciar Montana. Revisa que tu navegador permita guardar datos de sitios web.</p>'
  }
})
