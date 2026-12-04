import { describe, expect, it, vi } from 'vitest'
import { failingFetch, jsonResponse, mockFetch } from '@/__tests__/helpers'
import {
  HEALTH_URL,
  PROBE_INTERVAL_MS,
  isOnline,
  onReconnect,
  probe,
  reportNetworkFailure,
  reportNetworkSuccess,
  resetConnectivity,
  startConnectivityMonitor,
} from '../connectivity'

describe('connectivity', () => {
  it('follows what requests report', () => {
    reportNetworkFailure()
    expect(isOnline.value).toBe(false)

    reportNetworkSuccess()
    expect(isOnline.value).toBe(true)
  })

  it('notifies listeners only when the connection comes back', () => {
    const listener = vi.fn()
    const unsubscribe = onReconnect(listener)

    reportNetworkSuccess()
    expect(listener).not.toHaveBeenCalled()

    reportNetworkFailure()
    reportNetworkSuccess()
    expect(listener).toHaveBeenCalledTimes(1)

    unsubscribe()
    reportNetworkFailure()
    reportNetworkSuccess()
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('probe marks the connection as back when the health check answers', async () => {
    resetConnectivity(false)
    const fetchMock = mockFetch(() => jsonResponse(200))

    await expect(probe()).resolves.toBe(true)
    expect(isOnline.value).toBe(true)
    expect(fetchMock).toHaveBeenCalledWith(
      HEALTH_URL,
      expect.objectContaining({ cache: 'no-store' }),
    )
  })

  it('probe keeps the app offline when the health check fails or errors', async () => {
    mockFetch(() => jsonResponse(503))
    await expect(probe()).resolves.toBe(false)
    expect(isOnline.value).toBe(false)

    failingFetch()
    await expect(probe()).resolves.toBe(false)
    expect(isOnline.value).toBe(false)
  })

  it('follows the browser offline and online events', async () => {
    mockFetch(() => jsonResponse(200))
    startConnectivityMonitor()
    startConnectivityMonitor()

    window.dispatchEvent(new Event('offline'))
    expect(isOnline.value).toBe(false)

    window.dispatchEvent(new Event('online'))
    await vi.waitFor(() => expect(isOnline.value).toBe(true))
  })

  it('keeps probing while offline and stops once the connection is back', async () => {
    vi.useFakeTimers()
    const fetchMock = failingFetch()
    startConnectivityMonitor()

    reportNetworkFailure()
    await vi.advanceTimersByTimeAsync(PROBE_INTERVAL_MS)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(isOnline.value).toBe(false)

    mockFetch(() => jsonResponse(200))
    await vi.advanceTimersByTimeAsync(PROBE_INTERVAL_MS)
    expect(isOnline.value).toBe(true)

    const callsWhenBack = vi.mocked(fetch).mock.calls.length
    await vi.advanceTimersByTimeAsync(PROBE_INTERVAL_MS * 3)
    expect(vi.mocked(fetch).mock.calls.length).toBe(callsWhenBack)
  })

  it('starts probing right away when the app opens without a connection', async () => {
    vi.useFakeTimers()
    resetConnectivity(false)
    const fetchMock = mockFetch(() => jsonResponse(200))

    startConnectivityMonitor()
    await vi.advanceTimersByTimeAsync(PROBE_INTERVAL_MS)

    expect(fetchMock).toHaveBeenCalled()
    expect(isOnline.value).toBe(true)
  })
})
