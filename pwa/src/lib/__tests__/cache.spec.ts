import { describe, expect, it, vi } from 'vitest'
import { NetworkError } from '../http'
import { clearCache, readCache, useCachedResource, writeCache } from '../cache'

describe('cache storage', () => {
  it('writes, reads and clears entries', async () => {
    const entry = await writeCache('teams', [{ id: 1 }])

    expect(entry.storedAt).toBeTypeOf('number')
    await expect(readCache('teams')).resolves.toEqual(entry)

    await clearCache()
    await expect(readCache('teams')).resolves.toBeUndefined()
  })
})

describe('useCachedResource', () => {
  it('fetches and saves data when nothing is cached yet', async () => {
    const loader = vi.fn(async () => ({ name: 'Ana' }))
    const resource = useCachedResource('me', loader)

    await resource.load()

    expect(resource.data.value).toEqual({ name: 'Ana' })
    expect(resource.storedAt.value).toBeTypeOf('number')
    expect(resource.error.value).toBeNull()
    expect(resource.refreshing.value).toBe(false)
    await expect(readCache('me')).resolves.toMatchObject({ data: { name: 'Ana' } })
  })

  it('shows the saved copy first, then replaces it with fresh data', async () => {
    await writeCache('me', { name: 'Old' })
    let seenWhileRefreshing: unknown
    const resource = useCachedResource('me', async () => {
      seenWhileRefreshing = resource.data.value

      return { name: 'New' }
    })

    await resource.load()

    expect(seenWhileRefreshing).toEqual({ name: 'Old' })
    expect(resource.data.value).toEqual({ name: 'New' })
  })

  it('keeps the saved copy on screen when the refresh fails', async () => {
    const saved = await writeCache('me', { name: 'Saved' })
    const failure = new NetworkError('timeout')
    const resource = useCachedResource('me', async () => Promise.reject(failure))

    await resource.load()

    expect(resource.data.value).toEqual({ name: 'Saved' })
    expect(resource.storedAt.value).toBe(saved.storedAt)
    expect(resource.error.value).toBe(failure)
    expect(resource.refreshing.value).toBe(false)
  })

  it('clears the error after a refresh succeeds', async () => {
    const loader = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new NetworkError('offline'))
      .mockResolvedValueOnce('ok')
    const resource = useCachedResource('status', loader)

    await resource.load()
    expect(resource.error.value).toBeInstanceOf(NetworkError)

    await resource.refresh()
    expect(resource.error.value).toBeNull()
    expect(resource.data.value).toBe('ok')
  })
})
