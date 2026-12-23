import type { VueWrapper } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { ana, fakeApi, ligaNorte, ok, teamRex } from '@/__tests__/api'
import { deferred, mountApp } from '@/__tests__/app'
import {
  failingFetch,
  jsonResponse,
  sentHeaders,
  setDeviceOnline,
  settle,
} from '@/__tests__/helpers'
import { createTeam } from '@/api/teams'
import { readCache, writeCache } from '@/lib/cache'
import { getDb, kvGet, kvSet } from '@/lib/db'
import { enqueue, flush, pendingCount } from '@/lib/outbox'

const PATH = '/account'
const OLD = 'secreto-de-antes'
const NEW = 'secreto-nuevo'

type Answers = NonNullable<Parameters<typeof fakeApi>[0]>
type Answer = Answers[string]

/** The API with Ana signed in; `/user` reads her, and deletes her as told. */
function api(answers: Answers = {}, deletes?: Answer) {
  return fakeApi({
    '/user': (init) =>
      init.method === 'DELETE' && deletes
        ? deletes(init)
        : init.method === 'DELETE'
          ? jsonResponse(200, { success: true, message: 'Tu cuenta fue eliminada.' })
          : ok(ana),
    '/user/password': () => jsonResponse(200, { success: true }),
    ...answers,
  })
}

const open = async () => await mountApp(PATH, { token: '1|abc' })

function calls(fetchMock: ReturnType<typeof fakeApi>, method: string, path: string) {
  return fetchMock.mock.calls.filter(
    ([url, init]) => String(url).endsWith(path) && (init?.method ?? 'GET') === method,
  )
}

const passwordCard = (wrapper: VueWrapper) => wrapper.get('[aria-labelledby="password-title"]')
const deleteCard = (wrapper: VueWrapper) => wrapper.get('[aria-labelledby="delete-title"]')

function findButton(scope: ReturnType<typeof deleteCard>, text: string) {
  return scope.findAll('button').find((candidate) => candidate.text() === text)
}

async function press(scope: ReturnType<typeof deleteCard>, text: string) {
  await vi.waitFor(() => expect(findButton(scope, text), text).toBeDefined())
  await findButton(scope, text)!.trigger('click')
}

function fieldErrors(scope: ReturnType<typeof deleteCard>) {
  return scope.findAll('.field__error').map((error) => error.text())
}

async function change(
  wrapper: VueWrapper,
  typed: { current?: string; next?: string; confirmation?: string } = {},
): Promise<void> {
  const { current = OLD, next = NEW } = typed
  const confirmation = typed.confirmation ?? next
  const [first, second, third] = passwordCard(wrapper).findAll('input[type="password"]')

  await first!.setValue(current)
  await second!.setValue(next)
  await third!.setValue(confirmation)
  await passwordCard(wrapper).get('form').trigger('submit')
}

/** Asks to delete the account and confirms with a password. */
async function confirmDeleting(wrapper: VueWrapper, password = OLD): Promise<void> {
  await press(deleteCard(wrapper), 'Eliminar mi cuenta')
  await deleteCard(wrapper).get('input[type="password"]').setValue(password)
  await deleteCard(wrapper).get('form').trigger('submit')
}

describe('AccountView', () => {
  it('opens from home, and says whose account it is', async () => {
    api()
    const { wrapper, router } = await mountApp('/', { token: '1|abc' })
    const link = () => wrapper.findAll('a').find((candidate) => candidate.text() === 'Tu cuenta')

    await vi.waitFor(() => expect(link()).toBeDefined())
    expect(link()!.attributes('href')).toBe('/account')
    await link()!.trigger('click')

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('account'))
    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('Tu cuenta'))
    await vi.waitFor(() => expect(wrapper.get('header').text()).toContain('ana@example.com'))
    expect(wrapper.get('.back-link').attributes('href')).toBe('/')
  })

  it('asks visitors to sign in first', async () => {
    api()
    const { router } = await mountApp(PATH)

    expect(router.currentRoute.value.name).toBe('login')
    expect(router.currentRoute.value.query.redirect).toBe('/account')
  })
})

describe('AccountView, changing the password', () => {
  it('changes it with the one they have, and stays signed in', async () => {
    const answer = deferred<Response>()
    const fetchMock = api({ '/user/password': () => answer.promise })
    const { wrapper, auth, router } = await open()

    await change(wrapper)
    expect(passwordCard(wrapper).get('button[type="submit"]').text()).toBe('Guardando…')
    // A second tap while it is on its way sends nothing more.
    await passwordCard(wrapper).get('form').trigger('submit')
    answer.resolve(jsonResponse(200, { success: true }))

    await vi.waitFor(() =>
      expect(passwordCard(wrapper).get('.alert--success').text()).toBe(
        'Tu contraseña cambió. Cerramos tu sesión en tus otros dispositivos.',
      ),
    )
    const sent = calls(fetchMock, 'PUT', '/user/password')
    expect(sent).toHaveLength(1)
    expect(JSON.parse(String(sent[0]![1]?.body))).toEqual({
      current_password: OLD,
      password: NEW,
      c_password: NEW,
    })
    const headers = sentHeaders(fetchMock, fetchMock.mock.calls.indexOf(sent[0]!))
    expect(headers.Authorization).toBe('Bearer 1|abc')
    // Passwords are left out of the form once they are used.
    expect(
      passwordCard(wrapper)
        .findAll('input[type="password"]')
        .map((input) => (input.element as HTMLInputElement).value),
    ).toEqual(['', '', ''])
    expect(auth.isAuthenticated).toBe(true)
    expect(router.currentRoute.value.name).toBe('account')
    // And never wait on the device.
    expect(pendingCount.value).toBe(0)
  })

  it('tells password managers which account it is for', async () => {
    api()
    const { wrapper } = await open()

    await vi.waitFor(() =>
      expect(passwordCard(wrapper).find('input[autocomplete="username"]').exists()).toBe(true),
    )
    const username = passwordCard(wrapper).get('input[autocomplete="username"]')
    expect((username.element as HTMLInputElement).value).toBe('ana@example.com')
    expect(
      passwordCard(wrapper)
        .findAll('input[type="password"]')
        .map((input) => input.attributes('autocomplete')),
    ).toEqual(['current-password', 'new-password', 'new-password'])
  })

  it.each([
    [
      'nothing',
      { current: '', next: '' },
      ['Escribe tu contraseña actual.', 'Escribe una contraseña.'],
    ],
    ['a short one', { next: 'corta' }, ['La contraseña debe tener al menos 8 caracteres.']],
    ['two that differ', { confirmation: 'otra-distinta' }, ['Las contraseñas no coinciden.']],
    ['the same one', { next: OLD }, ['La contraseña nueva debe ser distinta de la actual.']],
  ])('says what to fix before sending anything, given %s', async (_case, typed, expected) => {
    const fetchMock = api()
    const { wrapper } = await open()

    await change(wrapper, typed)

    expect(fieldErrors(passwordCard(wrapper))).toEqual(expected)
    expect(calls(fetchMock, 'PUT', '/user/password')).toHaveLength(0)
  })

  it('says so under the field when the password they have is wrong', async () => {
    api({
      '/user/password': () =>
        jsonResponse(400, {
          success: false,
          error: { current_password: ['La contraseña actual no es correcta.'] },
        }),
    })
    const { wrapper, auth } = await open()

    await change(wrapper, { current: 'no-es-esta' })

    await vi.waitFor(() =>
      expect(fieldErrors(passwordCard(wrapper))).toEqual(['La contraseña actual no es correcta.']),
    )
    expect(passwordCard(wrapper).find('.alert--success').exists()).toBe(false)
    expect(auth.isAuthenticated).toBe(true)
  })

  it('shows what the API says of the new one', async () => {
    api({
      '/user/password': () =>
        jsonResponse(400, {
          success: false,
          error: {
            password: ['La contraseña debe tener al menos 8 caracteres.'],
            c_password: ['Las contraseñas no coinciden.'],
          },
        }),
    })
    const { wrapper } = await open()

    await change(wrapper)

    await vi.waitFor(() =>
      expect(fieldErrors(passwordCard(wrapper))).toEqual([
        'La contraseña debe tener al menos 8 caracteres.',
        'Las contraseñas no coinciden.',
      ]),
    )
  })

  it.each([
    [
      'too many tries',
      () => jsonResponse(429, { success: false, message: 'Demasiados intentos.' }),
      'Demasiados intentos. Espera un momento e inténtalo de nuevo.',
    ],
    [
      'a refusal it cannot place',
      () => jsonResponse(400, { success: false, message: 'No se pudo.' }),
      'No se pudo.',
    ],
    [
      'a problem at the API',
      () => jsonResponse(500, {}),
      'Montana tiene un problema temporal. Inténtalo de nuevo en unos minutos.',
    ],
  ])('says why when the API answers with %s', async (_case, answer, expected) => {
    api({ '/user/password': answer })
    const { wrapper } = await open()

    await change(wrapper)

    await vi.waitFor(() => expect(passwordCard(wrapper).get('.alert--error').text()).toBe(expected))
    // What they typed stays, to try again.
    expect(
      (passwordCard(wrapper).get('input[type="password"]').element as HTMLInputElement).value,
    ).toBe(OLD)
  })

  it('needs a connection, and leaves nothing waiting without one', async () => {
    api()
    const { wrapper } = await open()
    await vi.waitFor(() => expect(wrapper.get('header').text()).toContain('ana@example.com'))
    setDeviceOnline(false)
    const fetchMock = failingFetch()

    await change(wrapper)

    await vi.waitFor(() =>
      expect(passwordCard(wrapper).get('.alert--error').text()).toBe(
        'No hay conexión a internet. Inténtalo de nuevo cuando tengas señal.',
      ),
    )
    expect(wrapper.text()).toContain(
      'Necesitas conexión para cambiar tu contraseña o eliminar tu cuenta.',
    )
    expect(fetchMock).not.toHaveBeenCalled()
    expect(pendingCount.value).toBe(0)
    expect(await (await getDb()).getAll('outbox')).toEqual([])
  })

  it('asks to sign in again when the session ended somewhere else', async () => {
    api({ '/user/password': () => jsonResponse(401, { message: 'Unauthenticated.' }) })
    const { wrapper, auth, router } = await open()

    await change(wrapper)

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('login'))
    expect(auth.sessionExpired).toBe(true)
  })

  it('leads to the emailed link for someone who forgot the one they have', async () => {
    api()
    const { wrapper, router } = await open()
    const link = passwordCard(wrapper)
      .findAll('a')
      .find((candidate) => candidate.text() === '¿Olvidaste tu contraseña actual?')

    await link!.trigger('click')

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('password-forgot'))
  })
})

describe('AccountView, deleting the account', () => {
  it('says what goes, and asks for the password before anything', async () => {
    const fetchMock = api()
    const { wrapper } = await open()

    expect(deleteCard(wrapper).text()).toContain(
      'Se borran tu perfil, tu lugar en los equipos en los que juegas y lo que te anotaron en los partidos. No se puede deshacer.',
    )
    expect(deleteCard(wrapper).find('input').exists()).toBe(false)

    await press(deleteCard(wrapper), 'Eliminar mi cuenta')

    expect(deleteCard(wrapper).text()).toContain(
      '¿Eliminar tu cuenta? Escribe tu contraseña para confirmar.',
    )
    expect(deleteCard(wrapper).get('input[type="password"]').attributes('autocomplete')).toBe(
      'current-password',
    )

    // Without one, nothing is sent.
    await deleteCard(wrapper).get('form').trigger('submit')
    expect(fieldErrors(deleteCard(wrapper))).toEqual(['Escribe tu contraseña.'])

    await deleteCard(wrapper).get('input[type="password"]').setValue(OLD)
    await press(deleteCard(wrapper), 'Cancelar')

    expect(deleteCard(wrapper).find('form').exists()).toBe(false)
    expect(findButton(deleteCard(wrapper), 'Eliminar mi cuenta')).toBeDefined()
    // Asked again, it starts clean.
    await press(deleteCard(wrapper), 'Eliminar mi cuenta')
    expect(
      (deleteCard(wrapper).get('input[type="password"]').element as HTMLInputElement).value,
    ).toBe('')
    expect(fieldErrors(deleteCard(wrapper))).toEqual([])
    expect(calls(fetchMock, 'DELETE', '/user')).toHaveLength(0)
  })

  it('deletes it, leaves nothing on the device and says so where visitors start', async () => {
    const answer = deferred<Response>()
    const fetchMock = api({}, () => answer.promise)
    const { wrapper, auth, router } = await open()
    await kvSet('auth.token', '1|abc')
    await kvSet('auth.account', 'ana@example.com')
    await writeCache('teams', [teamRex])

    await confirmDeleting(wrapper)
    expect(deleteCard(wrapper).get('button[type="submit"]').text()).toBe('Eliminando…')
    await deleteCard(wrapper).get('form').trigger('submit')
    answer.resolve(jsonResponse(200, { success: true, message: 'Tu cuenta fue eliminada.' }))

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('welcome'))
    await vi.waitFor(() =>
      expect(wrapper.get('.alert--success').text()).toBe('Tu cuenta fue eliminada.'),
    )
    const sent = calls(fetchMock, 'DELETE', '/user')
    expect(sent).toHaveLength(1)
    expect(JSON.parse(String(sent[0]![1]?.body))).toEqual({ password: OLD })
    expect(sentHeaders(fetchMock, fetchMock.mock.calls.indexOf(sent[0]!)).Authorization).toBe(
      'Bearer 1|abc',
    )
    expect(auth.isAuthenticated).toBe(false)
    expect(auth.sessionExpired).toBe(false)
    await expect(kvGet('auth.token')).resolves.toBeUndefined()
    await expect(kvGet('auth.account')).resolves.toBeUndefined()
    await expect(readCache('teams')).resolves.toBeUndefined()
    await expect(readCache('me')).resolves.toBeUndefined()
    // No session is left to end: nothing waits to be sent.
    expect(await (await getDb()).getAll('outbox')).toEqual([])
  })

  it('stops telling of the deleted account once someone signs in', async () => {
    api()
    const { wrapper, auth, router } = await open()

    await confirmDeleting(wrapper)
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('welcome'))

    await auth.login('beto@example.com', 'otro-secreto')

    expect(auth.accountDeleted).toBe(false)
  })

  it('says so under the field when the password is wrong, and keeps the account', async () => {
    api({}, () =>
      jsonResponse(400, { success: false, error: { password: ['La contraseña no es correcta.'] } }),
    )
    const { wrapper, auth, router } = await open()

    await confirmDeleting(wrapper, 'no-es-esta')

    await vi.waitFor(() =>
      expect(fieldErrors(deleteCard(wrapper))).toEqual(['La contraseña no es correcta.']),
    )
    expect(auth.isAuthenticated).toBe(true)
    expect(auth.accountDeleted).toBe(false)
    expect(router.currentRoute.value.name).toBe('account')
  })

  it.each([
    [
      'too many tries',
      () => jsonResponse(429, { success: false, message: 'Demasiados intentos.' }),
      'Demasiados intentos. Espera un momento e inténtalo de nuevo.',
    ],
    [
      'a problem at the API',
      () => jsonResponse(503, {}),
      'Montana tiene un problema temporal. Inténtalo de nuevo en unos minutos.',
    ],
    [
      'a refusal for something else',
      () => jsonResponse(409, { success: false, message: 'Ahora no se puede.' }),
      'Ahora no se puede.',
    ],
  ])('keeps the account when the API answers with %s', async (_case, answer, expected) => {
    api({}, answer)
    const { wrapper, auth } = await open()

    await confirmDeleting(wrapper)

    await vi.waitFor(() => expect(deleteCard(wrapper).get('.alert--error').text()).toBe(expected))
    expect(auth.isAuthenticated).toBe(true)
  })

  it('says so when a refused password comes without a reason', async () => {
    api({}, () => jsonResponse(400, { success: false, message: 'Falta algo.' }))
    const { wrapper } = await open()

    await confirmDeleting(wrapper)

    await vi.waitFor(() => expect(fieldErrors(deleteCard(wrapper))).toEqual(['Falta algo.']))
  })

  it('needs a connection', async () => {
    api()
    const { wrapper, auth } = await open()
    await vi.waitFor(() => expect(wrapper.get('header').text()).toContain('ana@example.com'))
    setDeviceOnline(false)
    const fetchMock = failingFetch()

    await confirmDeleting(wrapper)

    await vi.waitFor(() =>
      expect(deleteCard(wrapper).get('.alert--error').text()).toBe(
        'No hay conexión a internet. Inténtalo de nuevo cuando tengas señal.',
      ),
    )
    expect(fetchMock).not.toHaveBeenCalled()
    expect(auth.isAuthenticated).toBe(true)
    expect(pendingCount.value).toBe(0)
  })

  it('asks to sign in again when the session ended somewhere else', async () => {
    api({}, () => jsonResponse(401, { message: 'Unauthenticated.' }))
    const { wrapper, auth, router } = await open()

    await confirmDeleting(wrapper)

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('login'))
    expect(auth.sessionExpired).toBe(true)
    expect(auth.accountDeleted).toBe(false)
  })
})

describe('AccountView, what has to go before the account', () => {
  const halcones = { ...teamRex, id: 8, team_name: 'Halcones' }
  const ligaDeAna = { ...ligaNorte, id: 4, league_name: 'Liga de Ana', responsible_user_id: ana.id }
  const listed = (wrapper: VueWrapper) =>
    deleteCard(wrapper)
      .findAll('li a')
      .map((link) => [link.text().replace(/\s+/g, ' '), link.attributes('href')])

  it('sends a captain to delete their teams first', async () => {
    const fetchMock = api({ '/teams': () => ok([teamRex, halcones]) })
    const { wrapper } = await open()

    await vi.waitFor(() => expect(listed(wrapper)).toHaveLength(2))
    expect(listed(wrapper)).toEqual([
      ['Team RexEquipo', '/teams/7'],
      ['HalconesEquipo', '/teams/8'],
    ])
    expect(deleteCard(wrapper).get('.alert--warning').text()).toBe(
      'Antes cede o elimina los equipos que capitaneas: también son de quienes participan.',
    )
    // There is no asking for the password to be turned down after.
    expect(findButton(deleteCard(wrapper), 'Eliminar mi cuenta')).toBeUndefined()
    expect(calls(fetchMock, 'DELETE', '/user')).toHaveLength(0)
  })

  it('sends a league’s responsible user to delete it first, and no one else', async () => {
    // Liga Norte is someone else's: anyone signed in sees every league.
    api({ '/leagues': () => ok([ligaNorte, ligaDeAna]) })
    const { wrapper } = await open()

    await vi.waitFor(() => expect(listed(wrapper)).toHaveLength(1))
    expect(listed(wrapper)).toEqual([['Liga de AnaLiga', '/leagues/4']])
    expect(deleteCard(wrapper).get('.alert--warning').text()).toBe(
      'Antes elimina las ligas de las que eres responsable: también son de quienes participan.',
    )
  })

  it('names both for someone who has both', async () => {
    api({ '/teams': () => ok([teamRex]), '/leagues': () => ok([ligaDeAna]) })
    const { wrapper } = await open()

    await vi.waitFor(() => expect(listed(wrapper)).toHaveLength(2))
    expect(deleteCard(wrapper).get('.alert--warning').text()).toBe(
      'Antes cede o elimina los equipos que capitaneas y elimina las ligas de las que eres responsable: también son de quienes participan.',
    )
  })

  it('lets someone who only looks at leagues and plays on teams delete theirs', async () => {
    api({ '/leagues': () => ok([ligaNorte]), '/user/teams': () => ok([teamRex]) })
    const { wrapper } = await open()

    await settle()
    expect(listed(wrapper)).toEqual([])
    expect(findButton(deleteCard(wrapper), 'Eliminar mi cuenta')).toBeDefined()
  })

  it('goes by the copy saved on the device while there is no signal', async () => {
    await writeCache('teams', [teamRex])
    await writeCache('me', ana)
    setDeviceOnline(false)
    failingFetch()
    const { wrapper } = await open()

    await vi.waitFor(() => expect(listed(wrapper)).toEqual([['Team RexEquipo', '/teams/7']]))
  })

  it('shows what the API says is left when this device did not know', async () => {
    api({}, () =>
      jsonResponse(409, {
        success: false,
        message: 'Antes de eliminar tu cuenta, cede o elimina los equipos que capitaneas.',
        data: { teams: [{ id: 8, team_name: 'Halcones' }], leagues: [] },
      }),
    )
    const { wrapper, auth } = await open()

    await confirmDeleting(wrapper)

    await vi.waitFor(() => expect(listed(wrapper)).toEqual([['HalconesEquipo', '/teams/8']]))
    expect(deleteCard(wrapper).find('form').exists()).toBe(false)
    expect(findButton(deleteCard(wrapper), 'Eliminar mi cuenta')).toBeUndefined()
    expect(auth.isAuthenticated).toBe(true)
  })

  it('waits for the changes still to be sent', async () => {
    api()
    const { wrapper } = await open()
    await vi.waitFor(() => expect(wrapper.get('header').text()).toContain('ana@example.com'))
    setDeviceOnline(false)
    failingFetch()

    await enqueue(createTeam({ team_name: 'Toros', sport: 1, foundation_date: '2024-01-01' }))

    await vi.waitFor(() =>
      expect(deleteCard(wrapper).get('.alert--warning').text()).toBe(
        'Tienes 1 cambio sin enviar. Espera a que se envíen para eliminar tu cuenta.',
      ),
    )
    expect(findButton(deleteCard(wrapper), 'Eliminar mi cuenta')).toBeUndefined()

    await enqueue(createTeam({ team_name: 'Lobos', sport: 1, foundation_date: '2024-01-01' }))

    await vi.waitFor(() =>
      expect(deleteCard(wrapper).text()).toContain('Tienes 2 cambios sin enviar.'),
    )
    // Let the outbox finish trying, so it reports nothing into the next test.
    await flush()
    await settle()
  })
})
