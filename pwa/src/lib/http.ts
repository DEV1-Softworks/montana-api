import { reportNetworkFailure, reportNetworkSuccess } from './connectivity'

export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? '/api/v1'

/** Reads give up sooner than writes: a stale cached copy can be shown instead. */
export const READ_TIMEOUT_MS = 10_000
export const WRITE_TIMEOUT_MS = 20_000

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE'

export interface RequestOptions {
  method?: HttpMethod
  body?: unknown
  token?: string | null
  idempotencyKey?: string
  timeoutMs?: number
}

export type NetworkFailure = 'offline' | 'timeout' | 'failed'

/** The request never got an answer: no signal, too slow, or the connection dropped. */
export class NetworkError extends Error {
  readonly reason: NetworkFailure

  constructor(reason: NetworkFailure) {
    super(`Network request ${reason}`)
    this.name = 'NetworkError'
    this.reason = reason
  }
}

/** The API answered with an error status. */
export class ApiError extends Error {
  readonly status: number
  readonly body: unknown

  constructor(status: number, body: unknown) {
    super(`API responded ${status}`)
    this.name = 'ApiError'
    this.status = status
    this.body = body
  }

  /** Validation errors from `{ success: false, error: { field: ["message"] } }`. */
  get fieldErrors(): Record<string, string[]> {
    const error = isRecord(this.body) ? this.body.error : undefined

    if (!isRecord(error)) {
      return {}
    }

    const fields: Record<string, string[]> = {}

    for (const [field, messages] of Object.entries(error)) {
      if (Array.isArray(messages)) {
        fields[field] = messages.filter((message): message is string => typeof message === 'string')
      }
    }

    return fields
  }

  /** The API's own message (`message`, or `error` when it is a string), if any. */
  get serverMessage(): string | null {
    if (!isRecord(this.body)) {
      return null
    }

    if (typeof this.body.message === 'string') {
      return this.body.message
    }

    return typeof this.body.error === 'string' ? this.body.error : null
  }

  /** Worth retrying later: the server or the path to it had a temporary problem. */
  get isRetryable(): boolean {
    return this.status === 408 || this.status === 425 || this.status === 429 || this.status >= 500
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

async function parseBody(response: Response): Promise<unknown> {
  const text = await response.text()

  if (text === '') {
    return null
  }

  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = options.method ?? 'GET'
  const timeoutMs = options.timeoutMs ?? (method === 'GET' ? READ_TIMEOUT_MS : WRITE_TIMEOUT_MS)

  // Fail fast when the device itself says it has no network.
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    reportNetworkFailure()
    throw new NetworkError('offline')
  }

  const headers: Record<string, string> = { Accept: 'application/json' }

  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json'
  }

  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`
  }

  if (options.idempotencyKey) {
    headers['Idempotency-Key'] = options.idempotencyKey
  }

  const controller = new AbortController()
  // The timeout covers the whole exchange, body included: on a weak signal
  // the body can trickle in long after the headers.
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  let response: Response
  let data: unknown

  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers,
      body: options.body === undefined ? null : JSON.stringify(options.body),
      signal: controller.signal,
    })
    data = await parseBody(response)
  } catch {
    reportNetworkFailure()
    throw new NetworkError(controller.signal.aborted ? 'timeout' : 'failed')
  } finally {
    clearTimeout(timer)
  }

  reportNetworkSuccess()

  if (!response.ok) {
    throw new ApiError(response.status, data)
  }

  return data as T
}
