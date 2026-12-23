import { describe, expect, it } from 'vitest'
import { jsonResponse, mockFetch, sentHeaders } from '@/__tests__/helpers'
import { ApiError, NetworkError } from '@/lib/http'
import { accountHoldings, changePassword, deleteAccount, updateAccount } from '../auth'

describe('changing the name and the email', () => {
  const now = { id: 1, name: 'Ana López', email: 'ana@example.com', profile: null }

  it('sends both as the signed-in user, and returns the account as it is now', async () => {
    const fetchMock = mockFetch(() => jsonResponse(200, { success: true, data: now }))

    await expect(
      updateAccount('1|abc', { name: 'Ana López', email: 'ana@example.com' }),
    ).resolves.toEqual(now)

    const [url, init] = fetchMock.mock.calls[0]!
    expect(String(url)).toMatch(/\/user$/)
    expect(init?.method).toBe('PUT')
    // No password when there is none to give: a new name doesn't need one.
    expect(JSON.parse(String(init?.body))).toEqual({ name: 'Ana López', email: 'ana@example.com' })
    expect(sentHeaders(fetchMock).Authorization).toBe('Bearer 1|abc')
    expect(sentHeaders(fetchMock)['Idempotency-Key']).toBeUndefined()
  })

  it('sends the password the account has for a new email', async () => {
    const fetchMock = mockFetch(() => jsonResponse(200, { success: true, data: now }))

    await updateAccount('1|abc', {
      name: 'Ana',
      email: 'nueva@example.com',
      currentPassword: 'la-de-ana',
    })

    expect(JSON.parse(String(fetchMock.mock.calls[0]![1]?.body))).toEqual({
      name: 'Ana',
      email: 'nueva@example.com',
      current_password: 'la-de-ana',
    })
  })

  it('passes on what the API refuses', async () => {
    mockFetch(() => jsonResponse(400, { success: false, error: { email: ['Ya está en uso.'] } }))

    await expect(
      updateAccount('1|abc', { name: 'Ana', email: 'beto@example.com', currentPassword: 'x' }),
    ).rejects.toBeInstanceOf(ApiError)
  })
})

describe('changing the password and deleting the account', () => {
  it('sends the password the account has with the new one, as the signed-in user', async () => {
    const fetchMock = mockFetch(() => jsonResponse(200, { success: true }))

    await changePassword('1|abc', {
      currentPassword: 'la-de-antes',
      password: 'la-nueva-123',
      passwordConfirmation: 'la-nueva-123',
    })

    const [url, init] = fetchMock.mock.calls[0]!
    expect(String(url)).toMatch(/\/user\/password$/)
    expect(init?.method).toBe('PUT')
    expect(JSON.parse(String(init?.body))).toEqual({
      current_password: 'la-de-antes',
      password: 'la-nueva-123',
      c_password: 'la-nueva-123',
    })
    expect(sentHeaders(fetchMock).Authorization).toBe('Bearer 1|abc')
    // Not a change that waits and is retried: it carries no key for that.
    expect(sentHeaders(fetchMock)['Idempotency-Key']).toBeUndefined()
  })

  it('deletes the account with its password', async () => {
    const fetchMock = mockFetch(() => jsonResponse(200, { success: true }))

    await deleteAccount('1|abc', 'la-de-antes')

    const [url, init] = fetchMock.mock.calls[0]!
    expect(String(url)).toMatch(/\/user$/)
    expect(init?.method).toBe('DELETE')
    expect(JSON.parse(String(init?.body))).toEqual({ password: 'la-de-antes' })
    expect(sentHeaders(fetchMock).Authorization).toBe('Bearer 1|abc')
  })

  it('lets the API’s refusal through', async () => {
    mockFetch(() => jsonResponse(400, { success: false, error: { password: ['No.'] } }))

    await expect(deleteAccount('1|abc', 'x')).rejects.toBeInstanceOf(ApiError)
  })
})

describe('what an account still runs, as the API says when it refuses to delete it', () => {
  const refusal = (data: unknown) =>
    new ApiError(409, { success: false, message: 'Antes de eliminar tu cuenta…', data })

  it('is the teams it captains and the leagues it is responsible for', () => {
    expect(
      accountHoldings(
        refusal({
          teams: [{ id: 7, team_name: 'Team Rex' }],
          leagues: [{ id: 3, league_name: 'Liga Norte' }],
        }),
      ),
    ).toEqual({
      teams: [{ id: 7, team_name: 'Team Rex' }],
      leagues: [{ id: 3, league_name: 'Liga Norte' }],
    })
  })

  it('leaves out what it cannot read', () => {
    expect(
      accountHoldings(
        refusal({
          teams: [{ id: 7, team_name: 'Team Rex' }, { id: '8' }, null, 'Halcones'],
          leagues: [{ league_name: 'Sin id' }, { id: 3, league_name: 'Liga Norte' }],
        }),
      ),
    ).toEqual({
      teams: [{ id: 7, team_name: 'Team Rex' }],
      leagues: [{ id: 3, league_name: 'Liga Norte' }],
    })
  })

  it.each([
    ['another refusal', new ApiError(409, { success: false, message: 'Ahora no.' })],
    ['a conflict without lists', refusal({ teams: 'muchos' })],
    ['a conflict with only teams', refusal({ teams: [] })],
    ['a conflict that says nothing', new ApiError(409, null)],
    ['a wrong password', new ApiError(400, { error: { password: ['No.'] } })],
    [
      'the same lists under another status',
      new ApiError(500, { data: { teams: [], leagues: [] } }),
    ],
    ['no answer at all', new NetworkError('offline')],
    ['something else', new Error('boom')],
  ])('is nothing it can tell from %s', (_case, error) => {
    expect(accountHoldings(error)).toBeNull()
  })
})
