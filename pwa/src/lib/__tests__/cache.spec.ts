import { describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { deferred } from '@/__tests__/app'
import { NetworkError } from '../http'
import {
  clearCache,
  readCache,
  removeCache,
  updateCache,
  useCachedResource,
  writeCache,
} from '../cache'

describe('cache storage', () => {
  it('writes, reads and clears entries', async () => {
    const entry = await writeCache('teams', [{ id: 1 }])

    expect(entry.storedAt).toBeTypeOf('number')
    await expect(readCache('teams')).resolves.toEqual(entry)

    await clearCache()
    await expect(readCache('teams')).resolves.toBeUndefined()
  })
})

describe('removing one saved copy', () => {
  it('forgets it and leaves the others', async () => {
    await writeCache('teams', [{ id: 1 }])
    await writeCache('leagues', [{ id: 3 }])

    await removeCache('teams')
    // One that isn't there is no problem.
    await removeCache('nothing')

    await expect(readCache('teams')).resolves.toBeUndefined()
    await expect(readCache('leagues')).resolves.toMatchObject({ data: [{ id: 3 }] })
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

describe('answers that arrive out of order', () => {
  it('asks again when a change was accepted while the data was on its way', async () => {
    await writeCache('scores', ['0 – 0'])
    const late = deferred<string[]>()
    const loader = vi
      .fn<() => Promise<string[]>>()
      .mockReturnValueOnce(late.promise)
      .mockResolvedValueOnce(['2 – 0', 'from the API'])
    const resource = useCachedResource('scores', loader)
    const loading = resource.load()
    await vi.waitFor(() => expect(loader).toHaveBeenCalledTimes(1))

    await updateCache<string[]>('scores', () => ['2 – 0'])
    // Read by the API before it accepted the change.
    late.resolve(['0 – 0'])
    await loading

    expect(loader).toHaveBeenCalledTimes(2)
    expect(resource.data.value).toEqual(['2 – 0', 'from the API'])
    await expect(readCache('scores')).resolves.toMatchObject({ data: ['2 – 0', 'from the API'] })
  })

  it('keeps the change when asking again fails', async () => {
    await writeCache('scores', ['0 – 0'])
    const late = deferred<string[]>()
    const failure = new NetworkError('offline')
    const loader = vi
      .fn<() => Promise<string[]>>()
      .mockReturnValueOnce(late.promise)
      .mockRejectedValueOnce(failure)
    const scope = effectScope()
    const resource = scope.run(() => useCachedResource('scores', loader))!
    const loading = resource.load()
    await vi.waitFor(() => expect(loader).toHaveBeenCalledTimes(1))

    await updateCache<string[]>('scores', () => ['2 – 0'])
    late.resolve(['0 – 0'])
    await loading

    expect(resource.data.value).toEqual(['2 – 0'])
    expect(resource.error.value).toBe(failure)
    await expect(readCache('scores')).resolves.toMatchObject({ data: ['2 – 0'] })
    scope.stop()
  })

  it('does not ask again for a change to something else', async () => {
    const late = deferred<string>()
    const loader = vi.fn(() => late.promise)
    const resource = useCachedResource('scores', loader)
    const loading = resource.load()
    await vi.waitFor(() => expect(loader).toHaveBeenCalledTimes(1))

    await updateCache('other', (data) => data)
    late.resolve('0 – 0')
    await loading

    expect(loader).toHaveBeenCalledTimes(1)
    expect(resource.data.value).toBe('0 – 0')
  })

  it('never replaces a later refresh with an earlier one', async () => {
    const late = deferred<string>()
    const resource = useCachedResource(
      'table',
      vi
        .fn<() => Promise<string>>()
        .mockReturnValueOnce(late.promise)
        .mockResolvedValueOnce('newer'),
    )
    const first = resource.refresh()
    await resource.refresh()

    late.resolve('older')
    await first

    expect(resource.data.value).toBe('newer')
    await expect(readCache('table')).resolves.toMatchObject({ data: 'newer' })
  })
})

describe('updateCache', () => {
  it('changes the saved copy but keeps when it was fetched', async () => {
    const saved = await writeCache('roster', ['Ana', 'Beto'])

    await updateCache<string[]>('roster', (names) => names.filter((name) => name !== 'Beto'))

    await expect(readCache('roster')).resolves.toEqual({
      key: 'roster',
      data: ['Ana'],
      storedAt: saved.storedAt,
    })
  })

  it('does nothing when nothing is saved', async () => {
    const change = vi.fn()

    await updateCache('roster', change)

    expect(change).not.toHaveBeenCalled()
    await expect(readCache('roster')).resolves.toBeUndefined()
  })

  it('updates the screens showing that copy, until they close', async () => {
    await writeCache('roster', ['Ana', 'Beto'])
    const scope = effectScope()
    const resource = scope.run(() =>
      useCachedResource('roster', () => Promise.reject(new NetworkError('offline'))),
    )!
    const other = scope.run(() => useCachedResource('other', async () => 'x'))!
    await resource.load()
    await other.load()

    await updateCache<string[]>('roster', (names) => names.slice(0, 1))
    expect(resource.data.value).toEqual(['Ana'])
    expect(other.data.value).toBe('x')

    scope.stop()
    await updateCache<string[]>('roster', () => [])
    expect(resource.data.value).toEqual(['Ana'])
  })
})
