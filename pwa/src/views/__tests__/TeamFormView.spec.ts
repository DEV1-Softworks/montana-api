import type { VueWrapper } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { ana, anaOnRex, fakeApi, members, ok, teamRex } from '@/__tests__/api'
import { deferred, mountApp } from '@/__tests__/app'
import { failingFetch, jsonResponse, settle } from '@/__tests__/helpers'
import { MY_TEAMS_KEY, type Team } from '@/api/teams'
import { readCache, writeCache } from '@/lib/cache'
import { resetConnectivity } from '@/lib/connectivity'
import { calendarDate } from '@/lib/format'
import { flush, pendingCount } from '@/lib/outbox'

/** Halcones as the API answers once it creates it. */
const halcones = {
  ...teamRex,
  id: 12,
  team_name: 'Halcones',
  foundation_date: '2024-02-01 00:00:00',
}

function created() {
  return jsonResponse(200, {
    success: true,
    message: 'Equipo creado correctamente.',
    data: halcones,
  })
}

/**
 * The API as a captain of Rex sees it: creating a team adds it to the
 * teams they captain.
 */
function apiCreatingHalcones() {
  let createdHalcones = false

  return fakeApi({
    '/teams': (init) => {
      if (init.method === 'POST') {
        createdHalcones = true

        return created()
      }

      return ok(createdHalcones ? [teamRex, halcones] : [teamRex])
    },
  })
}

function createCalls(fetchMock: ReturnType<typeof fakeApi>) {
  return fetchMock.mock.calls.filter(
    ([url, init]) => String(url).endsWith('/teams') && init?.method === 'POST',
  )
}

function fields(wrapper: VueWrapper) {
  const [name, date] = wrapper.findAll('input')

  return { name: name!, date: date! }
}

/** The branch's list: the second one, after the sport's. */
function branchField(wrapper: VueWrapper) {
  return wrapper.findAll('select')[1]!
}

async function fillIn(
  wrapper: VueWrapper,
  name: string,
  date = '2024-02-01',
  sport = '1',
  branch = '1',
) {
  await vi.waitFor(() => expect(wrapper.find('form').exists()).toBe(true))
  await fields(wrapper).name.setValue(name)
  await wrapper.get('select').setValue(sport)
  await branchField(wrapper).setValue(branch)
  await fields(wrapper).date.setValue(date)
  await wrapper.get('form').trigger('submit')
}

function captainedCard(wrapper: VueWrapper) {
  return wrapper.get('[aria-labelledby="teams-title"]')
}

describe('TeamFormView, creating', () => {
  it('is opened from home', async () => {
    fakeApi()
    const { wrapper, router } = await mountApp('/', { token: '1|abc' })
    const link = captainedCard(wrapper)
      .findAll('a')
      .find((candidate) => candidate.text() === 'Crear equipo')

    expect(link?.attributes('href')).toBe('/teams/new')
    await link?.trigger('click')

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('team-new'))
    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('Crear equipo'))
    // Deleting is only for a team that exists.
    expect(wrapper.text()).not.toContain('Eliminar equipo')
  })

  it('creates the team and lists it at home, opening its page', async () => {
    const fetchMock = apiCreatingHalcones()
    const { wrapper, router } = await mountApp('/teams/new', { token: '1|abc' })

    await fillIn(wrapper, '  Halcones ')

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('home'))
    await vi.waitFor(() => expect(createCalls(fetchMock)).toHaveLength(1))
    const [, init] = createCalls(fetchMock)[0]!
    expect(JSON.parse(String(init?.body))).toEqual({
      team_name: 'Halcones',
      sport: 1,
      branch: 1,
      foundation_date: '2024-02-01',
    })
    expect(init?.headers).toMatchObject({ 'Idempotency-Key': expect.any(String) })
    await vi.waitFor(() =>
      expect(
        captainedCard(wrapper)
          .findAll('a')
          .map((link) => link.attributes('href')),
      ).toEqual(['/teams/7', '/teams/12', '/teams/new']),
    )
    expect(captainedCard(wrapper).text()).not.toContain('Por enviar')
    // Its page opens from what the API answered, even without signal.
    await expect(readCache('team:12')).resolves.toMatchObject({ data: halcones })
    await expect(readCache('team-members:12')).resolves.toMatchObject({ data: [] })
  })

  it('creates a team without signal, and links to it once the API has it', async () => {
    fakeApi({ '/teams': () => ok([teamRex]) })
    const { wrapper, router } = await mountApp('/', { token: '1|abc' })
    await vi.waitFor(() => expect(captainedCard(wrapper).text()).toContain('Team Rex'))
    failingFetch()

    await router.push('/teams/new')
    await fillIn(wrapper, 'Halcones')

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('home'))
    await vi.waitFor(() => expect(captainedCard(wrapper).text()).toContain('Halcones'))
    expect(captainedCard(wrapper).text()).toContain('Por enviar')
    expect(
      captainedCard(wrapper)
        .findAll('a')
        .map((link) => link.text()),
    ).not.toContain('Halcones')
    expect(pendingCount.value).toBe(1)

    // The API answers with the new team; the list isn't asked for again.
    const fetchMock = fakeApi({ '/teams': () => created() })
    await flush()

    expect(createCalls(fetchMock)).toHaveLength(1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(captainedCard(wrapper).text()).not.toContain('Por enviar'))
    expect(
      captainedCard(wrapper)
        .findAll('a')
        .map((link) => link.attributes('href')),
    ).toEqual(['/teams/7', '/teams/12', '/teams/new'])
  })

  it('says it works without signal', async () => {
    resetConnectivity(false)
    fakeApi()
    const { wrapper } = await mountApp('/teams/new', { token: '1|abc' })

    expect(wrapper.text()).toContain('Sin señal: el equipo se creará en cuanto vuelva la conexión.')
  })

  it('takes the team back off and explains why when the API refuses', async () => {
    const message = 'El nombre del equipo es obligatorio.'
    fakeApi({
      '/teams': (init) =>
        init.method === 'POST'
          ? jsonResponse(400, { success: false, error: { team_name: [message] } })
          : ok([teamRex]),
    })
    const { wrapper } = await mountApp('/teams/new', { token: '1|abc' })

    await fillIn(wrapper, 'Halcones')

    await vi.waitFor(() =>
      expect(wrapper.text()).toContain(`No se pudo guardar «Crear el equipo Halcones»: ${message}`),
    )
    expect(captainedCard(wrapper).text()).not.toContain('Halcones')
  })

  it('starts on today, and offers no later date', async () => {
    fakeApi()
    const { wrapper } = await mountApp('/teams/new', { token: '1|abc' })

    expect(fields(wrapper).date.element.value).toBe(calendarDate())
    expect(fields(wrapper).date.attributes('max')).toBe(calendarDate())
    expect(fields(wrapper).date.attributes('type')).toBe('date')
  })

  it.each([
    ['   ', '2024-02-01', 'Escribe el nombre del equipo.'],
    ['a'.repeat(256), '2024-02-01', 'El nombre puede tener hasta 255 caracteres.'],
    ['Halcones', '', 'Elige la fecha de fundación.'],
    ['Halcones', '2024-02-30', 'Elige la fecha de fundación.'],
    ['Halcones', '9999-01-01', 'La fecha de fundación no puede ser futura.'],
  ])('checks the team before saving it: %j founded on %j', async (name, date, message) => {
    const fetchMock = fakeApi()
    const { wrapper, router } = await mountApp('/teams/new', { token: '1|abc' })

    await fillIn(wrapper, name, date)

    expect(wrapper.text()).toContain(message)
    expect(router.currentRoute.value.name).toBe('team-new')
    expect(pendingCount.value).toBe(0)
    expect(createCalls(fetchMock)).toHaveLength(0)
  })

  it('takes a name of up to 255 characters', async () => {
    const fetchMock = apiCreatingHalcones()
    const { wrapper, router } = await mountApp('/teams/new', { token: '1|abc' })

    await fillIn(wrapper, 'a'.repeat(255))

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('home'))
    await vi.waitFor(() => expect(createCalls(fetchMock)).toHaveLength(1))
  })

  it('creates the team once, however many times it is sent', async () => {
    const fetchMock = failingFetch()
    const { wrapper, router } = await mountApp('/teams/new', { token: '1|abc' })
    await fields(wrapper).name.setValue('Halcones')
    await wrapper.get('select').setValue('1')
    await branchField(wrapper).setValue('1')

    await wrapper.get('form').trigger('submit')
    await wrapper.get('form').trigger('submit')

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('home'))
    expect(pendingCount.value).toBe(1)
    // One attempt to create it, then home's seven lists.
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(8))
    await settle()
  })

  it('goes back home', async () => {
    fakeApi()
    const { wrapper, router } = await mountApp('/teams/new', { token: '1|abc' })

    await wrapper
      .findAll('a')
      .find((link) => link.text() === '‹ Inicio')
      ?.trigger('click')

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('home'))
    expect(pendingCount.value).toBe(0)
  })
})

const EDIT = '/teams/7/edit'

/** The API as Ana, Rex's captain who also plays on it, sees it. */
function apiOfRex(answers: Parameters<typeof fakeApi>[0] = {}) {
  let rex: Team | null = teamRex
  const teams = () => ok(rex ? [rex] : [])

  return fakeApi({
    '/teams': teams,
    '/user/teams': teams,
    '/teams/7/members': () => members([anaOnRex]),
    '/teams/7': (init) => {
      if (init.method === 'PUT' && rex) {
        rex = { ...rex, ...JSON.parse(String(init.body)) }
      } else if (init.method === 'DELETE') {
        rex = null
      } else {
        return rex ? ok(rex) : jsonResponse(404, { success: false, message: 'No encontrado.' })
      }

      return jsonResponse(200, { success: true, message: 'Listo.' })
    },
    ...answers,
  })
}

function calls(fetchMock: ReturnType<typeof fakeApi>, method: string) {
  return fetchMock.mock.calls.filter(
    ([url, init]) => String(url).endsWith('/teams/7') && init?.method === method,
  )
}

function link(wrapper: VueWrapper, text: string) {
  return wrapper.findAll('a').find((candidate) => candidate.text() === text)
}

function button(wrapper: VueWrapper, text: string) {
  const found = wrapper.findAll('button').find((candidate) => candidate.text() === text)

  if (!found) {
    throw new Error(`No button "${text}" in: ${wrapper.text()}`)
  }

  return found
}

/** The form to edit the team: the team's own page has a form too, to add players. */
async function formShown(wrapper: VueWrapper) {
  await vi.waitFor(() => {
    expect(wrapper.get('h1').text()).toBe('Editar equipo')
    expect(wrapper.find('form').exists()).toBe(true)
  })
}

async function rename(wrapper: VueWrapper, name: string) {
  await formShown(wrapper)
  await fields(wrapper).name.setValue(name)
  await wrapper.get('form').trigger('submit')
}

async function confirmDelete(wrapper: VueWrapper) {
  await formShown(wrapper)
  await button(wrapper, 'Eliminar equipo').trigger('click')
  const confirm = button(wrapper, 'Sí, eliminar')
  await Promise.all([confirm.trigger('click'), confirm.trigger('click')])
}

describe('TeamFormView, editing', () => {
  it('is opened from the team by its captain, filled in', async () => {
    apiOfRex()
    const { wrapper, router } = await mountApp('/teams/7', { token: '1|abc' })
    await vi.waitFor(() => expect(link(wrapper, 'Editar equipo')).toBeDefined())

    await link(wrapper, 'Editar equipo')?.trigger('click')

    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe(EDIT))
    await formShown(wrapper)
    expect(wrapper.get('h1').text()).toBe('Editar equipo')
    expect(wrapper.text()).not.toContain('Serás su capitán')
    expect(fields(wrapper).name.element.value).toBe('Team Rex')
    expect(fields(wrapper).date.element.value).toBe('2023-08-19')
    expect(link(wrapper, '‹ Team Rex')?.attributes('href')).toBe('/teams/7')
  })

  it('saves the changes and shows them on the team', async () => {
    const fetchMock = apiOfRex()
    const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })

    await fillIn(wrapper, ' Rex Varonil ')

    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/teams/7'))
    await vi.waitFor(() => expect(calls(fetchMock, 'PUT')).toHaveLength(1))
    const [, init] = calls(fetchMock, 'PUT')[0]!
    expect(JSON.parse(String(init?.body))).toEqual({
      team_name: 'Rex Varonil',
      sport: 1,
      branch: 1,
      foundation_date: '2024-02-01',
    })
    expect(init?.headers).toMatchObject({ 'Idempotency-Key': expect.any(String) })
    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('Rex Varonil'))
    await vi.waitFor(() => expect(wrapper.text()).not.toContain('Por enviar'))
    expect(wrapper.text()).toContain('Fundado el 1 de febrero de 2024')
  })

  it('changes a team without signal: home, its page and the form all show it', async () => {
    apiOfRex()
    const { wrapper, router } = await mountApp('/', { token: '1|abc' })
    await vi.waitFor(() => expect(captainedCard(wrapper).text()).toContain('Team Rex'))
    await router.push('/teams/7')
    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('Team Rex'))
    failingFetch()

    await link(wrapper, 'Editar equipo')?.trigger('click')
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe(EDIT))
    await rename(wrapper, 'Rex Varonil')

    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('Rex Varonil'))
    expect(wrapper.text()).toContain('Por enviar')

    await link(wrapper, 'Editar equipo')?.trigger('click')
    await formShown(wrapper)
    expect(fields(wrapper).name.element.value).toBe('Rex Varonil')
    expect(wrapper.text()).toContain(
      'Sin señal: los cambios se guardarán en cuanto vuelva la conexión.',
    )

    await router.push('/')
    const playing = () => wrapper.get('[aria-labelledby="player-teams-title"]')
    await vi.waitFor(() => {
      expect(captainedCard(wrapper).text()).toContain('Rex Varonil')
      expect(playing().text()).toContain('Rex Varonil')
    })
    expect(captainedCard(wrapper).text()).toContain('Por enviar')

    const fetchMock = apiOfRex()
    await flush()

    expect(calls(fetchMock, 'PUT')).toHaveLength(1)
    await vi.waitFor(() => expect(captainedCard(wrapper).text()).not.toContain('Por enviar'))
    expect(captainedCard(wrapper).text()).toContain('Rex Varonil')
    expect(playing().text()).toContain('Rex Varonil')
  })

  it('sends nothing when nothing changed', async () => {
    const fetchMock = apiOfRex()
    const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })

    await rename(wrapper, ' Team Rex ')

    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/teams/7'))
    expect(pendingCount.value).toBe(0)
    expect(calls(fetchMock, 'PUT')).toHaveLength(0)
  })

  it('checks the changes before saving them', async () => {
    const fetchMock = apiOfRex()
    const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })

    await rename(wrapper, '  ')

    expect(wrapper.text()).toContain('Escribe el nombre del equipo.')
    expect(router.currentRoute.value.name).toBe('team-edit')
    expect(calls(fetchMock, 'PUT')).toHaveLength(0)
  })

  it('never replaces what the user typed with what arrives later', async () => {
    const list = deferred<Response>()
    await writeCache('teams', [teamRex])
    apiOfRex({ '/teams': () => list.promise })
    const { wrapper } = await mountApp(EDIT, { token: '1|abc' })

    // The form opens from the saved copy while the list is still on its way.
    await formShown(wrapper)
    await fields(wrapper).name.setValue('Rex (corregido)')
    list.resolve(ok([{ ...teamRex, team_name: 'Rex renombrado' }]))
    await settle()

    expect(fields(wrapper).name.element.value).toBe('Rex (corregido)')
  })

  it('has no form for anyone but the captain', async () => {
    apiOfRex({ '/teams': () => ok([halcones]) })
    const { wrapper } = await mountApp(EDIT, { token: '1|abc' })

    await vi.waitFor(() =>
      expect(wrapper.text()).toContain(
        'No encontramos este equipo entre los que capitaneas. Solo su capitán puede modificarlo.',
      ),
    )
    expect(wrapper.find('form').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Eliminar equipo')
    expect(link(wrapper, '‹ Equipo')).toBeDefined()
  })

  it('waits for the team, and says why when it cannot get it', async () => {
    const teams = deferred<Response>()
    apiOfRex({ '/teams': () => teams.promise })
    const { wrapper } = await mountApp(EDIT, { token: '1|abc' })
    expect(wrapper.text()).toContain('Cargando…')

    teams.resolve(jsonResponse(500, { message: 'Server Error' }))

    await vi.waitFor(() =>
      expect(wrapper.get('[role="alert"]').text()).toContain('Montana tiene un problema temporal.'),
    )
    expect(wrapper.find('form').exists()).toBe(false)
  })

  it('takes the change back and explains why when the API refuses', async () => {
    const message = 'Acceso denegado. No eres el capitán del equipo o un administrador.'
    apiOfRex({
      '/teams/7': (init) =>
        init.method === 'PUT' ? jsonResponse(403, { success: false, message }) : ok(teamRex),
    })
    const { wrapper } = await mountApp(EDIT, { token: '1|abc' })

    await rename(wrapper, 'Rex Varonil')

    await vi.waitFor(() =>
      expect(wrapper.text()).toContain(
        `No se pudo guardar «Guardar el equipo Rex Varonil»: ${message}`,
      ),
    )
    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('Team Rex'))
  })
})

describe('TeamFormView, deleting', () => {
  it('asks before deleting, and can be called off', async () => {
    const fetchMock = apiOfRex()
    const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })
    await formShown(wrapper)

    await button(wrapper, 'Eliminar equipo').trigger('click')
    expect(wrapper.text()).toContain(
      '¿Eliminar Team Rex? Dejará de aparecer para ti y para sus jugadores.',
    )
    await button(wrapper, 'Cancelar').trigger('click')

    expect(wrapper.text()).not.toContain('¿Eliminar Team Rex?')
    expect(router.currentRoute.value.name).toBe('team-edit')
    expect(pendingCount.value).toBe(0)
    expect(calls(fetchMock, 'DELETE')).toHaveLength(0)
  })

  it('deletes the team without signal: it is gone everywhere at once, and once', async () => {
    await writeCache('me', ana)
    await writeCache('player-teams', [teamRex])
    await writeCache('team:7', teamRex)
    await writeCache('team-members:7', [anaOnRex])
    apiOfRex()
    const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })
    await formShown(wrapper)
    failingFetch()

    await confirmDelete(wrapper)

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('home'))
    await vi.waitFor(() => {
      expect(wrapper.text()).toContain('Todavía no capitaneas ningún equipo.')
      expect(wrapper.text()).toContain('Todavía no juegas en ningún equipo.')
    })
    expect(wrapper.text()).not.toContain('Team Rex')
    expect(pendingCount.value).toBe(1)

    // Nor does its page open, or show its players, meanwhile.
    await router.push('/teams/7')
    await vi.waitFor(() => expect(wrapper.text()).toContain('No encontramos este equipo.'))
    expect(wrapper.text()).not.toContain('Jugadores')
    expect(wrapper.text()).not.toContain('Agregar jugador')
    // Still saved until the API deletes it too.
    await expect(readCache('teams')).resolves.toMatchObject({ data: [teamRex] })

    const fetchMock = apiOfRex()
    await flush()

    expect(calls(fetchMock, 'DELETE')).toHaveLength(1)
    expect(calls(fetchMock, 'DELETE')[0]![1]?.body).toBeNull()
    await expect(readCache('teams')).resolves.toMatchObject({ data: [] })
    await expect(readCache('team-members:7')).resolves.toMatchObject({ data: [] })
  })

  it('puts the team back and explains why when the API refuses', async () => {
    const message = 'Acceso denegado. No eres el capitán del equipo o un administrador.'
    apiOfRex({ '/teams/7': () => jsonResponse(403, { success: false, message }) })
    const { wrapper } = await mountApp(EDIT, { token: '1|abc' })

    await confirmDelete(wrapper)

    await vi.waitFor(() =>
      expect(wrapper.text()).toContain(
        `No se pudo guardar «Eliminar el equipo Team Rex»: ${message}`,
      ),
    )
    await vi.waitFor(() => expect(captainedCard(wrapper).text()).toContain('Team Rex'))
  })
})

describe('TeamFormView, the team’s sport', () => {
  it('has to be chosen for a new team', async () => {
    const fetchMock = apiCreatingHalcones()
    const { wrapper, router } = await mountApp('/teams/new', { token: '1|abc' })
    await vi.waitFor(() => expect(wrapper.find('form').exists()).toBe(true))
    // Nothing is picked for them.
    expect(['1', '2']).not.toContain(wrapper.get('select').element.value)
    expect(
      wrapper
        .get('select')
        .findAll('option')
        .map((option) => option.text()),
    ).toEqual(expect.arrayContaining(['Fútbol soccer', 'Fútbol americano']))

    await fields(wrapper).name.setValue('Halcones')
    await wrapper.get('form').trigger('submit')

    expect(wrapper.text()).toContain('Elige el deporte del equipo.')
    expect(router.currentRoute.value.name).toBe('team-new')
    expect(createCalls(fetchMock)).toHaveLength(0)
  })

  it('is sent with a new team, and shown with it while it waits', async () => {
    const fetchMock = apiCreatingHalcones()
    const { wrapper, router } = await mountApp('/teams/new', { token: '1|abc' })

    await fillIn(wrapper, 'Halcones', '2024-02-01', '2')

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('home'))
    await vi.waitFor(() => expect(createCalls(fetchMock)).toHaveLength(1))
    expect(JSON.parse(String(createCalls(fetchMock)[0]![1]?.body))).toEqual({
      team_name: 'Halcones',
      sport: 2,
      branch: 1,
      foundation_date: '2024-02-01',
    })
  })

  it('opens with the team’s, which can be changed', async () => {
    const fetchMock = apiOfRex()
    const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })
    await formShown(wrapper)
    expect(wrapper.get('select').element.value).toBe('1')
    expect(wrapper.text()).toContain('No se puede cambiar mientras el equipo esté en un torneo.')

    await wrapper.get('select').setValue('2')
    await wrapper.get('form').trigger('submit')

    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/teams/7'))
    await vi.waitFor(() => expect(calls(fetchMock, 'PUT')).toHaveLength(1))
    expect(JSON.parse(String(calls(fetchMock, 'PUT')[0]![1]?.body))).toMatchObject({ sport: 2 })
    await vi.waitFor(() => expect(wrapper.text()).toContain('Fútbol americano'))
  })

  it('is soccer for a team saved before the API sent it', async () => {
    const { sport, ...old } = teamRex
    expect(sport).toBe(1)
    await writeCache(MY_TEAMS_KEY, [old])
    failingFetch()
    const { wrapper } = await mountApp(EDIT, { token: '1|abc' })
    await formShown(wrapper)

    expect(wrapper.get('select').element.value).toBe('1')
  })
})

describe('TeamFormView, the team’s branch', () => {
  const ASK = 'Elige la rama del equipo.'

  const offered = (wrapper: VueWrapper) =>
    branchField(wrapper)
      .findAll('option:not([disabled])')
      .map((option) => option.text())

  it('has to be chosen for a new team, of the ones its sport has', async () => {
    const fetchMock = apiCreatingHalcones()
    const { wrapper, router } = await mountApp('/teams/new', { token: '1|abc' })
    await vi.waitFor(() => expect(wrapper.find('form').exists()).toBe(true))
    expect(offered(wrapper)).toEqual(['Varonil', 'Femenil'])
    expect(wrapper.text()).toContain('El equipo solo entra a torneos de su rama.')

    await wrapper.get('select').setValue('3')
    expect(offered(wrapper)).toEqual(['Varonil', 'Femenil', 'Mixta'])
    await wrapper.get('select').setValue('2')
    expect(offered(wrapper)).toEqual(['Varonil', 'Femenil'])

    await fields(wrapper).name.setValue('Halcones')
    await wrapper.get('form').trigger('submit')

    expect(wrapper.text()).toContain(ASK)
    expect(router.currentRoute.value.name).toBe('team-new')
    expect(pendingCount.value).toBe(0)
    expect(createCalls(fetchMock)).toHaveLength(0)
  })

  it('is sent with a new team: a mixed one of flag football', async () => {
    const fetchMock = apiCreatingHalcones()
    const { wrapper, router } = await mountApp('/teams/new', { token: '1|abc' })

    await fillIn(wrapper, 'Halcones', '2024-02-01', '3', '3')

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('home'))
    await vi.waitFor(() => expect(createCalls(fetchMock)).toHaveLength(1))
    expect(JSON.parse(String(createCalls(fetchMock)[0]![1]?.body))).toEqual({
      team_name: 'Halcones',
      sport: 3,
      branch: 3,
      foundation_date: '2024-02-01',
    })
  })

  it('is let go when the sport changes to one that does not have it', async () => {
    const fetchMock = apiCreatingHalcones()
    const { wrapper } = await mountApp('/teams/new', { token: '1|abc' })
    await vi.waitFor(() => expect(wrapper.find('form').exists()).toBe(true))
    await fields(wrapper).name.setValue('Halcones')
    await wrapper.get('select').setValue('3')
    await branchField(wrapper).setValue('2')

    // Soccer is played by women too: it stays.
    await wrapper.get('select').setValue('1')
    await settle()
    expect(branchField(wrapper).element.value).toBe('2')

    await wrapper.get('select').setValue('3')
    await branchField(wrapper).setValue('3')
    await wrapper.get('select').setValue('1')
    await settle()
    expect(branchField(wrapper).element.value).not.toBe('3')

    await wrapper.get('form').trigger('submit')

    expect(wrapper.text()).toContain(ASK)
    expect(createCalls(fetchMock)).toHaveLength(0)
  })

  it('opens with the team’s, which can be changed', async () => {
    const fetchMock = apiOfRex()
    const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })
    await formShown(wrapper)
    expect(branchField(wrapper).element.value).toBe('1')

    await branchField(wrapper).setValue('2')
    await wrapper.get('form').trigger('submit')

    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/teams/7'))
    await vi.waitFor(() => expect(calls(fetchMock, 'PUT')).toHaveLength(1))
    expect(JSON.parse(String(calls(fetchMock, 'PUT')[0]![1]?.body))).toMatchObject({ branch: 2 })
    await vi.waitFor(() => expect(wrapper.text()).toContain('Rama femenil'))
  })

  it('is asked for when the team was made before there were branches', async () => {
    const fetchMock = apiOfRex({
      '/teams': () => ok([{ ...teamRex, branch: null }]),
      '/user/teams': () => ok([{ ...teamRex, branch: null }]),
    })
    const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })
    await formShown(wrapper)
    await settle()

    await wrapper.get('form').trigger('submit')

    expect(wrapper.text()).toContain(ASK)
    expect(router.currentRoute.value.fullPath).toBe(EDIT)
    expect(calls(fetchMock, 'PUT')).toHaveLength(0)

    await branchField(wrapper).setValue('1')
    await wrapper.get('form').trigger('submit')

    await vi.waitFor(() => expect(calls(fetchMock, 'PUT')).toHaveLength(1))
    expect(JSON.parse(String(calls(fetchMock, 'PUT')[0]![1]?.body))).toMatchObject({ branch: 1 })
  })

  it('goes back and says why when the API refuses the change', async () => {
    const message =
      'El equipo ya está en un torneo de otra rama. Mientras lo esté no puede cambiar de rama.'
    apiOfRex({
      '/teams/7': (init) =>
        init.method === 'PUT'
          ? jsonResponse(400, { success: false, error: { branch: [message] } })
          : ok(teamRex),
    })
    const { wrapper } = await mountApp(EDIT, { token: '1|abc' })
    await formShown(wrapper)

    await branchField(wrapper).setValue('2')
    await wrapper.get('form').trigger('submit')

    await vi.waitFor(() => expect(wrapper.text()).toContain(message))
    await vi.waitFor(() => expect(wrapper.text()).toContain('Rama varonil'))
    expect(wrapper.text()).not.toContain('Rama femenil')
  })
})
