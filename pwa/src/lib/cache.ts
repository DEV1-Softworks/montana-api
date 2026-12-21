import { getCurrentScope, onScopeDispose, ref, shallowRef, type Ref, type ShallowRef } from 'vue'
import { getDb, type CacheEntry } from './db'

type CacheListener = (entry: CacheEntry) => void

/** Resources on screen, by cache key, so a change to their saved copy shows at once. */
const listeners = new Map<string, Set<CacheListener>>()

/** How many accepted changes each saved copy has had, by cache key (see refresh). */
const changeCounts = new Map<string, number>()

export async function readCache<T>(key: string): Promise<CacheEntry<T> | undefined> {
  return (await (await getDb()).get('cache', key)) as CacheEntry<T> | undefined
}

export async function writeCache<T>(key: string, data: T): Promise<CacheEntry<T>> {
  const entry: CacheEntry<T> = { key, data, storedAt: Date.now() }
  await (await getDb()).put('cache', entry)

  return entry
}

/**
 * Change a saved copy to match a change the API has accepted, e.g. drop a
 * player from a saved roster once the API removed them. It keeps the time
 * the copy was fetched, and screens showing it update at once. Nothing
 * happens when nothing is saved under the key.
 */
export async function updateCache<T>(key: string, change: (data: T) => T): Promise<void> {
  changeCounts.set(key, (changeCounts.get(key) ?? 0) + 1)

  const tx = (await getDb()).transaction('cache', 'readwrite')
  const saved = (await tx.store.get(key)) as CacheEntry<T> | undefined

  if (!saved) {
    await tx.done

    return
  }

  const updated: CacheEntry<T> = { ...saved, data: change(saved.data) }
  await tx.store.put(updated)
  await tx.done

  listeners.get(key)?.forEach((listener) => listener(updated))
}

function listen(key: string, listener: CacheListener): () => void {
  const forKey = listeners.get(key) ?? new Set()
  forKey.add(listener)
  listeners.set(key, forKey)

  return () => {
    forKey.delete(listener)

    if (forKey.size === 0) {
      listeners.delete(key)
    }
  }
}

/** Forget one saved copy, e.g. of something that no longer exists. */
export async function removeCache(key: string): Promise<void> {
  await (await getDb()).delete('cache', key)
}

/** Forget every cached API response (on sign-out, so the next user starts clean). */
export async function clearCache(): Promise<void> {
  await (await getDb()).clear('cache')
}

export interface CachedResource<T> {
  /** Latest known data: from the device first, then from the API. */
  data: ShallowRef<T | undefined>
  /** When `data` was fetched from the API; null until something is known. */
  storedAt: Ref<number | null>
  /** True while asking the API for fresh data. */
  refreshing: Ref<boolean>
  /** Why the last refresh failed; null when it worked. */
  error: ShallowRef<unknown>
  /** Show the saved copy right away, then refresh from the API. */
  load: () => Promise<void>
  refresh: () => Promise<void>
}

/**
 * Stale-while-revalidate: the screen never waits for the network when the
 * device already has a copy. If the refresh fails (no signal, timeout) the
 * saved copy stays on screen and `error` says why.
 */
export function useCachedResource<T>(key: string, loader: () => Promise<T>): CachedResource<T> {
  const data = shallowRef<T>()
  const storedAt = ref<number | null>(null)
  const refreshing = ref(false)
  const error = shallowRef<unknown>(null)

  // Follow changes made to the saved copy elsewhere (see updateCache) while
  // the screen is open.
  if (getCurrentScope()) {
    onScopeDispose(
      listen(key, (entry) => {
        data.value = entry.data as T
      }),
    )
  }

  /** Refreshes are numbered as they start, to know which answer is newer. */
  let started = 0
  let newestShown = 0

  /**
   * The API's data, from after every change it has accepted. On a slow
   * connection it can read the data, accept a change, and have the two
   * answers arrive the other way round: the data would undo the change on
   * this device. So if a change was accepted meanwhile, ask again.
   */
  async function loadSettled(): Promise<T> {
    for (;;) {
      const changes = changeCounts.get(key)
      const fresh = await loader()

      if (changeCounts.get(key) === changes) {
        return fresh
      }
    }
  }

  async function refresh(): Promise<void> {
    const turn = ++started
    refreshing.value = true

    try {
      const fresh = await loadSettled()

      // A refresh that started later has already answered.
      if (turn < newestShown) {
        return
      }

      newestShown = turn
      const entry = await writeCache(key, fresh)
      data.value = fresh
      storedAt.value = entry.storedAt
      error.value = null
    } catch (caught) {
      error.value = caught
    } finally {
      refreshing.value = false
    }
  }

  async function load(): Promise<void> {
    const cached = await readCache<T>(key)

    if (cached) {
      data.value = cached.data
      storedAt.value = cached.storedAt
    }

    await refresh()
  }

  return { data, storedAt, refreshing, error, load, refresh }
}
