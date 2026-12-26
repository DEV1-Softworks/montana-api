import { vi, type Mock } from 'vitest'

/** What `navigator.onLine` reports. */
export function setDeviceOnline(value: boolean): void {
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => value })
}

export function jsonResponse(status: number, body?: unknown): Response {
  if (body === undefined) {
    return new Response(null, { status })
  }

  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

export type FetchHandler = (url: string, init: RequestInit) => Response | Promise<Response>

/** Replace `fetch` for the current test. */
export function mockFetch(handler: FetchHandler): Mock<typeof fetch> {
  const fetchMock = vi.fn<typeof fetch>((input, init) =>
    Promise.resolve(handler(String(input), init ?? {})),
  )
  vi.stubGlobal('fetch', fetchMock)

  return fetchMock
}

/** A fetch that never answers until its request is aborted (a dead connection). */
export function hangingFetch(): Mock<typeof fetch> {
  const fetchMock = vi.fn<typeof fetch>(
    (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('The operation was aborted.', 'AbortError')),
        )
      }),
  )
  vi.stubGlobal('fetch', fetchMock)

  return fetchMock
}

/** A fetch that fails like a dropped connection. */
export function failingFetch(): Mock<typeof fetch> {
  const fetchMock = vi.fn<typeof fetch>(() => Promise.reject(new TypeError('Failed to fetch')))
  vi.stubGlobal('fetch', fetchMock)

  return fetchMock
}

/** Headers sent with the nth fetch call (0-based). */
export function sentHeaders(fetchMock: Mock<typeof fetch>, call = 0): Record<string, string> {
  return (fetchMock.mock.calls[call]?.[1]?.headers ?? {}) as Record<string, string>
}

/** Let pending promises and IndexedDB work settle. */
export async function settle(rounds = 10): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}

/**
 * Sets the moment it is ("2027-01-18T05:30:00Z") for the rest of the test,
 * without stopping timers: only the date stands still.
 */
export function clockAt(moment: string): void {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(moment))
}
