import { useCachedResource, type CachedResource } from '@/lib/cache'
import { ApiError } from '@/lib/http'
import { useAuthStore } from '@/stores/auth'

/**
 * Data that belongs to the signed-in account, saved on the device and
 * refreshed from the API (see useCachedResource). If the API rejects the
 * session token, the session ends and the user is asked to sign in again.
 */
export function useAccountResource<T>(
  key: string,
  load: (token: string) => Promise<T>,
): CachedResource<T> {
  const auth = useAuthStore()

  return useCachedResource(key, async () => {
    try {
      return await load(auth.token ?? '')
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        await auth.expireSession()
      }

      throw error
    }
  })
}
