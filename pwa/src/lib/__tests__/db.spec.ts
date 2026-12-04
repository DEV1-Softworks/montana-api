import { describe, expect, it, vi } from 'vitest'
import { kvDelete, kvGet, kvSet, requestPersistentStorage } from '../db'

describe('key-value storage', () => {
  it('stores, reads and deletes values', async () => {
    await expect(kvGet('device.id')).resolves.toBeUndefined()

    await kvSet('device.id', 'pwa-123')
    await expect(kvGet<string>('device.id')).resolves.toBe('pwa-123')

    await kvDelete('device.id')
    await expect(kvGet('device.id')).resolves.toBeUndefined()
  })
})

describe('requestPersistentStorage', () => {
  it('asks the browser to keep our data', async () => {
    const persist = vi.fn(async () => true)
    vi.stubGlobal('navigator', { storage: { persist } })

    await expect(requestPersistentStorage()).resolves.toBe(true)
    expect(persist).toHaveBeenCalled()
  })

  it('returns false where the browser has no storage API', async () => {
    vi.stubGlobal('navigator', {})

    await expect(requestPersistentStorage()).resolves.toBe(false)
  })

  it('returns false when the browser refuses', async () => {
    vi.stubGlobal('navigator', {
      storage: { persist: vi.fn(async () => Promise.reject(new Error('denied'))) },
    })

    await expect(requestPersistentStorage()).resolves.toBe(false)
  })
})
