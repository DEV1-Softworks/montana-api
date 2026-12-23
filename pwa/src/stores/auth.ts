import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import * as authApi from '@/api/auth'
import { clearCache } from '@/lib/cache'
import { kvDelete, kvGet, kvSet, requestPersistentStorage } from '@/lib/db'
import { newId } from '@/lib/id'
import { discardUserChanges, enqueue, flush } from '@/lib/outbox'

const TOKEN_KEY = 'auth.token'
/** Email of the account whose changes are in the outbox. */
const ACCOUNT_KEY = 'auth.account'
const DEVICE_KEY = 'device.id'

function accountKey(email: string): string {
  return email.trim().toLowerCase()
}

export interface RegisterInput {
  name: string
  email: string
  password: string
  passwordConfirmation: string
}

export const useAuthStore = defineStore('auth', () => {
  const token = ref<string | null>(null)
  const deviceId = ref('')
  /** The API rejected the saved token; the user must sign in again. */
  const sessionExpired = ref(false)
  /** The account that was signed in here was just deleted, at its owner's request. */
  const accountDeleted = ref(false)

  const isAuthenticated = computed(() => token.value !== null)

  /** Load the saved session so the app opens signed in, even with no signal. */
  async function restore(): Promise<void> {
    token.value = (await kvGet<string>(TOKEN_KEY)) ?? null

    let id = await kvGet<string>(DEVICE_KEY)

    if (!id) {
      // Identifies this installation; the API names the token after it.
      id = `pwa-${newId()}`
      await kvSet(DEVICE_KEY, id)
    }

    deviceId.value = id
  }

  /**
   * Changes and saved data left from an expired session belong to that
   * account: they are only kept if the same account signs in again. Another
   * account never sends the changes or sees the data.
   */
  async function startSession(newToken: string, email: string): Promise<void> {
    const account = accountKey(email)

    if ((await kvGet<string>(ACCOUNT_KEY)) !== account) {
      await discardUserChanges()
      await clearCache()
    }

    await kvSet(ACCOUNT_KEY, account)
    await kvSet(TOKEN_KEY, newToken)
    token.value = newToken
    sessionExpired.value = false
    accountDeleted.value = false
    void requestPersistentStorage()
    // Changes queued before the session expired can go out now.
    void flush()
  }

  async function login(email: string, password: string): Promise<void> {
    await startSession(await authApi.login({ email, password, deviceId: deviceId.value }), email)
  }

  async function register(input: RegisterInput): Promise<void> {
    await startSession(await authApi.register({ ...input, deviceId: deviceId.value }), input.email)
  }

  /**
   * Choose a new password with an emailed link. The API ends every session
   * of that account, so if it is the one signed in here, it has to sign in
   * again; its unsent changes are kept for then. Another account stays
   * signed in.
   */
  async function resetPassword(input: authApi.PasswordReset): Promise<void> {
    await authApi.resetPassword(input)

    if (token.value !== null && (await kvGet<string>(ACCOUNT_KEY)) === accountKey(input.email)) {
      await expireSession()
    }
  }

  /**
   * Change the password of the account signed in here, which stays signed
   * in. The API ends its sessions on other devices.
   */
  async function changePassword(input: authApi.PasswordChange): Promise<void> {
    await authApi.changePassword(token.value ?? '', input)
  }

  /**
   * Delete the account signed in here, for good. Once the API has, nothing
   * of it stays on the device: there is no session left to revoke, and its
   * saved data and unsent changes are nobody's.
   */
  async function deleteAccount(password: string): Promise<void> {
    await authApi.deleteAccount(token.value ?? '', password)

    accountDeleted.value = true
    token.value = null
    await kvDelete(TOKEN_KEY)
    await kvDelete(ACCOUNT_KEY)
    await discardUserChanges()
    await clearCache()
  }

  /**
   * Sign out on this device right away, signal or not. Unsent changes and
   * cached data are removed so the next person starts clean, and revoking
   * the token on the API waits in the outbox until there is a connection.
   */
  async function logout(): Promise<void> {
    const current = token.value
    token.value = null
    await kvDelete(TOKEN_KEY)
    await kvDelete(ACCOUNT_KEY)
    await discardUserChanges()
    await clearCache()

    if (current) {
      await enqueue({
        method: 'POST',
        path: authApi.LOGOUT_PATH,
        token: current,
        label: 'Cerrar sesión',
      })
    }
  }

  /**
   * The API rejected the token (revoked or expired). Keep unsent changes so
   * they go out after the user signs in again.
   */
  async function expireSession(): Promise<void> {
    token.value = null
    sessionExpired.value = true
    await kvDelete(TOKEN_KEY)
  }

  return {
    token,
    deviceId,
    sessionExpired,
    accountDeleted,
    isAuthenticated,
    restore,
    login,
    register,
    resetPassword,
    changePassword,
    deleteAccount,
    logout,
    expireSession,
  }
})
