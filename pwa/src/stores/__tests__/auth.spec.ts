import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { failingFetch, jsonResponse, mockFetch, sentHeaders } from '@/__tests__/helpers'
import { readCache, writeCache } from '@/lib/cache'
import { getDb, kvGet, kvSet } from '@/lib/db'
import { ApiError } from '@/lib/http'
import { configureOutbox, enqueue, flush, pendingCount } from '@/lib/outbox'
import { useAuthStore } from '../auth'

const createTeam = { method: 'POST' as const, path: '/teams', body: {}, label: 'Crear equipo' }

function outboxEntries() {
  return getDb().then((db) => db.getAll('outbox'))
}

async function signedIn(token = '1|old', account = 'ana@example.com') {
  await kvSet('auth.token', token)
  await kvSet('auth.account', account)
  const auth = useAuthStore()
  await auth.restore()
  configureOutbox({ getToken: () => auth.token, onUnauthorized: () => {} })

  return auth
}

/** Ana queued a change without signal, then her session expired. */
async function expiredSessionWithChange() {
  failingFetch()
  const auth = await signedIn()
  await enqueue(createTeam)
  await flush()
  await auth.expireSession()

  return auth
}

describe('auth store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('creates a device id once and keeps it', async () => {
    const auth = useAuthStore()
    await auth.restore()

    expect(auth.deviceId).toMatch(/^pwa-/)
    expect(auth.isAuthenticated).toBe(false)

    setActivePinia(createPinia())
    const again = useAuthStore()
    await again.restore()

    expect(again.deviceId).toBe(auth.deviceId)
  })

  it('restores a saved session so the app opens signed in without signal', async () => {
    const auth = await signedIn('1|saved')

    expect(auth.token).toBe('1|saved')
    expect(auth.isAuthenticated).toBe(true)
  })

  it('signs in, saves the session and sends the device id', async () => {
    const fetchMock = mockFetch(() => jsonResponse(200, { success: true, access_token: '1|new' }))
    const auth = useAuthStore()
    await auth.restore()
    auth.sessionExpired = true

    await auth.login('Ana@Example.com', 'secret')

    expect(auth.token).toBe('1|new')
    expect(auth.sessionExpired).toBe(false)
    await expect(kvGet('auth.token')).resolves.toBe('1|new')
    await expect(kvGet('auth.account')).resolves.toBe('ana@example.com')
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toMatchObject({
      device_id: auth.deviceId,
    })
  })

  it('stays signed out when the API rejects the credentials', async () => {
    mockFetch(() => jsonResponse(401, { success: false, error: 'Unauthorized' }))
    const auth = useAuthStore()
    await auth.restore()

    await expect(auth.login('ana@example.com', 'wrong')).rejects.toBeInstanceOf(ApiError)
    expect(auth.isAuthenticated).toBe(false)
  })

  it('registers and starts a session', async () => {
    mockFetch(() => jsonResponse(200, { success: true, access_token: '2|new' }))
    const auth = useAuthStore()
    await auth.restore()

    await auth.register({
      name: 'Ana',
      email: 'ana@example.com',
      password: 'secret',
      passwordConfirmation: 'secret',
    })

    expect(auth.token).toBe('2|new')
  })

  it('signs out at once, clears local data and queues the token revocation', async () => {
    failingFetch()
    const auth = await signedIn()
    await writeCache('current-user', { name: 'Ana' })
    await enqueue(createTeam)

    await auth.logout()
    await flush()

    expect(auth.isAuthenticated).toBe(false)
    await expect(kvGet('auth.token')).resolves.toBeUndefined()
    await expect(kvGet('auth.account')).resolves.toBeUndefined()
    await expect(readCache('current-user')).resolves.toBeUndefined()
    expect(pendingCount.value).toBe(0)
    const entries = await outboxEntries()
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ path: '/logout', token: '1|old' })
  })

  it('revokes the token on the API when there is signal', async () => {
    const fetchMock = mockFetch(() => jsonResponse(200, { success: true }))
    const auth = await signedIn()

    await auth.logout()
    await flush()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(sentHeaders(fetchMock).Authorization).toBe('Bearer 1|old')
    await expect(outboxEntries()).resolves.toEqual([])
  })

  it('does not queue a revocation when nobody was signed in', async () => {
    const auth = useAuthStore()
    await auth.restore()

    await auth.logout()

    await expect(outboxEntries()).resolves.toEqual([])
  })

  it('keeps unsent changes when the session expires', async () => {
    const auth = await expiredSessionWithChange()

    expect(auth.isAuthenticated).toBe(false)
    expect(auth.sessionExpired).toBe(true)
    await expect(kvGet('auth.token')).resolves.toBeUndefined()
    await expect(outboxEntries()).resolves.toHaveLength(1)
    expect(pendingCount.value).toBe(1)
  })

  const reset = {
    email: 'Ana@Example.com',
    token: 'abc',
    password: 'new-password',
    passwordConfirmation: 'new-password',
  }

  it('asks to sign in again after resetting the password of the account signed in', async () => {
    failingFetch()
    const auth = await signedIn()
    await enqueue(createTeam)
    await flush()
    mockFetch(() => jsonResponse(200, { success: true }))

    await auth.resetPassword(reset)

    expect(auth.isAuthenticated).toBe(false)
    expect(auth.sessionExpired).toBe(true)
    await expect(kvGet('auth.token')).resolves.toBeUndefined()
    await expect(outboxEntries()).resolves.toHaveLength(1)
  })

  it('stays signed in after resetting the password of another account', async () => {
    const auth = await signedIn('2|bob', 'bob@example.com')
    mockFetch(() => jsonResponse(200, { success: true }))

    await auth.resetPassword(reset)

    expect(auth.token).toBe('2|bob')
    expect(auth.sessionExpired).toBe(false)
  })

  it('stays signed in when the API refuses the reset', async () => {
    const auth = await signedIn()
    mockFetch(() => jsonResponse(400, { success: false, message: 'Enlace no válido.' }))

    await expect(auth.resetPassword(reset)).rejects.toBeInstanceOf(ApiError)

    expect(auth.token).toBe('1|old')
  })

  it('changes the password and stays signed in, with everything it had', async () => {
    const fetchMock = mockFetch(() => jsonResponse(200, { success: true }))
    const auth = await signedIn()
    await writeCache('current-user', { name: 'Ana' })

    await auth.changePassword({
      currentPassword: 'la-de-antes',
      password: 'la-nueva-123',
      passwordConfirmation: 'la-nueva-123',
    })

    expect(sentHeaders(fetchMock).Authorization).toBe('Bearer 1|old')
    expect(auth.token).toBe('1|old')
    expect(auth.sessionExpired).toBe(false)
    await expect(kvGet('auth.token')).resolves.toBe('1|old')
    await expect(readCache('current-user')).resolves.toBeDefined()
  })

  it('deletes the account and leaves nothing of it on the device', async () => {
    failingFetch()
    const auth = await signedIn()
    await writeCache('current-user', { name: 'Ana' })
    await enqueue(createTeam)
    await flush()
    const fetchMock = mockFetch(() => jsonResponse(200, { success: true }))

    await auth.deleteAccount('la-de-antes')

    const [url, init] = fetchMock.mock.calls[0]!
    expect(String(url)).toMatch(/\/user$/)
    expect(init?.method).toBe('DELETE')
    expect(auth.isAuthenticated).toBe(false)
    expect(auth.accountDeleted).toBe(true)
    expect(auth.sessionExpired).toBe(false)
    await expect(kvGet('auth.token')).resolves.toBeUndefined()
    await expect(kvGet('auth.account')).resolves.toBeUndefined()
    await expect(readCache('current-user')).resolves.toBeUndefined()
    // Its unsent changes go, and no session is left to end on the API.
    await expect(outboxEntries()).resolves.toEqual([])
    expect(pendingCount.value).toBe(0)
  })

  it('keeps the account, its data and its changes when the API refuses to delete it', async () => {
    failingFetch()
    const auth = await signedIn()
    await writeCache('current-user', { name: 'Ana' })
    await enqueue(createTeam)
    await flush()
    mockFetch(() => jsonResponse(400, { success: false, error: { password: ['No.'] } }))

    await expect(auth.deleteAccount('no-es-esta')).rejects.toBeInstanceOf(ApiError)

    expect(auth.token).toBe('1|old')
    expect(auth.accountDeleted).toBe(false)
    await expect(kvGet('auth.account')).resolves.toBe('ana@example.com')
    await expect(readCache('current-user')).resolves.toBeDefined()
    await expect(outboxEntries()).resolves.toHaveLength(1)
  })

  it('forgets that an account was deleted here once someone signs in', async () => {
    mockFetch((url) =>
      url.endsWith('/login')
        ? jsonResponse(200, { success: true, access_token: '2|new' })
        : jsonResponse(200, { success: true }),
    )
    const auth = await signedIn()
    await auth.deleteAccount('la-de-antes')

    await auth.login('beto@example.com', 'otro-secreto')

    expect(auth.accountDeleted).toBe(false)
    expect(auth.token).toBe('2|new')
  })

  it('does not say a session ended when nobody was signed in', async () => {
    const auth = useAuthStore()
    await auth.restore()
    mockFetch(() => jsonResponse(200, { success: true }))

    await auth.resetPassword(reset)

    expect(auth.sessionExpired).toBe(false)
  })

  it('sends those changes once the same account signs in again', async () => {
    const auth = await expiredSessionWithChange()
    const fetchMock = mockFetch((url) =>
      jsonResponse(200, url.endsWith('/login') ? { success: true, access_token: '1|new' } : {}),
    )

    await auth.login('ANA@example.com', 'secret')
    await flush()

    const teamsCall = fetchMock.mock.calls.findIndex(([url]) => String(url).endsWith('/teams'))
    expect(teamsCall).toBeGreaterThan(0)
    expect(sentHeaders(fetchMock, teamsCall).Authorization).toBe('Bearer 1|new')
    await expect(outboxEntries()).resolves.toEqual([])
  })

  it('never sends them under another account', async () => {
    const auth = await expiredSessionWithChange()
    const fetchMock = mockFetch(() => jsonResponse(200, { success: true, access_token: '2|bob' }))

    await auth.login('bob@example.com', 'secret')
    await flush()

    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
      expect.stringMatching(/\/login$/),
    ])
    await expect(outboxEntries()).resolves.toEqual([])
    expect(pendingCount.value).toBe(0)
  })

  it('keeps the saved data when the same account signs in again', async () => {
    const auth = await expiredSessionWithChange()
    await writeCache('teams', [{ team_name: 'Team Rex' }])
    mockFetch(() => jsonResponse(200, { success: true, access_token: '1|new' }))

    await auth.login('ana@example.com', 'secret')

    await expect(readCache('teams')).resolves.toMatchObject({ data: [{ team_name: 'Team Rex' }] })
  })

  it('never shows the saved data to another account', async () => {
    const auth = await expiredSessionWithChange()
    await writeCache('teams', [{ team_name: 'Team Rex' }])
    mockFetch(() => jsonResponse(200, { success: true, access_token: '2|bob' }))

    await auth.login('bob@example.com', 'secret')

    await expect(readCache('teams')).resolves.toBeUndefined()
  })

  it('never sends them under a newly created account', async () => {
    const auth = await expiredSessionWithChange()
    const fetchMock = mockFetch(() => jsonResponse(200, { success: true, access_token: '3|new' }))

    await auth.register({
      name: 'Beto',
      email: 'beto@example.com',
      password: 'secret',
      passwordConfirmation: 'secret',
    })
    await flush()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    await expect(outboxEntries()).resolves.toEqual([])
  })
})
