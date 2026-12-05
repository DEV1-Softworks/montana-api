import { describe, expect, it, vi } from 'vitest'
import { failingFetch, jsonResponse, mockFetch, sentHeaders, settle } from '@/__tests__/helpers'
import { reportNetworkFailure, reportNetworkSuccess } from '../connectivity'
import { getDb } from '../db'
import {
  RETRY_DELAYS_MS,
  configureOutbox,
  discardUserChanges,
  dismissFailed,
  enqueue,
  failedEntries,
  flush,
  pendingCount,
  pendingEntries,
  retryDelay,
  retryFailed,
  startOutbox,
  syncing,
} from '../outbox'

function signedInAs(token: string | null, onUnauthorized = vi.fn()) {
  configureOutbox({ getToken: () => token, onUnauthorized })

  return onUnauthorized
}

async function storedEntries() {
  return (await getDb()).getAllFromIndex('outbox', 'byCreatedAt')
}

/** An error response whose Retry-After header asks the client to wait `seconds`. */
function askToRetryAfter(status: number, seconds: number, message: string): Response {
  return new Response(JSON.stringify({ success: false, message }), {
    status,
    headers: { 'Content-Type': 'application/json', 'Retry-After': String(seconds) },
  })
}

const createTeam = {
  method: 'POST' as const,
  path: '/teams',
  body: { team_name: 'Rex' },
  label: 'Crear equipo',
}

describe('outbox', () => {
  it('sends a change right away and removes it once the API accepts it', async () => {
    signedInAs('token-1')
    const fetchMock = mockFetch(() => jsonResponse(200, { success: true }))

    const entry = await enqueue(createTeam)
    await flush()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(sentHeaders(fetchMock)).toMatchObject({
      Authorization: 'Bearer token-1',
      'Idempotency-Key': entry.idempotencyKey,
    })
    expect(await storedEntries()).toEqual([])
    expect(pendingCount.value).toBe(0)
    expect(syncing.value).toBe(false)
  })

  it('keeps changes made without signal and sends them, in order, when it comes back', async () => {
    signedInAs('token-1')
    failingFetch()

    await enqueue({ ...createTeam, label: 'first' })
    await enqueue({
      method: 'PUT',
      path: '/teams/1',
      body: { team_name: 'Rex 2' },
      label: 'second',
    })
    await flush()

    expect(pendingCount.value).toBe(2)
    const [first, second] = await storedEntries()
    expect(first?.attempts).toBeGreaterThanOrEqual(1)
    // The second change was never tried: it waits for the first.
    expect(second?.attempts).toBe(0)

    const fetchMock = mockFetch(() => jsonResponse(200, { success: true }))
    await flush()

    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
      expect.stringMatching(/\/teams$/),
      expect.stringMatching(/\/teams\/1$/),
    ])
    expect(pendingCount.value).toBe(0)
  })

  it('reuses the same idempotency key on every retry', async () => {
    signedInAs('token-1')
    let fetchMock = failingFetch()
    await enqueue(createTeam)
    await flush()
    const firstKey = sentHeaders(fetchMock, 0)['Idempotency-Key']

    fetchMock = mockFetch(() => jsonResponse(200, {}))
    await flush()

    expect(sentHeaders(fetchMock, 0)['Idempotency-Key']).toBe(firstKey)
  })

  it('stops at a temporary server error so later changes never overtake it', async () => {
    signedInAs('token-1')
    const fetchMock = mockFetch(() => jsonResponse(503, { message: 'Mantenimiento' }))

    await enqueue({ ...createTeam, label: 'first' })
    await enqueue({ method: 'PUT', path: '/teams/2', body: {}, label: 'second' })
    await flush()

    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/teams/2'))).toBe(false)
    const entries = await storedEntries()
    expect(entries.map((entry) => entry.status)).toEqual(['pending', 'pending'])
    expect(entries[0]?.error).toBe('Mantenimiento')
  })

  it('waits for a change the API is still processing from an earlier attempt', async () => {
    signedInAs('token-1')
    let fetchMock = mockFetch(() => askToRetryAfter(409, 2, 'Todavía se está procesando.'))

    await enqueue({ ...createTeam, label: 'first' })
    await enqueue({ method: 'PUT', path: '/teams/2', body: {}, label: 'second' })
    await flush()

    // Kept in the queue rather than set aside, and nothing overtook it.
    const entries = await storedEntries()
    expect(entries.map((entry) => entry.status)).toEqual(['pending', 'pending'])
    expect(entries[0]?.error).toBe('Todavía se está procesando.')
    expect(failedEntries.value).toEqual([])
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/teams/2'))).toBe(false)

    fetchMock = mockFetch(() => jsonResponse(200, {}))
    await flush()

    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
      expect.stringMatching(/\/teams$/),
      expect.stringMatching(/\/teams\/2$/),
    ])
    expect(await storedEntries()).toEqual([])
  })

  it('sets aside a change that conflicts for good (409 without Retry-After)', async () => {
    signedInAs('token-1')
    mockFetch(() => jsonResponse(409, { message: 'El equipo ya existe.' }))

    await enqueue(createTeam)
    await flush()

    expect(failedEntries.value).toHaveLength(1)
    expect(failedEntries.value[0]?.error).toBe('El equipo ya existe.')
  })

  it('waits as long as the API asks before retrying', async () => {
    signedInAs('token-1')
    mockFetch(() => askToRetryAfter(429, 30, 'Demasiadas solicitudes.'))
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout')

    await enqueue(createTeam)
    await flush()

    const delays = setTimeoutSpy.mock.calls.map(([, delay]) => delay)
    expect(delays).toContain(30_000)
    expect(delays).not.toContain(RETRY_DELAYS_MS[0])
  })

  it('schedules a retry with a growing delay after a network failure', async () => {
    signedInAs('token-1')
    failingFetch()
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout')

    await enqueue(createTeam)
    await flush()

    const call = setTimeoutSpy.mock.calls.findIndex(([, delay]) => delay === RETRY_DELAYS_MS[0])
    expect(call).toBeGreaterThanOrEqual(0)

    // Run the retry now instead of waiting, and cancel the real timer.
    clearTimeout(setTimeoutSpy.mock.results[call]?.value as ReturnType<typeof setTimeout>)
    const fetchMock = mockFetch(() => jsonResponse(200, {}))
    ;(setTimeoutSpy.mock.calls[call]?.[0] as () => void)()

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled())
    await vi.waitFor(() => expect(pendingCount.value).toBe(0))
  })

  it('also sends a change queued while a sync is already running', async () => {
    signedInAs('token-1')
    const fetchMock = mockFetch(() => jsonResponse(200, {}))

    await enqueue({ ...createTeam, label: 'first' })
    await enqueue({ method: 'PUT', path: '/teams/1', body: {}, label: 'second' })
    await flush()

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(await storedEntries()).toEqual([])
  })

  it('does not let a failing token revocation hold up the user’s changes', async () => {
    signedInAs('token-2')
    const fetchMock = mockFetch((url) =>
      url.endsWith('/logout') ? jsonResponse(503) : jsonResponse(200, {}),
    )

    await enqueue({ method: 'POST', path: '/logout', token: 'old-token', label: 'Cerrar sesión' })
    await enqueue(createTeam)
    await flush()

    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/teams'))).toBe(true)
    const entries = await storedEntries()
    expect(entries).toHaveLength(1)
    expect(entries[0]?.path).toBe('/logout')
  })

  it('keeps the order of changes made in the same millisecond or after the clock moved back', async () => {
    signedInAs(null)
    vi.spyOn(Date, 'now').mockReturnValue(5_000)
    await enqueue({ ...createTeam, label: 'first' })
    await enqueue({ ...createTeam, label: 'second' })
    vi.spyOn(Date, 'now').mockReturnValue(1_000)
    await enqueue({ ...createTeam, label: 'third' })

    const entries = await storedEntries()
    expect(entries.map((entry) => entry.label)).toEqual(['first', 'second', 'third'])
    expect(entries.map((entry) => entry.createdAt)).toEqual([5_000, 5_001, 5_002])
  })

  it('computes retry delays that grow and then level off', () => {
    expect(retryDelay(0)).toBe(RETRY_DELAYS_MS[0])
    expect(retryDelay(1)).toBe(RETRY_DELAYS_MS[0])
    expect(retryDelay(2)).toBe(RETRY_DELAYS_MS[1])
    expect(retryDelay(99)).toBe(RETRY_DELAYS_MS[RETRY_DELAYS_MS.length - 1])
  })

  it('sets aside a change the API rejects and carries on with the next one', async () => {
    signedInAs('token-1')
    const fetchMock = mockFetch((url) =>
      url.endsWith('/teams/9')
        ? jsonResponse(400, { success: false, error: { team_name: ['El nombre es obligatorio.'] } })
        : jsonResponse(200, {}),
    )

    await enqueue({ method: 'PUT', path: '/teams/9', body: {}, label: 'Editar equipo' })
    await enqueue(createTeam)
    await flush()

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(pendingCount.value).toBe(0)
    expect(failedEntries.value).toHaveLength(1)
    expect(failedEntries.value[0]).toMatchObject({
      label: 'Editar equipo',
      status: 'failed',
      error: 'El nombre es obligatorio.',
    })
  })

  it('lists the changes waiting to be sent, oldest first, without housekeeping', async () => {
    failingFetch()
    signedInAs('token-1')

    await enqueue({ ...createTeam, label: 'Primero' })
    await enqueue({ ...createTeam, label: 'Segundo' })
    await enqueue({ method: 'POST', path: '/logout', token: 'old', label: 'Cerrar sesión' })
    await flush()

    expect(pendingEntries.value.map((entry) => entry.label)).toEqual(['Primero', 'Segundo'])
  })

  it('tells the app about each change the API accepts, in order', async () => {
    const onSent = vi.fn()
    configureOutbox({ getToken: () => 'token-1', onUnauthorized: vi.fn(), onSent })
    mockFetch((url) =>
      url.endsWith('/teams/9') ? jsonResponse(403, { success: false }) : jsonResponse(200, {}),
    )

    await enqueue({ ...createTeam, label: 'Crear Rex' })
    await enqueue({ method: 'PUT', path: '/teams/9', body: {}, label: 'Editar equipo' })
    await enqueue({ ...createTeam, label: 'Crear Halcones' })
    await flush()

    expect(onSent.mock.calls.map(([entry]) => entry.label)).toEqual(['Crear Rex', 'Crear Halcones'])
  })

  it('passes on what the API answered', async () => {
    const onSent = vi.fn()
    configureOutbox({ getToken: () => 'token-1', onUnauthorized: vi.fn(), onSent })
    mockFetch(() => jsonResponse(200, { success: true, data: { id: 12 } }))

    await enqueue(createTeam)
    await flush()

    expect(onSent).toHaveBeenCalledWith(expect.objectContaining({ label: createTeam.label }), {
      success: true,
      data: { id: 12 },
    })
  })

  it('counts a change as sent even if updating the app afterwards fails', async () => {
    const onSent = vi.fn().mockRejectedValueOnce(new Error('broken'))
    configureOutbox({ getToken: () => 'token-1', onUnauthorized: vi.fn(), onSent })
    const fetchMock = mockFetch(() => jsonResponse(200, {}))

    await enqueue(createTeam)
    await enqueue({ ...createTeam, label: 'Otro' })
    await flush()

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(onSent).toHaveBeenCalledTimes(2)
    expect(await storedEntries()).toEqual([])
    expect(failedEntries.value).toEqual([])
  })

  it('describes rejected changes with the server message or the status code', async () => {
    signedInAs('token-1')
    mockFetch((url) =>
      url.endsWith('/a') ? jsonResponse(404, { message: 'No encontrado' }) : jsonResponse(403),
    )

    await enqueue({ method: 'DELETE', path: '/a', label: 'a' })
    await enqueue({ method: 'DELETE', path: '/b', label: 'b' })
    await flush()

    expect(failedEntries.value.map((entry) => entry.error)).toEqual(['No encontrado', 'Error 403'])
  })

  it('pauses and asks to sign in again when the session token is rejected', async () => {
    const onUnauthorized = signedInAs('expired')
    mockFetch(() => jsonResponse(401, { message: 'Unauthenticated.' }))

    await enqueue(createTeam)
    await flush()

    expect(onUnauthorized).toHaveBeenCalled()
    expect(pendingCount.value).toBe(1)
    expect(failedEntries.value).toEqual([])
  })

  it('waits for a sign-in before sending changes', async () => {
    signedInAs(null)
    const fetchMock = mockFetch(() => jsonResponse(200, {}))

    await enqueue(createTeam)
    await flush()

    expect(fetchMock).not.toHaveBeenCalled()
    expect(pendingCount.value).toBe(1)
  })

  it('sends housekeeping entries with their own token, hidden from the user', async () => {
    signedInAs(null)
    const fetchMock = mockFetch(() => jsonResponse(503))

    await enqueue({ method: 'POST', path: '/logout', token: 'old-token', label: 'Cerrar sesión' })
    await flush()

    expect(sentHeaders(fetchMock).Authorization).toBe('Bearer old-token')
    expect(pendingCount.value).toBe(0)
    expect(await storedEntries()).toHaveLength(1)
  })

  it('drops a revocation whose token is already invalid', async () => {
    signedInAs(null)
    mockFetch(() => jsonResponse(401))

    await enqueue({ method: 'POST', path: '/logout', token: 'old-token', label: 'Cerrar sesión' })
    await flush()

    expect(await storedEntries()).toEqual([])
  })

  it('can retry or dismiss a rejected change', async () => {
    signedInAs('token-1')
    mockFetch(() => jsonResponse(404))
    await enqueue({ ...createTeam, label: 'a' })
    await enqueue({ ...createTeam, label: 'b' })
    await flush()
    const [first, second] = failedEntries.value

    const fetchMock = mockFetch(() => jsonResponse(200, {}))
    await retryFailed(first!.id)
    await flush()
    expect(fetchMock).toHaveBeenCalledTimes(1)

    await dismissFailed(second!.id)
    await retryFailed('missing-id')
    expect(failedEntries.value).toEqual([])
    expect(await storedEntries()).toEqual([])
  })

  it('discards the user’s changes on sign-out but keeps housekeeping entries', async () => {
    signedInAs(null)
    mockFetch(() => jsonResponse(503))
    await enqueue(createTeam)
    await enqueue({ method: 'POST', path: '/logout', token: 'old', label: 'Cerrar sesión' })

    await discardUserChanges()

    const entries = await storedEntries()
    expect(entries).toHaveLength(1)
    expect(entries[0]?.token).toBe('old')
    expect(pendingCount.value).toBe(0)
  })

  it.each([
    ['the connection drops', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['the session is rejected', () => Promise.resolve(jsonResponse(401))],
    ['the change is rejected', () => Promise.resolve(jsonResponse(404))],
  ])(
    'does not bring back a change discarded while it was being sent (%s)',
    async (_, outcome: () => Promise<Response>) => {
      const onUnauthorized = signedInAs('token-1')
      const inFlight: { answer?: (response: Promise<Response>) => void } = {}
      mockFetch(() => new Promise<Response>((resolve) => (inFlight.answer = resolve)))

      await enqueue(createTeam)
      await vi.waitFor(() => expect(inFlight.answer).toBeDefined())
      await discardUserChanges()
      inFlight.answer?.(outcome())
      await flush()

      expect(await storedEntries()).toEqual([])
      expect(failedEntries.value).toEqual([])
      expect(onUnauthorized).not.toHaveBeenCalled()
    },
  )

  it('shares one run between concurrent flushes', async () => {
    signedInAs('token-1')
    failingFetch()
    await enqueue(createTeam)
    await flush()

    const fetchMock = mockFetch(() => jsonResponse(200, {}))
    await Promise.all([flush(), flush(), flush()])

    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('sends queued changes on start, when the signal returns and when the app is reopened', async () => {
    signedInAs('token-1')
    failingFetch()
    await enqueue(createTeam)
    await flush()

    const fetchMock = mockFetch(() => jsonResponse(503))
    startOutbox()
    startOutbox()
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))

    reportNetworkFailure()
    reportNetworkSuccess()
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))

    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    await settle()
    expect(fetchMock).toHaveBeenCalledTimes(2)

    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3))
  })
})
