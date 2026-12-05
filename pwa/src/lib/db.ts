import { openDB, type DBSchema, type IDBPDatabase } from 'idb'

export type MutationMethod = 'POST' | 'PUT' | 'DELETE'

/** A change made on the device, waiting to be sent to the API. */
export interface OutboxEntry {
  id: string
  method: MutationMethod
  path: string
  body?: unknown
  /**
   * Kept with the change on the device and never sent: what the app needs
   * to show the change before the API has it, e.g. the name of a player
   * being added.
   */
  details?: unknown
  /** Sent as the Idempotency-Key header; the same on every retry. */
  idempotencyKey: string
  /** Short description shown to the user, e.g. "Crear equipo". */
  label: string
  /**
   * When the change was made, in ms. Also its place in the queue, so it is
   * unique and always later than every change queued before it.
   */
  createdAt: number
  attempts: number
  status: 'pending' | 'failed'
  error?: string
  /**
   * Token to send instead of the current session's. Used to revoke a token
   * after the user has already signed out on the device.
   */
  token?: string
}

export interface CacheEntry<T = unknown> {
  key: string
  data: T
  storedAt: number
}

interface MontanaDB extends DBSchema {
  kv: { key: string; value: unknown }
  cache: { key: string; value: CacheEntry }
  outbox: { key: string; value: OutboxEntry; indexes: { byCreatedAt: number } }
}

const DB_NAME = 'montana'
const DB_VERSION = 1

let dbPromise: Promise<IDBPDatabase<MontanaDB>> | null = null

export function getDb(): Promise<IDBPDatabase<MontanaDB>> {
  dbPromise ??= openDB<MontanaDB>(DB_NAME, DB_VERSION, {
    upgrade(db) {
      db.createObjectStore('kv')
      db.createObjectStore('cache', { keyPath: 'key' })
      const outbox = db.createObjectStore('outbox', { keyPath: 'id' })
      outbox.createIndex('byCreatedAt', 'createdAt')
    },
  })

  return dbPromise
}

/** Forget the open connection (tests swap in a fresh IndexedDB). */
export function resetDbConnection(): void {
  dbPromise = null
}

export async function kvGet<T>(key: string): Promise<T | undefined> {
  return (await (await getDb()).get('kv', key)) as T | undefined
}

export async function kvSet(key: string, value: unknown): Promise<void> {
  await (await getDb()).put('kv', value, key)
}

export async function kvDelete(key: string): Promise<void> {
  await (await getDb()).delete('kv', key)
}

/**
 * Ask the browser not to evict our data under storage pressure. Without it,
 * a phone low on space may wipe the offline cache and queued changes.
 */
export async function requestPersistentStorage(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.storage?.persist) {
    return false
  }

  try {
    return await navigator.storage.persist()
  } catch {
    return false
  }
}
