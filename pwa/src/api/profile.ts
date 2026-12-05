import { request } from '@/lib/http'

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
