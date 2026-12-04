import { request } from '@/lib/http'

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

/** API path that revokes the token used to call it. */
export const LOGOUT_PATH = '/logout'
