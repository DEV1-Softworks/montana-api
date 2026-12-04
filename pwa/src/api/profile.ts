import { ApiError, request } from '@/lib/http'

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
  profile: Profile | null
}

/**
 * The signed-in user with their profile, or null when they haven't created
 * a profile yet (the API answers 404 in that case).
 */
export async function fetchCurrentUser(token: string): Promise<CurrentUser | null> {
  try {
    const response = await request<{ data: CurrentUser }>('/user/profile', { token })

    return response.data
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      return null
    }

    throw error
  }
}
