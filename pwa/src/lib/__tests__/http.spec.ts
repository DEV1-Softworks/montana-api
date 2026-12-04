import { describe, expect, it, vi } from 'vitest'
import {
  failingFetch,
  hangingFetch,
  jsonResponse,
  mockFetch,
  sentHeaders,
  setDeviceOnline,
} from '@/__tests__/helpers'
import { isOnline, resetConnectivity } from '../connectivity'
import {
  API_BASE_URL,
  ApiError,
  MAX_RETRY_AFTER_MS,
  NetworkError,
  READ_TIMEOUT_MS,
  parseRetryAfter,
  request,
} from '../http'

describe('request', () => {
  it('returns the parsed JSON body', async () => {
    const fetchMock = mockFetch(() => jsonResponse(200, { success: true, data: [1, 2] }))

    await expect(request('/teams')).resolves.toEqual({ success: true, data: [1, 2] })
    expect(fetchMock).toHaveBeenCalledWith(
      `${API_BASE_URL}/teams`,
      expect.objectContaining({ method: 'GET', body: null }),
    )
  })

  it('sends JSON, the bearer token and the idempotency key', async () => {
    const fetchMock = mockFetch(() => jsonResponse(200, { success: true }))

    await request('/teams', {
      method: 'POST',
      body: { team_name: 'Rex' },
      token: 'abc',
      idempotencyKey: 'key-1',
    })

    expect(sentHeaders(fetchMock)).toEqual({
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: 'Bearer abc',
      'Idempotency-Key': 'key-1',
    })
    expect(fetchMock.mock.calls[0]?.[1]?.body).toBe('{"team_name":"Rex"}')
  })

  it('returns null for an empty body', async () => {
    mockFetch(() => jsonResponse(204))

    await expect(request('/logout', { method: 'POST' })).resolves.toBeNull()
  })

  it('returns plain text when the body is not JSON', async () => {
    mockFetch(() => new Response('OK', { status: 200 }))

    await expect(request('/up')).resolves.toBe('OK')
  })

  it('throws ApiError with validation messages on a 400', async () => {
    mockFetch(() =>
      jsonResponse(400, { success: false, error: { email: ['Correo inválido.', 7], name: 'x' } }),
    )

    const error = await request('/register', { method: 'POST', body: {} }).catch((e: unknown) => e)

    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).status).toBe(400)
    expect((error as ApiError).fieldErrors).toEqual({ email: ['Correo inválido.'] })
  })

  it('reads the server message from `message` or a string `error`', () => {
    expect(new ApiError(404, { message: 'No encontrado' }).serverMessage).toBe('No encontrado')
    expect(new ApiError(401, { error: 'Unauthorized' }).serverMessage).toBe('Unauthorized')
    expect(new ApiError(500, 'Server Error').serverMessage).toBeNull()
    expect(new ApiError(500, { error: { a: [] } }).serverMessage).toBeNull()
    expect(new ApiError(500, null).fieldErrors).toEqual({})
  })

  it.each([
    [408, true],
    [425, true],
    [429, true],
    [500, true],
    [503, true],
    [400, false],
    [401, false],
    [403, false],
    [404, false],
    [409, false],
    [422, false],
  ])('treats HTTP %i as retryable: %s', (status, retryable) => {
    expect(new ApiError(status, null).isRetryable).toBe(retryable)
  })

  it('retries a 409 only when the API says when to try again', () => {
    expect(new ApiError(409, null, 2_000).isRetryable).toBe(true)
    expect(new ApiError(409, null, null).isRetryable).toBe(false)
  })

  it('reads Retry-After from the response', async () => {
    mockFetch(
      () =>
        new Response(JSON.stringify({ success: false, message: 'Todavía se está procesando.' }), {
          status: 409,
          headers: { 'Content-Type': 'application/json', 'Retry-After': '2' },
        }),
    )

    const error = (await request('/teams', { method: 'POST', body: {} }).catch(
      (e: unknown) => e,
    )) as ApiError

    expect(error.retryAfterMs).toBe(2_000)
    expect(error.isRetryable).toBe(true)
  })

  it('leaves Retry-After empty when the response has none', async () => {
    mockFetch(() => jsonResponse(409, { message: 'Conflicto' }))

    const error = (await request('/teams', { method: 'POST' }).catch((e: unknown) => e)) as ApiError

    expect(error.retryAfterMs).toBeNull()
  })

  it('fails fast without calling the network when the device is offline', async () => {
    const fetchMock = mockFetch(() => jsonResponse(200, {}))
    setDeviceOnline(false)

    await expect(request('/teams')).rejects.toMatchObject({
      name: 'NetworkError',
      reason: 'offline',
    })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(isOnline.value).toBe(false)
  })

  it('reports a dropped connection as a network failure', async () => {
    failingFetch()

    const error = await request('/teams').catch((e: unknown) => e)

    expect(error).toBeInstanceOf(NetworkError)
    expect((error as NetworkError).reason).toBe('failed')
    expect(isOnline.value).toBe(false)
  })

  it('gives up after the timeout on a connection that never answers', async () => {
    vi.useFakeTimers()
    hangingFetch()

    const result = request('/teams').catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS)

    expect(await result).toMatchObject({ name: 'NetworkError', reason: 'timeout' })
  })

  it('marks the connection as back once a request gets an answer', async () => {
    resetConnectivity(false)
    mockFetch(() => jsonResponse(500, { message: 'Oops' }))

    await expect(request('/teams')).rejects.toBeInstanceOf(ApiError)
    expect(isOnline.value).toBe(true)
  })
})

describe('parseRetryAfter', () => {
  const now = Date.parse('2026-12-04T12:00:00Z')

  it.each([
    ['seconds', '2', 2_000],
    ['seconds with spaces', ' 30 ', 30_000],
    ['an HTTP date', 'Fri, 04 Dec 2026 12:00:10 GMT', 10_000],
    ['a date in the past', 'Fri, 04 Dec 2026 11:59:00 GMT', 0],
    ['too long a wait', '86400', MAX_RETRY_AFTER_MS],
    ['nothing', null, null],
    ['an empty value', '', null],
    ['a negative number', '-5', null],
    ['a fraction', '1.5', null],
    ['an impossible date', 'Fri, 99 Dec 2026 12:00:00 GMT', null],
    ['nonsense', 'soon', null],
  ])('reads %s', (_, value, expected) => {
    expect(parseRetryAfter(value, now)).toBe(expected)
  })
})
