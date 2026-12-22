import { updateCache } from '@/lib/cache'
import type { OutboxEntry } from '@/lib/db'
import { ApiError, READ_TIMEOUT_MS, request } from '@/lib/http'
import type { NewChange } from '@/lib/outbox'
import { isRecord } from '@/lib/records'

export const SAVE_PROFILE_PATH = '/user/profile'

/** The signed-in user's profile. The codes are explained in profileCodes. */
export interface Profile {
  first_name: string
  last_name: string
  /** A calendar date, "1990-01-01". */
  birth_date: string
  phone: string
  /** Sent as text ("7") by API versions before the codes were listed. */
  bloodtype: number | string
  /** Null in profiles made before these were asked for. */
  gender: number | null
  country: number | null
  state: number | null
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

/** What the user fills in to create or change their profile. */
export interface ProfileFields {
  first_name: string
  last_name: string
  /** A calendar date, "1990-01-01". */
  birth_date: string
  /** Ten digits, "5512345678". */
  phone: string
  bloodtype: number
  gender: number
  country: number
  state: number
}

/**
 * The change that creates the signed-in user's profile, or replaces it, for
 * the outbox. The API answers with the user and their new profile (see
 * rememberSavedProfile).
 */
export function saveProfile(profile: ProfileFields): NewChange {
  return {
    method: 'POST',
    path: SAVE_PROFILE_PATH,
    // A plain copy: IndexedDB can't store a reactive proxy.
    body: {
      first_name: profile.first_name,
      last_name: profile.last_name,
      birth_date: profile.birth_date,
      phone: profile.phone,
      bloodtype: profile.bloodtype,
      gender: profile.gender,
      country: profile.country,
      state: profile.state,
    },
    label: 'Guardar tu perfil',
  }
}

function isSaveProfile(entry: OutboxEntry): boolean {
  return entry.method === 'POST' && entry.path === SAVE_PROFILE_PATH
}

const TEXT_FIELDS = ['first_name', 'last_name', 'birth_date', 'phone'] as const
const CODE_FIELDS = ['bloodtype', 'gender', 'country', 'state'] as const

function isProfileFields(value: unknown): value is ProfileFields {
  return (
    isRecord(value) &&
    TEXT_FIELDS.every((field) => typeof value[field] === 'string') &&
    CODE_FIELDS.every((field) => typeof value[field] === 'number')
  )
}

/**
 * The profile as the user last saved it on this device, while it waits in
 * the outbox; null when no change to it is waiting.
 */
export function profileBeingSaved(entries: OutboxEntry[]): ProfileFields | null {
  const latest = entries.filter(isSaveProfile).at(-1)

  return latest && isProfileFields(latest.body) ? latest.body : null
}

function isCurrentUser(value: unknown): value is CurrentUser {
  return (
    isRecord(value) &&
    typeof value.id === 'number' &&
    typeof value.name === 'string' &&
    typeof value.email === 'string' &&
    isRecord(value.profile)
  )
}

/**
 * Once the API has saved the profile, keep the user as it answered, so the
 * new profile shows at once, even without signal. Other changes are left
 * alone, and so is an answer without the user (an older API's): the saved
 * user catches up on its next refresh.
 */
export async function rememberSavedProfile(entry: OutboxEntry, response: unknown): Promise<void> {
  const user = isRecord(response) ? response.data : undefined

  if (!isSaveProfile(entry) || !isCurrentUser(user)) {
    return
  }

  await updateCache<CurrentUser>(CURRENT_USER_KEY, () => user)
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
 * What a user is called. A tournament's public page gets one name alone:
 * nothing that says who they are in the app.
 */
export type PlayerNames = Pick<PublicUser, 'name'> &
  Partial<Pick<PublicUser, 'first_name' | 'last_name'>>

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
