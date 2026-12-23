import type { VueWrapper } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { ana, anaOnRex, betoOnRex, fakeApi, members, ok, teamRex } from '@/__tests__/api'
import { deferred, mountApp } from '@/__tests__/app'
import {
  failingFetch,
  jsonResponse,
  sentHeaders,
  setDeviceOnline,
  settle,
} from '@/__tests__/helpers'
import {
  MY_TEAMS_KEY,
  PLAYER_TEAMS_KEY,
  rosterCacheKey,
  updateTeam,
  type Team,
  type TeamMember,
} from '@/api/teams'
import { readCache, writeCache } from '@/lib/cache'
import { reportNetworkFailure } from '@/lib/connectivity'
import { enqueue, flush, pendingCount } from '@/lib/outbox'

const EDIT = '/teams/7/edit'
const ADDRESS = '/teams/7/captain'

/** Carla has a profile, and a name that sorts before Beto's account name. */
const carlaOnRex: TeamMember = {
  team_id: 7,
  user_id: 3,
  user: { id: 3, name: 'carla7', first_name: 'Carla', last_name: 'Ruiz' },
}

type Answers = NonNullable<Parameters<typeof fakeApi>[0]>

/**
 * The API as Ana sees it: she captains Team Rex and plays on it, with Beto
 * and Carla. Handing it over takes it off the teams she captains.
 */
function apiOfRex(answers: Answers = {}, roster = [anaOnRex, betoOnRex, carlaOnRex]) {
  let captained = true

  return fakeApi({
    '/teams': () => ok(captained ? [teamRex] : []),
    '/user/teams': () => ok([teamRex]),
    '/teams/7': () => ok(teamRex),
    '/teams/7/members': () => members(roster),
    [ADDRESS]: () => {
      captained = false

      return jsonResponse(200, {
        success: true,
        message: 'Equipo cedido correctamente.',
        data: { ...teamRex, captain_user_id: 2 },
      })
    },
    ...answers,
  })
}

const open = async () => await mountApp(EDIT, { token: '1|abc' })
const card = (wrapper: VueWrapper) => wrapper.find('[aria-labelledby="hand-over-title"]')
const select = (wrapper: VueWrapper) => card(wrapper).get('select')
const options = (wrapper: VueWrapper) =>
  select(wrapper)
    .findAll('option:not([disabled])')
    .map((option) => [option.text(), option.attributes('value')])

function findButton(wrapper: VueWrapper, text: string) {
  return card(wrapper)
    .findAll('button')
    .find((candidate) => candidate.text() === text)
}

async function press(wrapper: VueWrapper, text: string) {
  await vi.waitFor(() => expect(findButton(wrapper, text), text).toBeDefined())
  await findButton(wrapper, text)!.trigger('click')
}

function sent(fetchMock: ReturnType<typeof fakeApi>) {
  return fetchMock.mock.calls.filter(([url]) => String(url).endsWith(ADDRESS))
}

/** Picks a player and asks to hand the team over to them. */
async function choose(wrapper: VueWrapper, userId: number): Promise<void> {
  await vi.waitFor(() => expect(card(wrapper).find('select').exists()).toBe(true))
  await select(wrapper).setValue(String(userId))
  await press(wrapper, 'Ceder equipo')
}

describe('TeamFormView, handing the team over', () => {
  it('offers the team’s players, by name, and not the captain', async () => {
    apiOfRex()
    const { wrapper } = await open()

    await vi.waitFor(() => expect(card(wrapper).find('select').exists()).toBe(true))
    expect(card(wrapper).get('h2').text()).toBe('Ceder equipo')
    expect(card(wrapper).text()).toContain(
      'Uno de sus jugadores pasa a ser el capitán en tu lugar. Si juegas en el equipo, sigues en él.',
    )
    expect(card(wrapper).get('label').text()).toBe('Nuevo capitán')
    // Ana plays on it too, and can't hand it to herself.
    expect(options(wrapper)).toEqual([
      ['beto99', '2'],
      ['Carla Ruiz', '3'],
    ])
    // Before deleting it, which is the other way out.
    expect(wrapper.findAll('section.card h2').map((title) => title.text())).toEqual([
      'Ceder equipo',
      'Eliminar equipo',
    ])
  })

  it('asks before handing it over, and can be called off', async () => {
    const fetchMock = apiOfRex()
    const { wrapper } = await open()

    await choose(wrapper, 3)

    expect(card(wrapper).text()).toContain(
      '¿Ceder Team Rex a Carla Ruiz? Dejarás de ser su capitán: solo Carla Ruiz podrá devolvértelo.',
    )
    await press(wrapper, 'Cancelar')

    expect(card(wrapper).text()).not.toContain('¿Ceder Team Rex')
    expect(findButton(wrapper, 'Ceder equipo')).toBeDefined()
    expect(sent(fetchMock)).toHaveLength(0)
  })

  it('asks again when another player is picked', async () => {
    apiOfRex()
    const { wrapper } = await open()

    await choose(wrapper, 3)
    await select(wrapper).setValue('2')

    expect(card(wrapper).text()).not.toContain('¿Ceder Team Rex')
    await press(wrapper, 'Ceder equipo')
    expect(card(wrapper).text()).toContain('¿Ceder Team Rex a beto99?')
  })

  it('needs someone to be picked', async () => {
    const fetchMock = apiOfRex()
    const { wrapper } = await open()

    await press(wrapper, 'Ceder equipo')

    expect(card(wrapper).get('.field__error').text()).toBe('Elige a quién le cedes el equipo.')
    expect(card(wrapper).text()).not.toContain('¿Ceder Team Rex')
    expect(sent(fetchMock)).toHaveLength(0)
  })

  it('hands it over once confirmed, and stops treating the user as its captain', async () => {
    const answer = deferred<Response>()
    const fetchMock = apiOfRex({ [ADDRESS]: () => answer.promise })
    const { wrapper, router } = await open()
    await vi.waitFor(async () => expect(await readCache(MY_TEAMS_KEY)).toBeDefined())

    await choose(wrapper, 2)
    await press(wrapper, 'Sí, ceder')
    await vi.waitFor(() => expect(findButton(wrapper, 'Cediendo…')).toBeDefined())
    // A second tap while it is on its way sends nothing more.
    await findButton(wrapper, 'Cediendo…')!.trigger('click')
    answer.resolve(jsonResponse(200, { success: true, data: { ...teamRex, captain_user_id: 2 } }))

    await vi.waitFor(() =>
      expect(wrapper.get('.alert--success').text()).toBe(
        'Cediste Team Rex a beto99, que ya es su capitán.',
      ),
    )
    const [call] = sent(fetchMock)
    expect(sent(fetchMock)).toHaveLength(1)
    expect(call![1]?.method).toBe('PUT')
    expect(JSON.parse(String(call![1]?.body))).toEqual({ user_id: 2 })
    const headers = sentHeaders(fetchMock, fetchMock.mock.calls.indexOf(call!))
    expect(headers.Authorization).toBe('Bearer 1|abc')
    // It is not a change that waits: nothing was put aside to send later.
    expect(pendingCount.value).toBe(0)
    // Nothing of the team is left to edit, or to be told it isn't theirs.
    expect(wrapper.find('form').exists()).toBe(false)
    expect(card(wrapper).exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Eliminar equipo')
    expect(wrapper.text()).not.toContain('No encontramos este equipo')
    await expect(readCache<Team[]>(MY_TEAMS_KEY)).resolves.toMatchObject({ data: [] })

    const home = wrapper.findAll('a').find((candidate) => candidate.text() === 'Ir al inicio')
    await home!.trigger('click')
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('home'))
  })

  it('leaves the team among the ones the user plays on, without a captain’s tools', async () => {
    apiOfRex()
    const { wrapper, router } = await open()
    await writeCache(PLAYER_TEAMS_KEY, [teamRex])

    await choose(wrapper, 2)
    await press(wrapper, 'Sí, ceder')
    await vi.waitFor(() => expect(wrapper.find('.alert--success').exists()).toBe(true))
    await router.push('/')

    const listed = (title: string) =>
      wrapper.get(`[aria-labelledby="${title}"]`).findAll('a.list__link strong')
    await vi.waitFor(() =>
      expect(listed('player-teams-title').map((name) => name.text())).toEqual(['Team Rex']),
    )
    await vi.waitFor(() => expect(listed('teams-title')).toHaveLength(0))
    // As one of its players, the user still gets to see who plays on it.
    await expect(readCache<TeamMember[]>(rosterCacheKey(7))).resolves.toMatchObject({
      data: [anaOnRex, betoOnRex, carlaOnRex],
    })

    await router.push('/teams/7')
    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('Team Rex'))
    await settle()
    expect(wrapper.findAll('a').some((link) => link.text() === 'Editar equipo')).toBe(false)
  })

  it('forgets the players of a team the user does not play on', async () => {
    apiOfRex({}, [betoOnRex, carlaOnRex])
    const { wrapper } = await open()
    await vi.waitFor(async () => expect(await readCache(rosterCacheKey(7))).toBeDefined())

    await choose(wrapper, 3)
    await press(wrapper, 'Sí, ceder')

    await vi.waitFor(() =>
      expect(wrapper.get('.alert--success').text()).toBe(
        'Cediste Team Rex a Carla Ruiz, que ya es su capitán.',
      ),
    )
    // Only its captain and its players may see them, and the user is neither now.
    await vi.waitFor(async () => expect(await readCache(rosterCacheKey(7))).toBeUndefined())
    await expect(readCache<Team[]>(MY_TEAMS_KEY)).resolves.toMatchObject({ data: [] })
  })

  it('says to invite the new captain as a player first when there is nobody to pick', async () => {
    apiOfRex({}, [anaOnRex])
    const { wrapper } = await open()

    await vi.waitFor(() =>
      expect(card(wrapper).text()).toContain(
        'Para cederlo, primero invita como jugador a quien será su capitán y espera a que acepte.',
      ),
    )
    expect(card(wrapper).find('select').exists()).toBe(false)
    expect(findButton(wrapper, 'Ceder equipo')).toBeUndefined()
  })

  it('waits for the players, and says why when it cannot get them', async () => {
    const roster = deferred<Response>()
    apiOfRex({ '/teams/7/members': () => roster.promise })
    const { wrapper } = await open()

    await vi.waitFor(() => expect(card(wrapper).exists()).toBe(true))
    expect(card(wrapper).text()).toContain('Cargando a sus jugadores…')

    roster.resolve(jsonResponse(500, { message: 'Server Error' }))

    await vi.waitFor(() =>
      expect(card(wrapper).get('.alert--error').text()).toBe(
        'Montana tiene un problema temporal. Inténtalo de nuevo en unos minutos.',
      ),
    )
    expect(card(wrapper).find('select').exists()).toBe(false)
  })

  it('shows what the API says of the player picked', async () => {
    apiOfRex({
      [ADDRESS]: () =>
        jsonResponse(400, {
          success: false,
          error: { user_id: ['Solo puedes ceder el equipo a alguien que juegue en él.'] },
        }),
    })
    const { wrapper } = await open()

    await choose(wrapper, 2)
    await press(wrapper, 'Sí, ceder')

    await vi.waitFor(() =>
      expect(card(wrapper).get('.field__error').text()).toBe(
        'Solo puedes ceder el equipo a alguien que juegue en él.',
      ),
    )
    // Still theirs, and back to before asking.
    expect(wrapper.find('form').exists()).toBe(true)
    expect(findButton(wrapper, 'Ceder equipo')).toBeDefined()
    await expect(readCache<Team[]>(MY_TEAMS_KEY)).resolves.toMatchObject({ data: [teamRex] })
  })

  it.each([
    [
      'that it is no longer theirs',
      () =>
        jsonResponse(403, { success: false, message: 'Solo el capitán puede ceder el equipo.' }),
      'Solo el capitán puede ceder el equipo.',
    ],
    [
      'a refusal without a field',
      () => jsonResponse(400, { success: false, message: 'Falta algo.' }),
      'Falta algo.',
    ],
    [
      'a problem of its own',
      () => jsonResponse(503, {}),
      'Montana tiene un problema temporal. Inténtalo de nuevo en unos minutos.',
    ],
  ])('keeps the team when the API answers %s', async (_case, answer, expected) => {
    apiOfRex({ [ADDRESS]: answer })
    const { wrapper } = await open()

    await choose(wrapper, 2)
    await press(wrapper, 'Sí, ceder')

    await vi.waitFor(() => expect(card(wrapper).text()).toContain(expected))
    expect(wrapper.find('.alert--success').exists()).toBe(false)
    await expect(readCache<Team[]>(MY_TEAMS_KEY)).resolves.toMatchObject({ data: [teamRex] })
  })

  it('needs a connection, and leaves nothing waiting without one', async () => {
    apiOfRex()
    const { wrapper } = await open()
    await vi.waitFor(() => expect(card(wrapper).find('select').exists()).toBe(true))
    await choose(wrapper, 2)
    setDeviceOnline(false)
    const fetchMock = failingFetch()
    reportNetworkFailure()

    // The signal went with the question already on screen.
    await vi.waitFor(() =>
      expect(card(wrapper).text()).toContain('Necesitas conexión para ceder el equipo.'),
    )
    expect(findButton(wrapper, 'Sí, ceder')!.attributes('disabled')).toBeDefined()
    await press(wrapper, 'Sí, ceder')
    await press(wrapper, 'Cancelar')

    await vi.waitFor(() =>
      expect(findButton(wrapper, 'Ceder equipo')!.attributes('disabled')).toBeDefined(),
    )
    await press(wrapper, 'Ceder equipo')
    await settle()

    expect(findButton(wrapper, 'Sí, ceder')).toBeUndefined()
    expect(card(wrapper).find('.alert--error').exists()).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(pendingCount.value).toBe(0)
    await expect(readCache<Team[]>(MY_TEAMS_KEY)).resolves.toMatchObject({ data: [teamRex] })
  })

  it('waits for the changes still to be sent', async () => {
    apiOfRex()
    const { wrapper } = await open()
    await vi.waitFor(() => expect(card(wrapper).find('select').exists()).toBe(true))
    setDeviceOnline(false)
    failingFetch()

    await enqueue(updateTeam(7, { team_name: 'Team Rex', sport: 1, foundation_date: '2023-08-20' }))

    await vi.waitFor(() =>
      expect(card(wrapper).get('.alert--warning').text()).toBe(
        'Tienes 1 cambio sin enviar. Espera a que se envíen para ceder el equipo.',
      ),
    )
    expect(card(wrapper).find('select').exists()).toBe(false)

    await enqueue(updateTeam(7, { team_name: 'Team Rex', sport: 1, foundation_date: '2023-08-21' }))

    await vi.waitFor(() => expect(card(wrapper).text()).toContain('Tienes 2 cambios sin enviar.'))
    // Let the outbox finish trying, so it reports nothing into the next test.
    await flush()
    await settle()
  })

  it('asks to sign in again when the session ended somewhere else', async () => {
    apiOfRex({ [ADDRESS]: () => jsonResponse(401, { message: 'Unauthenticated.' }) })
    const { wrapper, auth, router } = await open()

    await choose(wrapper, 2)
    await press(wrapper, 'Sí, ceder')

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('login'))
    expect(auth.sessionExpired).toBe(true)
  })

  it('is not offered to anyone but the captain, nor for a team being created', async () => {
    apiOfRex({ '/teams': () => ok([]) })
    const { wrapper, router } = await open()

    await vi.waitFor(() => expect(wrapper.text()).toContain('No encontramos este equipo'))
    expect(card(wrapper).exists()).toBe(false)

    await router.push('/teams/new')
    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('Crear equipo'))
    expect(card(wrapper).exists()).toBe(false)
  })

  it('offers everyone on the roster while it does not know who the user is', async () => {
    // Without the user's own id there is nobody to leave out: the API says
    // so if she picks herself.
    apiOfRex({ '/user': () => jsonResponse(500, {}) })
    const { wrapper } = await open()

    await vi.waitFor(() => expect(card(wrapper).find('select').exists()).toBe(true))
    expect(options(wrapper).map(([name]) => name)).toEqual(['Ana López', 'beto99', 'Carla Ruiz'])
    expect(ana.id).toBe(1)
  })
})
