import { ApiError, READ_TIMEOUT_MS, request } from '@/lib/http'

export interface Profile {
  first_name: string
  last_name: string
  birth_date: string
  phone: string
}

export interface CurrentUser {
  id: number
  name: string
  email: string
  /** Null until the user creates their profile. */
  profile: Profile | null
}

/**
 * Where the signed-in user is saved on the device. Earlier versions saved
 * `null` under another key for users without a profile; this key only ever
 * holds a CurrentUser.
 */
export const CURRENT_USER_KEY = 'me'

/** The signed-in user, with their profile once they create one. */
export async function fetchCurrentUser(token: string): Promise<CurrentUser> {
  const response = await request<{ data: CurrentUser }>('/user', { token })

  return response.data
}

/** What other users may see of someone: their names, never their email or phone. */
export interface PublicUser {
  id: number
  name: string
  /** From their profile; null until they create one. */
  first_name: string | null
  last_name: string | null
}

/**
 * Someone found by their exact email, or null when nobody has it. A POST,
 * so the email stays out of URLs, but only a read: it needs a connection
 * and is never queued.
 */
export async function lookUpUser(token: string, email: string): Promise<PublicUser | null> {
  try {
    const response = await request<{ data: PublicUser }>('/users/lookup', {
      method: 'POST',
      body: { email },
      token,
      timeoutMs: READ_TIMEOUT_MS,
    })

    return response.data
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      return null
    }

    throw error
  }
}
