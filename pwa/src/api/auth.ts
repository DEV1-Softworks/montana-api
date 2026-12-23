import { ApiError, request } from '@/lib/http'
import { isRecord } from '@/lib/records'
import type { CurrentUser } from './profile'

interface TokenResponse {
  success: boolean
  access_token: string
}

export interface Credentials {
  email: string
  password: string
  deviceId: string
}

export interface Registration extends Credentials {
  name: string
  passwordConfirmation: string
}

/** Returns a Sanctum personal access token. */
export async function login({ email, password, deviceId }: Credentials): Promise<string> {
  const response = await request<TokenResponse>('/login', {
    method: 'POST',
    body: { email, password, device_id: deviceId },
  })

  return response.access_token
}

/** Creates the account and returns a Sanctum personal access token for it. */
export async function register(input: Registration): Promise<string> {
  const response = await request<TokenResponse>('/register', {
    method: 'POST',
    body: {
      name: input.name,
      email: input.email,
      password: input.password,
      c_password: input.passwordConfirmation,
      device_id: input.deviceId,
    },
  })

  return response.access_token
}

/**
 * Asks for an email with a link to choose a new password. The API answers
 * the same whether or not the email has an account.
 */
export async function requestPasswordReset(email: string): Promise<void> {
  await request('/password/forgot', { method: 'POST', body: { email } })
}

export interface PasswordReset {
  email: string
  /** From the emailed link; it works once. */
  token: string
  password: string
  passwordConfirmation: string
}

/** Sets a new password, which ends every session of the account. */
export async function resetPassword(input: PasswordReset): Promise<void> {
  await request('/password/reset', {
    method: 'POST',
    body: {
      email: input.email,
      token: input.token,
      password: input.password,
      c_password: input.passwordConfirmation,
    },
  })
}

export interface AccountDetails {
  name: string
  email: string
  /** The one the account has. The API asks for it when the email changes. */
  currentPassword?: string
}

/**
 * Changes the signed-in account's name, its email or both, and returns the
 * account as it is now. The email is the one they sign in with from then
 * on. It needs a connection, like the rest of what the account screen does.
 */
export async function updateAccount(token: string, input: AccountDetails): Promise<CurrentUser> {
  const response = await request<{ data: CurrentUser }>('/user', {
    method: 'PUT',
    token,
    body: {
      name: input.name,
      email: input.email,
      ...(input.currentPassword ? { current_password: input.currentPassword } : {}),
    },
  })

  return response.data
}

export interface PasswordChange {
  /** The one the account has, which the API checks. */
  currentPassword: string
  password: string
  passwordConfirmation: string
}

/**
 * Changes the signed-in account's password. This session stays; the API
 * ends the account's other ones. It needs a connection, like deleting the
 * account: a password never waits in the outbox.
 */
export async function changePassword(token: string, input: PasswordChange): Promise<void> {
  await request('/user/password', {
    method: 'PUT',
    token,
    body: {
      current_password: input.currentPassword,
      password: input.password,
      c_password: input.passwordConfirmation,
    },
  })
}

/**
 * What an account has to let go of before it can be deleted: the teams it
 * captains and the leagues it is responsible for, which are other
 * people's too.
 */
export interface AccountHoldings {
  teams: { id: number; team_name: string }[]
  leagues: { id: number; league_name: string }[]
}

/**
 * What the API said the account still runs, when it refused to delete it
 * for that (a 409), or null for any other answer.
 */
export function accountHoldings(error: unknown): AccountHoldings | null {
  if (!(error instanceof ApiError) || error.status !== 409 || !isRecord(error.body)) {
    return null
  }

  const data = error.body.data

  if (!isRecord(data) || !Array.isArray(data.teams) || !Array.isArray(data.leagues)) {
    return null
  }

  return {
    teams: data.teams.filter(
      (team): team is AccountHoldings['teams'][number] =>
        isRecord(team) && typeof team.id === 'number' && typeof team.team_name === 'string',
    ),
    leagues: data.leagues.filter(
      (league): league is AccountHoldings['leagues'][number] =>
        isRecord(league) && typeof league.id === 'number' && typeof league.league_name === 'string',
    ),
  }
}

/**
 * Deletes the signed-in account for good, with its profile, its place in
 * its teams and what was noted of it in matches. The API asks for the
 * password, and refuses while the account captains a team or is
 * responsible for a league (see accountHoldings).
 */
export async function deleteAccount(token: string, password: string): Promise<void> {
  await request('/user', { method: 'DELETE', token, body: { password } })
}

/** API path that revokes the token used to call it. */
export const LOGOUT_PATH = '/logout'
