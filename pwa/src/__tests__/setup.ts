import 'fake-indexeddb/auto'
import { enableAutoUnmount } from '@vue/test-utils'
import { IDBFactory as FakeIDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, vi } from 'vitest'
import { resetConnectivity } from '@/lib/connectivity'
import { resetDbConnection } from '@/lib/db'
import { stopOutbox } from '@/lib/outbox'
import { setDeviceOnline } from './helpers'
import { resetPwaRegister } from './stubs/pwa-register'

beforeEach(() => {
  // A brand-new, empty IndexedDB for every test.
  globalThis.indexedDB = new FakeIDBFactory() as unknown as IDBFactory
  resetDbConnection()
  setDeviceOnline(true)
  resetConnectivity(true)
  stopOutbox()
  resetPwaRegister()
})

// Unmount components after each test so their timers and listeners go too.
enableAutoUnmount(afterEach)

afterEach(() => {
  vi.useRealTimers()
})
