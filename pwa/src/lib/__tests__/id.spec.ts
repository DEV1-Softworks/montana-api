import { describe, expect, it, vi } from 'vitest'
import { newId } from '../id'

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

describe('newId', () => {
  it('returns a v4 UUID', () => {
    expect(newId()).toMatch(UUID_V4)
  })

  it('returns a different id each time', () => {
    expect(newId()).not.toBe(newId())
  })

  it('builds a v4 UUID itself where crypto.randomUUID is missing (plain HTTP)', () => {
    const realCrypto = globalThis.crypto
    vi.stubGlobal('crypto', {
      getRandomValues: (bytes: Uint8Array<ArrayBuffer>) => realCrypto.getRandomValues(bytes),
    })

    expect(newId()).toMatch(UUID_V4)
  })
})
