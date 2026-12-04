import { readonly, ref } from 'vue'

/**
 * Whether the API looks reachable.
 *
 * `navigator.onLine` only says a network interface is up: on a weak mobile
 * signal it is often true while every request fails. So the HTTP layer also
 * reports each request's outcome here, and while we think we are offline a
 * cheap probe checks the health endpoint until the connection comes back.
 */
const online = ref(typeof navigator === 'undefined' ? true : navigator.onLine)

export const isOnline = readonly(online)

export const HEALTH_URL = import.meta.env.VITE_HEALTH_URL ?? '/up'
export const PROBE_INTERVAL_MS = 15_000
const PROBE_TIMEOUT_MS = 5_000

type Listener = () => void
const reconnectListeners = new Set<Listener>()
let probeTimer: ReturnType<typeof setInterval> | null = null
let started = false

function setOnline(value: boolean): void {
  const cameBack = value && !online.value
  online.value = value

  if (value) {
    stopProbing()
  } else {
    startProbing()
  }

  if (cameBack) {
    reconnectListeners.forEach((listener) => listener())
  }
}

export function reportNetworkSuccess(): void {
  setOnline(true)
}

export function reportNetworkFailure(): void {
  setOnline(false)
}

/** Run `listener` every time the connection comes back. Returns an unsubscribe function. */
export function onReconnect(listener: Listener): () => void {
  reconnectListeners.add(listener)

  return () => reconnectListeners.delete(listener)
}

export async function probe(): Promise<boolean> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS)

  try {
    const response = await fetch(HEALTH_URL, { cache: 'no-store', signal: controller.signal })
    setOnline(response.ok)

    return response.ok
  } catch {
    setOnline(false)

    return false
  } finally {
    clearTimeout(timer)
  }
}

function startProbing(): void {
  if (!started || probeTimer !== null) {
    return
  }

  probeTimer = setInterval(() => void probe(), PROBE_INTERVAL_MS)
}

function stopProbing(): void {
  if (probeTimer !== null) {
    clearInterval(probeTimer)
    probeTimer = null
  }
}

function handleBrowserOnline(): void {
  // The device found a network; check that the API is actually reachable.
  void probe()
}

function handleBrowserOffline(): void {
  setOnline(false)
}

/** Start following the browser's online/offline events. Safe to call more than once. */
export function startConnectivityMonitor(): void {
  if (started) {
    return
  }

  started = true
  window.addEventListener('online', handleBrowserOnline)
  window.addEventListener('offline', handleBrowserOffline)

  if (!online.value) {
    startProbing()
  }
}

/** Reset module state between tests. */
export function resetConnectivity(value = true): void {
  stopProbing()
  window.removeEventListener('online', handleBrowserOnline)
  window.removeEventListener('offline', handleBrowserOffline)
  started = false
  online.value = value
  reconnectListeners.clear()
}
