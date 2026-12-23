import type { VueWrapper } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { ana, fakeApi, ok } from '@/__tests__/api'
import { deferred, mountApp } from '@/__tests__/app'
import {
  failingFetch,
  jsonResponse,
  sentHeaders,
  setDeviceOnline,
  settle,
} from '@/__tests__/helpers'
import { CURRENT_USER_KEY, type CurrentUser } from '@/api/profile'
import { readCache, writeCache } from '@/lib/cache'
import { getDb, kvGet } from '@/lib/db'
import { pendingCount } from '@/lib/outbox'

const PATH = '/account'
const PASSWORD = 'secreto-de-ana'
const NEW_EMAIL = 'ana.lopez@example.com'

type Answers = NonNullable<Parameters<typeof fakeApi>[0]>
type Answer = Answers[string]

/**
 * The API with Ana signed in. A change to her account is answered as told,
 * or else with the account as the change leaves it.
 */
function api(changes?: Answer, reads: Answer = () => ok(ana)) {
  return fakeApi({
    '/user': (init) => {
      if (init.method !== 'PUT') {
        return reads(init)
      }

      const { name, email } = JSON.parse(String(init.body)) as { name: string; email: string }

      return changes ? changes(init) : ok({ ...ana, name, email })
    },
  })
}

const open = async () => await mountApp(PATH, { token: '1|abc' })

function sent(fetchMock: ReturnType<typeof fakeApi>) {
  return fetchMock.mock.calls.filter(
    ([url, init]) => String(url).endsWith('/user') && init?.method === 'PUT',
  )
}

const sentBody = (fetchMock: ReturnType<typeof fakeApi>, call = 0): unknown =>
  JSON.parse(String(sent(fetchMock)[call]![1]?.body))

const card = (wrapper: VueWrapper) => wrapper.get('[aria-labelledby="details-title"]')
const nameField = (wrapper: VueWrapper) => card(wrapper).get('input[autocomplete="name"]')
const emailField = (wrapper: VueWrapper) => card(wrapper).get('input[type="email"]')
const passwordField = (wrapper: VueWrapper) => card(wrapper).find('input[type="password"]')
const button = (wrapper: VueWrapper) => card(wrapper).get('button[type="submit"]')
const value = (field: ReturnType<typeof nameField>) => (field.element as HTMLInputElement).value
const fieldErrors = (wrapper: VueWrapper) =>
  card(wrapper)
    .findAll('.field__error')
    .map((error) => error.text())

/** The card once it shows the account. */
async function opened(): Promise<Awaited<ReturnType<typeof open>>> {
  const app = await open()
  await vi.waitFor(() => expect(card(app.wrapper).find('form').exists()).toBe(true))

  return app
}

async function save(
  wrapper: VueWrapper,
  typed: { name?: string; email?: string; password?: string } = {},
): Promise<void> {
  if (typed.name !== undefined) {
    await nameField(wrapper).setValue(typed.name)
  }

  if (typed.email !== undefined) {
    await emailField(wrapper).setValue(typed.email)
  }

  if (typed.password !== undefined) {
    await passwordField(wrapper).setValue(typed.password)
  }

  await card(wrapper).get('form').trigger('submit')
}

describe('AccountView, the name and the email', () => {
  it('shows the ones the account has, with nothing to save yet', async () => {
    const fetchMock = api()
    const { wrapper } = await opened()

    expect(card(wrapper).get('h2').text()).toBe('Tus datos')
    expect(value(nameField(wrapper))).toBe('Ana')
    expect(value(emailField(wrapper))).toBe('ana@example.com')
    // The password is only asked for a new email.
    expect(passwordField(wrapper).exists()).toBe(false)
    expect(button(wrapper).text()).toBe('Guardar cambios')
    expect(button(wrapper).attributes('disabled')).toBeDefined()

    // Enter in a field sends nothing either.
    await card(wrapper).get('form').trigger('submit')
    await settle()
    expect(sent(fetchMock)).toHaveLength(0)
    expect(card(wrapper).find('.alert').exists()).toBe(false)
  })

  it('changes the name without asking for the password', async () => {
    const answer = deferred<Response>()
    const fetchMock = api(() => answer.promise)
    const { wrapper, auth } = await opened()

    await nameField(wrapper).setValue('  Ana López ')
    expect(button(wrapper).attributes('disabled')).toBeUndefined()
    expect(passwordField(wrapper).exists()).toBe(false)
    await card(wrapper).get('form').trigger('submit')
    await vi.waitFor(() => expect(button(wrapper).text()).toBe('Guardando…'))
    // A second tap while it is on its way sends nothing more.
    await card(wrapper).get('form').trigger('submit')
    answer.resolve(ok({ ...ana, name: 'Ana López' }))

    await vi.waitFor(() =>
      expect(card(wrapper).get('.alert--success').text()).toBe('Tus datos se guardaron.'),
    )
    expect(sent(fetchMock)).toHaveLength(1)
    expect(sentBody(fetchMock)).toEqual({ name: 'Ana López', email: 'ana@example.com' })
    const headers = sentHeaders(fetchMock, fetchMock.mock.calls.indexOf(sent(fetchMock)[0]!))
    expect(headers.Authorization).toBe('Bearer 1|abc')
    expect(value(nameField(wrapper))).toBe('Ana López')
    expect(button(wrapper).attributes('disabled')).toBeDefined()
    // The copy saved on the device has it too, for every screen that shows it.
    await expect(readCache<CurrentUser>(CURRENT_USER_KEY)).resolves.toMatchObject({
      data: { id: 1, name: 'Ana López', email: 'ana@example.com' },
    })
    expect(auth.isAuthenticated).toBe(true)
    // It is not a change that waits.
    expect(pendingCount.value).toBe(0)
  })

  it('asks for the password once the email is another one, and only then', async () => {
    api()
    const { wrapper } = await opened()

    await emailField(wrapper).setValue(NEW_EMAIL)
    expect(passwordField(wrapper).exists()).toBe(true)
    expect(passwordField(wrapper).attributes('autocomplete')).toBe('current-password')
    expect(card(wrapper).text()).toContain('Para cambiar tu correo, confirma que eres tú.')

    // Back to the one they have, spaces aside: nothing to confirm.
    await emailField(wrapper).setValue(' ana@example.com ')
    expect(passwordField(wrapper).exists()).toBe(false)
    expect(button(wrapper).attributes('disabled')).toBeDefined()
  })

  it('changes the email with the password, and says which one signs in from now on', async () => {
    const fetchMock = api()
    const { wrapper, auth, router } = await opened()

    await emailField(wrapper).setValue(NEW_EMAIL)
    await save(wrapper, { password: PASSWORD })

    await vi.waitFor(() =>
      expect(card(wrapper).get('.alert--success').text()).toBe(
        `Tus datos se guardaron. Desde ahora inicias sesión con ${NEW_EMAIL}.`,
      ),
    )
    expect(sentBody(fetchMock)).toEqual({
      name: 'Ana',
      email: NEW_EMAIL,
      current_password: PASSWORD,
    })
    await vi.waitFor(() => expect(wrapper.get('header').text()).toContain(NEW_EMAIL))
    expect(value(emailField(wrapper))).toBe(NEW_EMAIL)
    // The password is left out of the form once it is used.
    expect(passwordField(wrapper).exists()).toBe(false)
    await emailField(wrapper).setValue('otra@example.com')
    expect(value(passwordField(wrapper))).toBe('')
    // This device knows the account by its new email: its changes stay its own.
    await expect(kvGet('auth.account')).resolves.toBe(NEW_EMAIL)
    expect(auth.isAuthenticated).toBe(true)
    expect(router.currentRoute.value.name).toBe('account')
    expect(pendingCount.value).toBe(0)
  })

  it('changes both at once', async () => {
    const fetchMock = api()
    const { wrapper } = await opened()

    await emailField(wrapper).setValue(NEW_EMAIL)
    await save(wrapper, { name: 'Ana López', password: PASSWORD })

    await vi.waitFor(() => expect(card(wrapper).find('.alert--success').exists()).toBe(true))
    expect(sentBody(fetchMock)).toEqual({
      name: 'Ana López',
      email: NEW_EMAIL,
      current_password: PASSWORD,
    })
  })

  it('stops saying it saved once something else is tried', async () => {
    api()
    const { wrapper } = await opened()

    await save(wrapper, { name: 'Ana López' })
    await vi.waitFor(() => expect(card(wrapper).find('.alert--success').exists()).toBe(true))

    await save(wrapper, { name: '' })

    expect(card(wrapper).find('.alert--success').exists()).toBe(false)
    expect(fieldErrors(wrapper)).toEqual(['Escribe tu nombre.'])
  })

  it('catches what is missing before asking the API', async () => {
    const fetchMock = api()
    const { wrapper } = await opened()

    await save(wrapper, { name: '   ', email: 'sin-arroba' })

    expect(fieldErrors(wrapper)).toEqual([
      'Escribe tu nombre.',
      'Escribe un correo electrónico válido.',
      'Escribe tu contraseña actual.',
    ])
    expect(sent(fetchMock)).toHaveLength(0)

    await save(wrapper, { name: 'Ana López', email: NEW_EMAIL, password: PASSWORD })
    await vi.waitFor(() => expect(card(wrapper).find('.alert--success').exists()).toBe(true))
    expect(fieldErrors(wrapper)).toEqual([])
  })

  it('shows what the API says under each field, and keeps what was typed', async () => {
    const refused = (error: Record<string, string[]>) =>
      api(() => jsonResponse(400, { success: false, error }))
    refused({ email: ['Ya hay una cuenta con este correo electrónico.'] })
    const { wrapper } = await opened()

    await emailField(wrapper).setValue('beto@example.com')
    await save(wrapper, { name: 'Ana López', password: PASSWORD })

    await vi.waitFor(() =>
      expect(fieldErrors(wrapper)).toEqual(['Ya hay una cuenta con este correo electrónico.']),
    )
    expect(value(nameField(wrapper))).toBe('Ana López')
    expect(value(emailField(wrapper))).toBe('beto@example.com')
    expect(card(wrapper).find('.alert--success').exists()).toBe(false)
    await expect(readCache<CurrentUser>(CURRENT_USER_KEY)).resolves.toMatchObject({
      data: { name: 'Ana', email: 'ana@example.com' },
    })

    refused({
      name: ['El campo nombre no debe ser mayor que 255 caracteres.'],
      current_password: ['La contraseña actual no es correcta.'],
    })
    await save(wrapper, { password: 'no-es-esta' })

    await vi.waitFor(() =>
      expect(fieldErrors(wrapper)).toEqual([
        'El campo nombre no debe ser mayor que 255 caracteres.',
        'La contraseña actual no es correcta.',
      ]),
    )
  })

  it('says so when the API refuses without a field to blame, or too many tries', async () => {
    api(() => jsonResponse(400, { success: false, message: 'No se pudo.' }))
    const { wrapper } = await opened()

    await save(wrapper, { name: 'Ana López' })
    await vi.waitFor(() => expect(card(wrapper).get('.alert--error').text()).toBe('No se pudo.'))

    api(() =>
      jsonResponse(429, {
        success: false,
        message: 'Demasiados intentos. Espera un minuto e inténtalo de nuevo.',
      }),
    )
    await save(wrapper)
    await vi.waitFor(() =>
      expect(card(wrapper).get('.alert--error').text()).toBe(
        'Demasiados intentos. Espera un momento e inténtalo de nuevo.',
      ),
    )
    expect(value(nameField(wrapper))).toBe('Ana López')
  })

  it('needs a connection, and leaves nothing waiting without one', async () => {
    api()
    const { wrapper } = await opened()
    setDeviceOnline(false)
    const fetchMock = failingFetch()

    await save(wrapper, { name: 'Ana López' })

    await vi.waitFor(() =>
      expect(card(wrapper).get('.alert--error').text()).toBe(
        'No hay conexión a internet. Inténtalo de nuevo cuando tengas señal.',
      ),
    )
    expect(wrapper.text()).toContain('Necesitas conexión para hacer cambios en tu cuenta.')
    expect(fetchMock).not.toHaveBeenCalled()
    expect(value(nameField(wrapper))).toBe('Ana López')
    expect(pendingCount.value).toBe(0)
    expect(await (await getDb()).getAll('outbox')).toEqual([])
    await expect(readCache<CurrentUser>(CURRENT_USER_KEY)).resolves.toMatchObject({
      data: { name: 'Ana' },
    })
  })

  it('asks to sign in again when the session ended somewhere else', async () => {
    api(() => jsonResponse(401, { message: 'Unauthenticated.' }))
    const { wrapper, auth, router } = await opened()

    await save(wrapper, { name: 'Ana López' })

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('login'))
    expect(auth.sessionExpired).toBe(true)
  })

  it('waits for the account, and says why when it cannot get it', async () => {
    const answer = deferred<Response>()
    api(undefined, () => answer.promise)
    const { wrapper } = await open()

    expect(card(wrapper).text()).toContain('Cargando tus datos…')
    expect(card(wrapper).find('form').exists()).toBe(false)

    answer.resolve(jsonResponse(503, { message: 'Service Unavailable' }))

    await vi.waitFor(() => expect(card(wrapper).find('.alert--error').exists()).toBe(true))
    expect(card(wrapper).find('form').exists()).toBe(false)
    expect(card(wrapper).text()).not.toContain('Cargando tus datos…')
  })

  it('opens with the copy saved on the device, and follows the API until they type', async () => {
    await writeCache<CurrentUser>(CURRENT_USER_KEY, { ...ana, name: 'Anita' })
    const answer = deferred<Response>()
    api(undefined, () => answer.promise)
    const { wrapper } = await opened()

    expect(value(nameField(wrapper))).toBe('Anita')
    // They start on the email while the account is still being read.
    await emailField(wrapper).setValue('nueva@example.com')
    answer.resolve(ok({ ...ana, email: 'otra@example.com' }))

    // What they left alone follows the account; what they typed stays.
    await vi.waitFor(() => expect(value(nameField(wrapper))).toBe('Ana'))
    expect(value(emailField(wrapper))).toBe('nueva@example.com')
    expect(passwordField(wrapper).exists()).toBe(true)
  })
})
