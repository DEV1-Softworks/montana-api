import { ref, shallowRef } from 'vue'
import { onReconnect } from './connectivity'
import { getDb, type MutationMethod, type OutboxEntry } from './db'
import { ApiError, NetworkError, request } from './http'
import { newId } from './id'

/**
 * Changes made on the device are stored here first and sent to the API in
 * the order they were made, so nothing is lost when the signal drops at the
 * field. Each change keeps the same Idempotency-Key on every retry so the
 * API can recognise a request it already processed.
 */

export const pendingCount = ref(0)
/** The user's changes waiting to be sent, oldest first. */
export const pendingEntries = shallowRef<OutboxEntry[]>([])
export const failedEntries = shallowRef<OutboxEntry[]>([])
export const syncing = ref(false)

export const RETRY_DELAYS_MS = [2_000, 5_000, 15_000, 30_000, 60_000]

export interface NewChange {
  method: MutationMethod
  path: string
  body?: unknown
  /** Kept on the device with the change, never sent (see OutboxEntry). */
  details?: unknown
  label: string
  token?: string
}

interface OutboxOptions {
  /** Current session token, or null when signed out. */
  getToken: () => string | null
  /** Called when the API rejects the session token (401). */
  onUnauthorized: () => void
  /**
   * Called once the API has accepted a change, with the API's response,
   * e.g. to update saved data to match.
   */
  onSent?: (entry: OutboxEntry, response: unknown) => void | Promise<void>
}

let options: OutboxOptions = { getToken: () => null, onUnauthorized: () => {} }
let running: Promise<void> | null = null
/** A flush was requested during a run (e.g. a new change came in). */
let flushAgain = false
let retryTimer: ReturnType<typeof setTimeout> | null = null
let stopListening: (() => void) | null = null

export function configureOutbox(next: OutboxOptions): void {
  options = next
}

export function retryDelay(attempts: number): number {
  const index = Math.min(Math.max(attempts, 1), RETRY_DELAYS_MS.length) - 1

  return RETRY_DELAYS_MS[index]!
}

function describe(error: unknown): string {
  if (error instanceof ApiError) {
    const firstFieldError = Object.values(error.fieldErrors)[0]?.[0]

    return firstFieldError ?? error.serverMessage ?? `Error ${error.status}`
  }

  if (error instanceof NetworkError) {
    return error.reason === 'timeout' ? 'La conexión tardó demasiado' : 'Sin conexión'
  }

  return 'Error desconocido'
}

export async function refreshCounts(): Promise<void> {
  // Entries with their own token are housekeeping (revoking a signed-out
  // session), not the user's changes, so they are not counted or listed.
  const entries = (await (await getDb()).getAllFromIndex('outbox', 'byCreatedAt')).filter(
    (entry) => !entry.token,
  )
  pendingEntries.value = entries.filter((entry) => entry.status === 'pending')
  pendingCount.value = pendingEntries.value.length
  failedEntries.value = entries.filter((entry) => entry.status === 'failed')
}

/**
 * Save an entry at the end of the queue. Its time is nudged past the newest
 * entry, so changes made within the same millisecond, or after the phone's
 * clock moved back, still go out in the order they were made.
 */
async function putLast(entry: OutboxEntry): Promise<OutboxEntry> {
  const tx = (await getDb()).transaction('outbox', 'readwrite')
  const newest = await tx.store.index('byCreatedAt').openCursor(null, 'prev')
  const placed = { ...entry, createdAt: Math.max(Date.now(), (newest?.value.createdAt ?? 0) + 1) }

  await tx.store.put(placed)
  await tx.done

  return placed
}

/** Store a change and try to send it right away. */
export async function enqueue(change: NewChange): Promise<OutboxEntry> {
  const entry = await putLast({
    ...change,
    id: newId(),
    idempotencyKey: newId(),
    createdAt: 0,
    attempts: 0,
    status: 'pending',
  })

  await refreshCounts()
  void flush()

  return entry
}

/** Try again after the backoff for this attempt, or later if the API asked for it. */
function scheduleRetry(attempts: number, error: unknown): void {
  const requested = error instanceof ApiError ? (error.retryAfterMs ?? 0) : 0

  cancelRetry()
  retryTimer = setTimeout(
    () => {
      retryTimer = null
      void flush()
    },
    Math.max(retryDelay(attempts), requested),
  )
}

function cancelRetry(): void {
  if (retryTimer !== null) {
    clearTimeout(retryTimer)
    retryTimer = null
  }
}

/**
 * Send every pending change, oldest first. Calls made while a run is in
 * progress share it, and the run goes round again to pick up changes that
 * were queued after it started.
 */
export function flush(): Promise<void> {
  if (running) {
    flushAgain = true

    return running
  }

  running = (async () => {
    let unblocked: boolean

    do {
      flushAgain = false
      unblocked = await send()
    } while (unblocked && flushAgain)
  })().finally(() => {
    running = null
  })

  return running
}

/**
 * Save a failed attempt, unless the entry was removed while its request was
 * in flight (the user signed out): writing it back would resurrect a change
 * that is no longer theirs to send. Returns whether the entry still exists.
 */
async function recordAttempt(entry: OutboxEntry): Promise<boolean> {
  const tx = (await getDb()).transaction('outbox', 'readwrite')
  const exists = (await tx.store.getKey(entry.id)) !== undefined

  if (exists) {
    await tx.store.put(entry)
  }

  await tx.done

  return exists
}

/**
 * Let the app update its saved data to match a change the API accepted.
 * The change is already sent, so a problem here must not count against it.
 */
async function afterSent(entry: OutboxEntry, response: unknown): Promise<void> {
  try {
    await options.onSent?.(entry, response)
  } catch {
    // The saved data catches up on its next refresh from the API.
  }
}

/**
 * One pass over the queue. Returns false when it had to stop because the
 * API can't be reached or rejected the session; going round again would
 * only fail the same way.
 */
async function send(): Promise<boolean> {
  syncing.value = true
  cancelRetry()

  try {
    const db = await getDb()
    const entries = (await db.getAllFromIndex('outbox', 'byCreatedAt')).filter(
      (entry) => entry.status === 'pending',
    )

    for (const entry of entries) {
      const token = entry.token ?? options.getToken()

      if (!token) {
        // Signed out: the user's changes wait until someone signs in again.
        continue
      }

      let response: unknown

      try {
        response = await request(entry.path, {
          method: entry.method,
          body: entry.body,
          token,
          idempotencyKey: entry.idempotencyKey,
        })
      } catch (error) {
        const attempts = entry.attempts + 1

        if (error instanceof ApiError && error.status === 401) {
          if (entry.token) {
            // A token we were revoking is already invalid: nothing left to do.
            await db.delete('outbox', entry.id)
            continue
          }

          if (!(await recordAttempt({ ...entry, attempts, error: describe(error) }))) {
            continue
          }

          options.onUnauthorized()

          return false
        }

        if (error instanceof NetworkError || (error instanceof ApiError && error.isRetryable)) {
          if (!(await recordAttempt({ ...entry, attempts, error: describe(error) }))) {
            continue
          }

          scheduleRetry(attempts, error)

          if (entry.token) {
            // Housekeeping doesn't depend on the user's changes, or they on
            // it: don't let it hold them up.
            continue
          }

          // Stop here so the user's later changes never overtake this one.
          return false
        }

        // The API rejected the change (validation, not found, forbidden...).
        // Retrying would fail the same way, so set it aside for the user.
        await recordAttempt({ ...entry, attempts, status: 'failed', error: describe(error) })
        continue
      }

      await db.delete('outbox', entry.id)
      await afterSent(entry, response)
    }

    return true
  } finally {
    syncing.value = false
    await refreshCounts()
  }
}

/** Put a failed change back in the queue and try again. */
export async function retryFailed(id: string): Promise<void> {
  const entry = await (await getDb()).get('outbox', id)

  if (entry) {
    await putLast({ ...entry, status: 'pending' })
    await refreshCounts()
    void flush()
  }
}

/** Drop a failed change the user no longer wants to send. */
export async function dismissFailed(id: string): Promise<void> {
  await (await getDb()).delete('outbox', id)
  await refreshCounts()
}

/**
 * Remove the signed-in user's unsent changes (on sign-out). Entries that
 * carry their own token, such as a pending token revocation, are kept.
 */
export async function discardUserChanges(): Promise<void> {
  const db = await getDb()
  const entries = await db.getAll('outbox')

  await Promise.all(
    entries.filter((entry) => !entry.token).map((entry) => db.delete('outbox', entry.id)),
  )
  await refreshCounts()
}

function onVisible(): void {
  if (document.visibilityState === 'visible') {
    void flush()
  }
}

/** Send queued changes now, whenever the connection comes back, and whenever the app is reopened. */
export function startOutbox(): void {
  if (stopListening) {
    return
  }

  const unsubscribe = onReconnect(() => void flush())
  document.addEventListener('visibilitychange', onVisible)
  stopListening = () => {
    unsubscribe()
    document.removeEventListener('visibilitychange', onVisible)
  }

  void refreshCounts().then(() => flush())
}

/** Reset module state between tests. */
export function stopOutbox(): void {
  stopListening?.()
  stopListening = null
  cancelRetry()
  running = null
  flushAgain = false
  options = { getToken: () => null, onUnauthorized: () => {} }
  pendingCount.value = 0
  pendingEntries.value = []
  failedEntries.value = []
  syncing.value = false
}
