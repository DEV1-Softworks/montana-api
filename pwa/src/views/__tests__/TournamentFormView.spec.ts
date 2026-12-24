import type { VueWrapper } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import {
  ana,
  aperturaWithoutLimit,
  fakeApi,
  ligaNorte,
  ok,
  rexHalcones,
  torneoApertura,
} from '@/__tests__/api'
import { deferred, mountApp } from '@/__tests__/app'
import { failingFetch, jsonResponse, settle } from '@/__tests__/helpers'
import type { Tournament } from '@/api/leagues'
import { CURRENT_USER_KEY } from '@/api/profile'
import { readCache, writeCache } from '@/lib/cache'
import { resetConnectivity } from '@/lib/connectivity'
import { flush, pendingCount } from '@/lib/outbox'

/** Ana is responsible for Liga Norte here, so she may change its tournaments. */
const ligaDeAna = { ...ligaNorte, responsible_user_id: ana.id }

const clausura = {
  tournament_name: 'Clausura 2027',
  // American football.
  sport: 2 as number | null,
  // Female.
  branch: 2 as number | null,
  description: 'Liguilla a ida y vuelta.',
  rules_url: 'https://example.com/clausura.pdf',
  start_date: '2027-07-31',
  format: 2 as number | null,
  // One group, unless the form says otherwise.
  group_count: 1,
}

/** The label of the limit of yellow cards, asked for only in a sport with cards. */
const LIMIT = 'Amarillas para suspender'

const NEW = '/leagues/3/tournaments/new'
const EDIT = '/leagues/3/tournaments/11/edit'

/**
 * The API as Ana sees Liga Norte: it starts with Apertura (id 11), and
 * creating, changing and deleting tournaments shows in its list.
 */
function apiOfLiga(answers: Parameters<typeof fakeApi>[0] = {}, initial = [torneoApertura]) {
  let tournaments: Tournament[] = [...initial]

  return fakeApi({
    '/leagues': () => ok([ligaDeAna]),
    '/leagues/3/tournaments': (init) => {
      if (init.method !== 'POST') {
        return ok(tournaments)
      }

      const created = { ...JSON.parse(String(init.body)), id: 12, league_id: 3 }
      tournaments = [...tournaments, created]

      return jsonResponse(200, {
        success: true,
        message: 'Torneo creado correctamente.',
        data: created,
      })
    },
    '/tournaments/11': (init) => {
      if (init.method === 'DELETE') {
        tournaments = tournaments.filter((each) => each.id !== 11)

        return jsonResponse(200, { success: true, message: 'Torneo eliminado correctamente.' })
      }

      tournaments = tournaments.map((each) =>
        each.id === 11 ? { ...each, ...JSON.parse(String(init.body)) } : each,
      )

      return jsonResponse(200, { success: true, message: 'Torneo actualizado correctamente.' })
    },
    ...answers,
  })
}

function calls(fetchMock: ReturnType<typeof fakeApi>, method: string, path: string) {
  return fetchMock.mock.calls.filter(
    ([url, init]) => String(url).endsWith(path) && init?.method === method,
  )
}

function fields(wrapper: VueWrapper) {
  const [name, description, start, rules] = wrapper.findAll('input')

  // The sport is left out once the tournament has teams, the format once it
  // has fixtures, and the limit of yellow cards in a sport without cards.
  const select = (label: string) =>
    wrapper
      .findAll('.field')
      .find((field) => field.find('label').text() === label)
      ?.find('select')

  return {
    name: name!,
    sport: select('Deporte')!,
    branch: select('Rama')!,
    groups: select('Grupos')!,
    description: description!,
    start: start!,
    format: select('Formato')!,
    limit: select(LIMIT)!,
    rules: rules!,
  }
}

async function formShown(wrapper: VueWrapper) {
  await vi.waitFor(() => expect(wrapper.find('form').exists()).toBe(true))
}

async function fillIn(wrapper: VueWrapper, tournament: Partial<typeof clausura> = clausura) {
  await formShown(wrapper)

  if (tournament.tournament_name !== undefined) {
    await fields(wrapper).name.setValue(tournament.tournament_name)
  }

  if (tournament.sport !== undefined && tournament.sport !== null) {
    await fields(wrapper).sport.setValue(String(tournament.sport))
  }

  if (tournament.branch !== undefined && tournament.branch !== null) {
    await fields(wrapper).branch.setValue(String(tournament.branch))
  }

  if (tournament.description !== undefined) {
    await fields(wrapper).description.setValue(tournament.description)
  }

  if (tournament.rules_url !== undefined) {
    await fields(wrapper).rules.setValue(tournament.rules_url)
  }

  if (tournament.start_date !== undefined) {
    await fields(wrapper).start.setValue(tournament.start_date)
  }

  if (tournament.format !== undefined && tournament.format !== null) {
    await fields(wrapper).format.setValue(String(tournament.format))
  }

  await wrapper.get('form').trigger('submit')
}

function link(wrapper: VueWrapper, text: string) {
  return wrapper
    .findAll('a')
    .find((candidate) => candidate.text() === text || candidate.attributes('aria-label') === text)
}

function button(wrapper: VueWrapper, text: string) {
  const found = wrapper.findAll('button').find((candidate) => candidate.text() === text)

  if (!found) {
    throw new Error(`No button "${text}" in: ${wrapper.text()}`)
  }

  return found
}

function tournamentsCard(wrapper: VueWrapper) {
  return wrapper.get('[aria-labelledby="tournaments-title"]')
}

function names(wrapper: VueWrapper) {
  return tournamentsCard(wrapper)
    .findAll('.tournament__name')
    .map((name) => name.text())
}

async function inLeague(router: Awaited<ReturnType<typeof mountApp>>['router']) {
  await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('league'))
  expect(router.currentRoute.value.params.id).toBe('3')
}

describe('TournamentFormView, creating', () => {
  it('is opened from the league by its responsible user', async () => {
    apiOfLiga()
    const { wrapper, router } = await mountApp('/leagues/3', { token: '1|abc' })
    await vi.waitFor(() => expect(link(wrapper, 'Crear torneo')).toBeDefined())

    expect(link(wrapper, 'Crear torneo')?.attributes('href')).toBe(NEW)
    await link(wrapper, 'Crear torneo')?.trigger('click')

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('tournament-new'))
    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('Crear torneo'))
    await formShown(wrapper)
    expect(wrapper.text()).toContain('Aparecerá en Liga Norte')
    expect(fields(wrapper).rules.attributes()).toMatchObject({ type: 'url', inputmode: 'url' })
    // Deleting is only for a tournament that exists.
    expect(wrapper.text()).not.toContain('Eliminar torneo')
  })

  it('creates the tournament and lists it in its league', async () => {
    const fetchMock = apiOfLiga()
    const { wrapper, router } = await mountApp(NEW, { token: '1|abc' })

    await fillIn(wrapper, {
      ...clausura,
      tournament_name: '  Clausura 2027 ',
      description: ' Liguilla a ida y vuelta.  ',
      rules_url: ' https://example.com/clausura.pdf ',
    })

    await inLeague(router)
    await vi.waitFor(() =>
      expect(calls(fetchMock, 'POST', '/leagues/3/tournaments')).toHaveLength(1),
    )
    const [, init] = calls(fetchMock, 'POST', '/leagues/3/tournaments')[0]!
    expect(JSON.parse(String(init?.body))).toEqual(clausura)
    expect(init?.headers).toMatchObject({ 'Idempotency-Key': expect.any(String) })
    await vi.waitFor(() => expect(names(wrapper)).toEqual(['Apertura 2027', 'Clausura 2027']))
    await vi.waitFor(() => expect(tournamentsCard(wrapper).text()).not.toContain('Por enviar'))
    expect(link(wrapper, 'Editar Clausura 2027')?.attributes('href')).toBe(
      '/leagues/3/tournaments/12/edit',
    )
  })

  it('creates a tournament without signal, and lets it be edited once the API has it', async () => {
    apiOfLiga()
    const { wrapper, router } = await mountApp('/leagues/3', { token: '1|abc' })
    await vi.waitFor(() => expect(names(wrapper)).toEqual(['Apertura 2027']))
    failingFetch()

    await router.push(NEW)
    await fillIn(wrapper)

    await inLeague(router)
    await vi.waitFor(() => expect(names(wrapper)).toEqual(['Apertura 2027', 'Clausura 2027']))
    expect(tournamentsCard(wrapper).text()).toContain('Por enviar')
    expect(tournamentsCard(wrapper).text()).toContain('Liguilla a ida y vuelta.')
    // It has no id yet, so it can't be edited.
    expect(link(wrapper, 'Editar Apertura 2027')).toBeDefined()
    expect(link(wrapper, 'Editar Clausura 2027')).toBeUndefined()
    expect(pendingCount.value).toBe(1)

    // The API answers with the new tournament; the list isn't asked for again.
    const fetchMock = apiOfLiga()
    await flush()

    expect(calls(fetchMock, 'POST', '/leagues/3/tournaments')).toHaveLength(1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(tournamentsCard(wrapper).text()).not.toContain('Por enviar'))
    expect(names(wrapper)).toEqual(['Apertura 2027', 'Clausura 2027'])
    expect(link(wrapper, 'Editar Clausura 2027')).toBeDefined()
    await expect(readCache('league-tournaments:3')).resolves.toMatchObject({
      data: [torneoApertura, { ...clausura, id: 12, league_id: 3 }],
    })
  })

  it('lists a first tournament waiting to be sent in a league that has none', async () => {
    apiOfLiga({}, [])
    const { wrapper, router } = await mountApp('/leagues/3', { token: '1|abc' })
    await vi.waitFor(() =>
      expect(tournamentsCard(wrapper).text()).toContain('Esta liga todavía no tiene torneos.'),
    )
    failingFetch()

    await router.push(NEW)
    await fillIn(wrapper)

    await inLeague(router)
    await vi.waitFor(() => expect(names(wrapper)).toEqual(['Clausura 2027']))
    expect(tournamentsCard(wrapper).text()).toContain('Por enviar')
    expect(tournamentsCard(wrapper).text()).not.toContain('Esta liga todavía no tiene torneos.')
  })

  it('opens from what is saved on the device, and says it works without signal', async () => {
    await writeCache('leagues', [ligaDeAna])
    await writeCache(CURRENT_USER_KEY, ana)
    resetConnectivity(false)
    failingFetch()
    const { wrapper } = await mountApp(NEW, { token: '1|abc' })

    await formShown(wrapper)
    expect(wrapper.text()).toContain('Sin señal: el torneo se creará en cuanto vuelva la conexión.')
  })

  it('takes the tournament back off and explains why when the API refuses', async () => {
    const message = 'Solo el responsable de la liga puede crear torneos en ella.'
    apiOfLiga({
      '/leagues/3/tournaments': (init) =>
        init.method === 'POST'
          ? jsonResponse(403, { success: false, message })
          : ok([torneoApertura]),
    })
    const { wrapper, router } = await mountApp(NEW, { token: '1|abc' })

    await fillIn(wrapper)

    await inLeague(router)
    await vi.waitFor(() =>
      expect(wrapper.text()).toContain(
        `No se pudo guardar «Crear el torneo Clausura 2027»: ${message}`,
      ),
    )
    await vi.waitFor(() => expect(names(wrapper)).toEqual(['Apertura 2027']))
  })

  it.each([
    [{ tournament_name: '   ' }, 'Escribe el nombre del torneo.'],
    [{ tournament_name: 'a'.repeat(256) }, 'El nombre puede tener hasta 255 caracteres.'],
    [{ description: '' }, 'Escribe una descripción del torneo.'],
    [{ description: 'a'.repeat(256) }, 'La descripción puede tener hasta 255 caracteres.'],
    [{ sport: null }, 'Elige el deporte del torneo.'],
    [{ start_date: '' }, 'Elige la fecha de inicio.'],
    [{ format: null }, 'Elige el formato del torneo.'],
    [{ rules_url: '' }, 'Escribe el enlace al reglamento.'],
    [{ rules_url: 'http://example.com/reglamento.pdf' }, 'El enlace debe empezar con https://.'],
    [{ rules_url: 'example.com/reglamento.pdf' }, 'El enlace debe empezar con https://.'],
    [{ rules_url: 'javascript:alert(1)' }, 'El enlace debe empezar con https://.'],
    [{ rules_url: 'https://exa mple.com' }, 'El enlace debe empezar con https://.'],
    [
      { rules_url: `https://example.com/${'a'.repeat(240)}` },
      'El enlace puede tener hasta 255 caracteres.',
    ],
  ])('checks the tournament before saving it: %j', async (wrong, message) => {
    const fetchMock = apiOfLiga()
    const { wrapper, router } = await mountApp(NEW, { token: '1|abc' })

    await fillIn(wrapper, { ...clausura, ...wrong })

    expect(wrapper.text()).toContain(message)
    expect(router.currentRoute.value.name).toBe('tournament-new')
    expect(pendingCount.value).toBe(0)
    expect(calls(fetchMock, 'POST', '/leagues/3/tournaments')).toHaveLength(0)
  })

  it('says everything that is missing at once', async () => {
    apiOfLiga()
    const { wrapper } = await mountApp(NEW, { token: '1|abc' })

    await formShown(wrapper)
    await wrapper.get('form').trigger('submit')

    expect(wrapper.text()).toContain('Escribe el nombre del torneo.')
    expect(wrapper.text()).toContain('Escribe una descripción del torneo.')
    expect(wrapper.text()).toContain('Elige la fecha de inicio.')
    expect(wrapper.text()).toContain('Elige el formato del torneo.')
    expect(wrapper.text()).toContain('Escribe el enlace al reglamento.')
  })

  it('takes fields of up to 255 characters', async () => {
    const fetchMock = apiOfLiga()
    const { wrapper, router } = await mountApp(NEW, { token: '1|abc' })
    const link255 = `https://example.com/${'a'.repeat(235)}`

    await fillIn(wrapper, {
      ...clausura,
      tournament_name: 'a'.repeat(255),
      description: 'b'.repeat(255),
      rules_url: link255,
    })

    expect(link255).toHaveLength(255)
    await inLeague(router)
    await vi.waitFor(() =>
      expect(calls(fetchMock, 'POST', '/leagues/3/tournaments')).toHaveLength(1),
    )
  })

  it('creates the tournament once, however many times it is sent', async () => {
    apiOfLiga()
    const { wrapper, router } = await mountApp(NEW, { token: '1|abc' })
    await formShown(wrapper)
    failingFetch()
    await fields(wrapper).name.setValue(clausura.tournament_name)
    await fields(wrapper).sport.setValue(String(clausura.sport))
    await fields(wrapper).branch.setValue(String(clausura.branch))
    await fields(wrapper).description.setValue(clausura.description)
    await fields(wrapper).start.setValue(clausura.start_date)
    await fields(wrapper).format.setValue(String(clausura.format))
    await fields(wrapper).rules.setValue(clausura.rules_url)

    await wrapper.get('form').trigger('submit')
    await wrapper.get('form').trigger('submit')

    await inLeague(router)
    expect(pendingCount.value).toBe(1)
    await settle()
  })

  it('has no form for anyone but the responsible user', async () => {
    const fetchMock = apiOfLiga({ '/leagues': () => ok([ligaNorte]) })
    const { wrapper } = await mountApp(NEW, { token: '1|abc' })

    await vi.waitFor(() =>
      expect(wrapper.text()).toContain(
        'Solo el responsable de la liga puede crear torneos en ella.',
      ),
    )
    expect(wrapper.find('form').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Aparecerá en')
    expect(calls(fetchMock, 'POST', '/leagues/3/tournaments')).toHaveLength(0)
  })

  it.each([
    ['there are no leagues', []],
    ['it is not in the list', [{ ...ligaDeAna, id: 4 }]],
  ])('says the league was not found when %s', async (_case, leagues) => {
    apiOfLiga({ '/leagues': () => ok(leagues) })
    const { wrapper } = await mountApp(NEW, { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.text()).toContain('No encontramos esta liga.'))
    expect(wrapper.find('form').exists()).toBe(false)
    expect(link(wrapper, '‹ Liga')).toBeDefined()
  })

  it('waits for what it needs, and says why when it cannot get it', async () => {
    const leagues = deferred<Response>()
    apiOfLiga({ '/leagues': () => leagues.promise })
    const { wrapper } = await mountApp(NEW, { token: '1|abc' })

    expect(wrapper.text()).toContain('Cargando…')
    expect(wrapper.find('form').exists()).toBe(false)

    leagues.resolve(jsonResponse(500, { message: 'Server Error' }))

    await vi.waitFor(() =>
      expect(wrapper.get('[role="alert"]').text()).toBe(
        'Montana tiene un problema temporal. Inténtalo de nuevo en unos minutos.',
      ),
    )
    expect(wrapper.find('form').exists()).toBe(false)
  })

  it('goes back to the league', async () => {
    apiOfLiga()
    const { wrapper, router } = await mountApp(NEW, { token: '1|abc' })
    await formShown(wrapper)

    await link(wrapper, '‹ Liga Norte')?.trigger('click')

    await inLeague(router)
    expect(pendingCount.value).toBe(0)
  })
})

describe('TournamentFormView, editing', () => {
  it('is opened from the league by its responsible user, filled in', async () => {
    apiOfLiga()
    const { wrapper, router } = await mountApp('/leagues/3', { token: '1|abc' })
    await vi.waitFor(() => expect(link(wrapper, 'Editar Apertura 2027')).toBeDefined())

    expect(link(wrapper, 'Editar Apertura 2027')?.attributes('href')).toBe(EDIT)
    await link(wrapper, 'Editar Apertura 2027')?.trigger('click')

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('tournament-edit'))
    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('Editar torneo'))
    await formShown(wrapper)
    expect(fields(wrapper).name.element.value).toBe('Apertura 2027')
    expect(fields(wrapper).description.element.value).toBe('Torneo de 8 jornadas.')
    expect(fields(wrapper).start.element.value).toBe('2027-01-16')
    expect(fields(wrapper).format.element.value).toBe('1')
    expect(
      fields(wrapper)
        .format.findAll('option')
        .map((option) => option.text()),
    ).toEqual([
      'Elige una opción',
      'Todos contra todos, una vuelta',
      'Todos contra todos, ida y vuelta',
    ])
    expect(fields(wrapper).rules.element.value).toBe('https://example.com/reglamento.pdf')
    expect(button(wrapper, 'Guardar cambios').exists()).toBe(true)
  })

  it('saves the changes and shows them in the league', async () => {
    const fetchMock = apiOfLiga()
    const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })

    await fillIn(wrapper, { tournament_name: ' Apertura 2027 (varonil) ' })

    await inLeague(router)
    await vi.waitFor(() => expect(calls(fetchMock, 'PUT', '/tournaments/11')).toHaveLength(1))
    const [, init] = calls(fetchMock, 'PUT', '/tournaments/11')[0]!
    expect(JSON.parse(String(init?.body))).toEqual({
      tournament_name: 'Apertura 2027 (varonil)',
      sport: 1,
      description: 'Torneo de 8 jornadas.',
      rules_url: 'https://example.com/reglamento.pdf',
      start_date: '2027-01-16',
      format: 1,
      branch: 1,
      group_count: 1,
      yellow_card_limit: 5,
    })
    expect(init?.headers).toMatchObject({ 'Idempotency-Key': expect.any(String) })
    await vi.waitFor(() => expect(names(wrapper)).toEqual(['Apertura 2027 (varonil)']))
    await vi.waitFor(() => expect(tournamentsCard(wrapper).text()).not.toContain('Por enviar'))
  })

  it('changes a tournament without signal, and starts from that change next time', async () => {
    apiOfLiga()
    const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })
    await formShown(wrapper)
    failingFetch()

    await fillIn(wrapper, clausura)

    await inLeague(router)
    await vi.waitFor(() => expect(names(wrapper)).toEqual(['Clausura 2027']))
    expect(tournamentsCard(wrapper).text()).toContain('Por enviar')
    expect(tournamentsCard(wrapper).text()).toContain('Liguilla a ida y vuelta.')
    expect(pendingCount.value).toBe(1)

    // Still waiting to be sent: the form opens with what was typed.
    await link(wrapper, 'Editar Clausura 2027')?.trigger('click')
    await formShown(wrapper)
    expect(fields(wrapper).name.element.value).toBe('Clausura 2027')
    expect(fields(wrapper).rules.element.value).toBe('https://example.com/clausura.pdf')
    expect(wrapper.text()).toContain(
      'Sin señal: los cambios se guardarán en cuanto vuelva la conexión.',
    )

    // Once the API takes it, the saved list has the change too.
    const fetchMock = apiOfLiga()
    await flush()

    expect(calls(fetchMock, 'PUT', '/tournaments/11')).toHaveLength(1)
    await expect(readCache('league-tournaments:3')).resolves.toMatchObject({
      // American football has no cards, so no limit of them either.
      data: [{ ...torneoApertura, ...clausura, yellow_card_limit: null }],
    })
    expect(pendingCount.value).toBe(0)
  })

  it.each([
    ['start date', { start_date: '2027-02-06' }],
    ['format', { format: 2 }],
  ])('saves a new %s on its own', async (_case, change) => {
    const fetchMock = apiOfLiga()
    const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })

    await fillIn(wrapper, change)

    await inLeague(router)
    await vi.waitFor(() => expect(calls(fetchMock, 'PUT', '/tournaments/11')).toHaveLength(1))
    expect(
      JSON.parse(String(calls(fetchMock, 'PUT', '/tournaments/11')[0]![1]?.body)),
    ).toMatchObject({ tournament_name: 'Apertura 2027', ...change })
  })

  it('asks for the start date and format of a tournament that has neither', async () => {
    const fetchMock = apiOfLiga({}, [{ ...torneoApertura, start_date: null, format: null }])
    const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })

    await fillIn(wrapper, {})

    expect(wrapper.text()).toContain('Elige la fecha de inicio.')
    expect(wrapper.text()).toContain('Elige el formato del torneo.')
    expect(router.currentRoute.value.name).toBe('tournament-edit')

    await fillIn(wrapper, { start_date: '2027-02-06', format: 2 })

    await inLeague(router)
    await vi.waitFor(() => expect(calls(fetchMock, 'PUT', '/tournaments/11')).toHaveLength(1))
  })

  it('sends nothing when nothing changed', async () => {
    const fetchMock = apiOfLiga()
    const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })

    await fillIn(wrapper, {})

    await inLeague(router)
    expect(pendingCount.value).toBe(0)
    expect(calls(fetchMock, 'PUT', '/tournaments/11')).toHaveLength(0)
  })

  it('never replaces what the user typed with what arrives later', async () => {
    const list = deferred<Response>()
    const fetchMock = apiOfLiga()
    const { wrapper, router } = await mountApp('/leagues/3', { token: '1|abc' })
    await vi.waitFor(() => expect(names(wrapper)).toEqual(['Apertura 2027']))
    fetchMock.mockClear()
    apiOfLiga({ '/leagues/3/tournaments': () => list.promise })

    // The form opens from the saved copy while the list is still on its way.
    await router.push(EDIT)
    await formShown(wrapper)
    await fields(wrapper).name.setValue('Apertura (corregido)')
    list.resolve(ok([{ ...torneoApertura, tournament_name: 'Apertura 2027 renombrado' }]))
    await settle()

    expect(fields(wrapper).name.element.value).toBe('Apertura (corregido)')
  })

  it('takes the change back and explains why when the API refuses', async () => {
    const message = 'El reglamento debe ser un enlace que empiece con https://.'
    apiOfLiga({
      '/tournaments/11': () =>
        jsonResponse(400, { success: false, error: { rules_url: [message] } }),
    })
    const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })

    await fillIn(wrapper, clausura)

    await inLeague(router)
    await vi.waitFor(() =>
      expect(wrapper.text()).toContain(
        `No se pudo guardar «Guardar el torneo Clausura 2027»: ${message}`,
      ),
    )
    await vi.waitFor(() => expect(names(wrapper)).toEqual(['Apertura 2027']))
  })

  it('checks the changes before saving them', async () => {
    const fetchMock = apiOfLiga()
    const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })

    await fillIn(wrapper, { rules_url: 'http://example.com/reglamento.pdf' })

    expect(wrapper.text()).toContain('El enlace debe empezar con https://.')
    expect(router.currentRoute.value.name).toBe('tournament-edit')
    expect(pendingCount.value).toBe(0)
    expect(calls(fetchMock, 'PUT', '/tournaments/11')).toHaveLength(0)
  })

  it('says the tournament was not found', async () => {
    apiOfLiga()
    const { wrapper } = await mountApp('/leagues/3/tournaments/99/edit', { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.text()).toContain('No encontramos este torneo.'))
    expect(wrapper.find('form').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Eliminar torneo')
  })

  it('has no form for anyone but the responsible user', async () => {
    apiOfLiga({ '/leagues': () => ok([ligaNorte]) })
    const { wrapper } = await mountApp(EDIT, { token: '1|abc' })

    await vi.waitFor(() =>
      expect(wrapper.text()).toContain(
        'Solo el responsable de la liga puede modificar sus torneos.',
      ),
    )
    expect(wrapper.find('form').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Eliminar torneo')
  })
})

describe('TournamentFormView, editing a tournament with fixtures', () => {
  const NOTE =
    'Para cambiar la fecha de inicio, el formato o los grupos, elimina antes los partidos.'

  it('changes everything but the start date and format', async () => {
    const fetchMock = apiOfLiga({ '/tournaments/11/fixtures': () => ok([rexHalcones]) })
    const { wrapper } = await mountApp(EDIT, { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.text()).toContain(NOTE))
    expect(wrapper.text()).toContain('Inicio: 16 de enero de 2027')
    expect(wrapper.find('input[type="date"]').exists()).toBe(false)
    // The branch and the limit of yellow cards can change at any time.
    expect(wrapper.findAll('select')).toHaveLength(2)
    expect(fields(wrapper).limit.element.value).toBe('5')

    await wrapper.get('input').setValue('Apertura 2027 A')
    await wrapper.get('form').trigger('submit')

    await vi.waitFor(() => expect(calls(fetchMock, 'PUT', '/tournaments/11')).toHaveLength(1))
    expect(JSON.parse(String(calls(fetchMock, 'PUT', '/tournaments/11')[0]![1]?.body))).toEqual({
      tournament_name: 'Apertura 2027 A',
      sport: 1,
      description: torneoApertura.description,
      rules_url: torneoApertura.rules_url,
      start_date: '2027-01-16',
      format: 1,
      branch: 1,
      group_count: 1,
      yellow_card_limit: 5,
    })
  })

  it('says they are final once there are results', async () => {
    apiOfLiga({
      '/tournaments/11/fixtures': () => ok([{ ...rexHalcones, home_score: 2, away_score: 1 }]),
    })
    const { wrapper } = await mountApp(EDIT, { token: '1|abc' })

    await vi.waitFor(() =>
      expect(wrapper.text()).toContain(
        'Ya hay resultados, así que la fecha de inicio, el formato y los grupos no se pueden cambiar.',
      ),
    )
    expect(wrapper.findAll('select')).toHaveLength(2)
    expect(fields(wrapper).format).toBeUndefined()
    expect(fields(wrapper).groups).toBeUndefined()
  })

  it('puts back a start date and format changed before the fixtures arrived', async () => {
    const late = deferred<Response>()
    const fetchMock = apiOfLiga({ '/tournaments/11/fixtures': () => late.promise })
    const { wrapper } = await mountApp(EDIT, { token: '1|abc' })
    await vi.waitFor(() => expect(wrapper.find('input[type="date"]').exists()).toBe(true))

    await wrapper.get('input').setValue('Apertura 2027 A')
    await wrapper.get('input[type="date"]').setValue('2027-03-06')
    await wrapper.get('select').setValue('2')
    late.resolve(ok([rexHalcones]))
    await vi.waitFor(() => expect(wrapper.text()).toContain(NOTE))
    await wrapper.get('form').trigger('submit')

    await vi.waitFor(() => expect(calls(fetchMock, 'PUT', '/tournaments/11')).toHaveLength(1))
    expect(
      JSON.parse(String(calls(fetchMock, 'PUT', '/tournaments/11')[0]![1]?.body)),
    ).toMatchObject({ tournament_name: 'Apertura 2027 A', start_date: '2027-01-16', format: 1 })
  })
})

describe('TournamentFormView, deleting', () => {
  it('asks before deleting, and can be called off', async () => {
    const fetchMock = apiOfLiga()
    const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })
    await formShown(wrapper)

    await button(wrapper, 'Eliminar torneo').trigger('click')

    expect(wrapper.text()).toContain('¿Eliminar Apertura 2027? Dejará de aparecer en la liga.')
    await button(wrapper, 'Cancelar').trigger('click')

    expect(wrapper.text()).not.toContain('¿Eliminar Apertura 2027?')
    expect(button(wrapper, 'Eliminar torneo').exists()).toBe(true)
    expect(router.currentRoute.value.name).toBe('tournament-edit')
    expect(pendingCount.value).toBe(0)
    expect(calls(fetchMock, 'DELETE', '/tournaments/11')).toHaveLength(0)
  })

  it('deletes the tournament, which leaves its league', async () => {
    const fetchMock = apiOfLiga()
    const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })
    await formShown(wrapper)

    await button(wrapper, 'Eliminar torneo').trigger('click')
    await button(wrapper, 'Sí, eliminar').trigger('click')

    await inLeague(router)
    await vi.waitFor(() => expect(calls(fetchMock, 'DELETE', '/tournaments/11')).toHaveLength(1))
    const [, init] = calls(fetchMock, 'DELETE', '/tournaments/11')[0]!
    expect(init?.body).toBeNull()
    expect(init?.headers).toMatchObject({ 'Idempotency-Key': expect.any(String) })
    await vi.waitFor(() =>
      expect(tournamentsCard(wrapper).text()).toContain('Esta liga todavía no tiene torneos.'),
    )
    expect(names(wrapper)).toEqual([])
    expect(wrapper.text()).not.toContain('No encontramos este torneo.')
  })

  it('deletes a tournament without signal: it is gone at once', async () => {
    apiOfLiga()
    const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })
    await formShown(wrapper)
    failingFetch()

    await button(wrapper, 'Eliminar torneo').trigger('click')
    await button(wrapper, 'Sí, eliminar').trigger('click')

    await inLeague(router)
    await vi.waitFor(() =>
      expect(tournamentsCard(wrapper).text()).toContain('Esta liga todavía no tiene torneos.'),
    )
    expect(pendingCount.value).toBe(1)
    // Still saved until the API deletes it too.
    await expect(readCache('league-tournaments:3')).resolves.toMatchObject({
      data: [torneoApertura],
    })

    const fetchMock = apiOfLiga()
    await flush()

    expect(calls(fetchMock, 'DELETE', '/tournaments/11')).toHaveLength(1)
    await expect(readCache('league-tournaments:3')).resolves.toMatchObject({ data: [] })
    expect(pendingCount.value).toBe(0)
  })

  it('puts the tournament back and explains why when the API refuses', async () => {
    const message = 'Solo el responsable de la liga puede eliminar sus torneos.'
    apiOfLiga({ '/tournaments/11': () => jsonResponse(403, { success: false, message }) })
    const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })
    await formShown(wrapper)

    await button(wrapper, 'Eliminar torneo').trigger('click')
    await button(wrapper, 'Sí, eliminar').trigger('click')

    await inLeague(router)
    await vi.waitFor(() =>
      expect(wrapper.text()).toContain(
        `No se pudo guardar «Eliminar el torneo Apertura 2027»: ${message}`,
      ),
    )
    await vi.waitFor(() => expect(names(wrapper)).toEqual(['Apertura 2027']))
  })

  it('deletes it once, however many times it is confirmed', async () => {
    apiOfLiga()
    const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })
    await formShown(wrapper)
    failingFetch()

    await button(wrapper, 'Eliminar torneo').trigger('click')
    const confirm = button(wrapper, 'Sí, eliminar')
    await Promise.all([confirm.trigger('click'), confirm.trigger('click')])

    await inLeague(router)
    expect(pendingCount.value).toBe(1)
    await settle()
  })
})

describe('TournamentFormView, the tournament’s sport', () => {
  const NOTE = 'Para cambiar el deporte, quita antes los equipos del torneo.'

  it('opens with the tournament’s, and changes while it has no teams', async () => {
    const fetchMock = apiOfLiga({ '/tournaments/11/teams': () => ok([]) })
    const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })
    await formShown(wrapper)
    await settle()
    expect(fields(wrapper).sport.element.value).toBe('1')
    expect(wrapper.text()).not.toContain(NOTE)

    await fillIn(wrapper, { sport: 2 })

    await inLeague(router)
    await vi.waitFor(() => expect(calls(fetchMock, 'PUT', '/tournaments/11')).toHaveLength(1))
    expect(
      JSON.parse(String(calls(fetchMock, 'PUT', '/tournaments/11')[0]![1]?.body)),
    ).toMatchObject({ sport: 2 })
    await vi.waitFor(() => expect(wrapper.text()).toContain('Fútbol americano'))
  })

  it('stays while the tournament has teams', async () => {
    const fetchMock = apiOfLiga({
      '/tournaments/11/teams': () => ok([{ id: 7, team_name: 'Team Rex', sport: 1 }]),
    })
    const { wrapper } = await mountApp(EDIT, { token: '1|abc' })
    await formShown(wrapper)

    await vi.waitFor(() => expect(wrapper.text()).toContain(NOTE))
    expect(wrapper.text()).toContain('Fútbol soccer')
    // The branch, the format, the groups and the limit of yellow cards are left to pick.
    expect(wrapper.findAll('select')).toHaveLength(4)
    expect(fields(wrapper).sport).toBeUndefined()

    await fillIn(wrapper, { tournament_name: 'Apertura 2027 A' })

    await vi.waitFor(() => expect(calls(fetchMock, 'PUT', '/tournaments/11')).toHaveLength(1))
    expect(
      JSON.parse(String(calls(fetchMock, 'PUT', '/tournaments/11')[0]![1]?.body)),
    ).toMatchObject({ tournament_name: 'Apertura 2027 A', sport: 1 })
  })

  it('goes back to what it has to be when the teams arrive late', async () => {
    const late = deferred<Response>()
    apiOfLiga({ '/tournaments/11/teams': () => late.promise })
    const { wrapper } = await mountApp(EDIT, { token: '1|abc' })
    await formShown(wrapper)
    await fields(wrapper).sport.setValue('2')

    late.resolve(ok([{ id: 7, team_name: 'Team Rex', sport: 1 }]))

    await vi.waitFor(() => expect(wrapper.text()).toContain(NOTE))
    await wrapper.get('form').trigger('submit')
    await settle()
    expect(wrapper.text()).not.toContain('Fútbol americano')
  })
})

describe('TournamentFormView, the limit of yellow cards', () => {
  const copa = { ...clausura, tournament_name: 'Copa 2027', sport: 1 }

  const body = (fetchMock: ReturnType<typeof fakeApi>, method: string, path: string) =>
    JSON.parse(String(calls(fetchMock, method, path)[0]![1]?.body))

  async function saved(fetchMock: ReturnType<typeof fakeApi>) {
    await vi.waitFor(() => expect(calls(fetchMock, 'PUT', '/tournaments/11')).toHaveLength(1))

    return body(fetchMock, 'PUT', '/tournaments/11')
  }

  it('is asked for only in soccer, starting at the usual five', async () => {
    apiOfLiga()
    const { wrapper } = await mountApp(NEW, { token: '1|abc' })
    await formShown(wrapper)
    expect(fields(wrapper).limit).toBeUndefined()
    expect(wrapper.text()).not.toContain(LIMIT)

    await fields(wrapper).sport.setValue('1')

    expect(fields(wrapper).limit.element.value).toBe('5')
    expect(
      fields(wrapper)
        .limit.findAll('option')
        .map((option) => option.text()),
    ).toEqual([
      'Elige una opción',
      '2 amarillas',
      '3 amarillas',
      '4 amarillas',
      '5 amarillas',
      '6 amarillas',
      '7 amarillas',
      '8 amarillas',
      '9 amarillas',
      '10 amarillas',
      'Nunca: las amarillas no suspenden',
    ])
    expect(wrapper.text()).toContain('Una expulsión siempre suspende un partido.')

    await fields(wrapper).sport.setValue('2')

    expect(fields(wrapper).limit).toBeUndefined()
    expect(wrapper.text()).not.toContain(LIMIT)
  })

  it.each([
    ['the usual limit', null, 5],
    ['the limit picked', '3', 3],
    ['no limit', '0', null],
  ])('creates a soccer tournament with %s', async (_case, pick, limit) => {
    const fetchMock = apiOfLiga()
    const { wrapper, router } = await mountApp(NEW, { token: '1|abc' })
    await formShown(wrapper)
    await fields(wrapper).sport.setValue('1')

    if (pick !== null) {
      await fields(wrapper).limit.setValue(pick)
    }

    await fillIn(wrapper, copa)

    await inLeague(router)
    await vi.waitFor(() =>
      expect(calls(fetchMock, 'POST', '/leagues/3/tournaments')).toHaveLength(1),
    )
    expect(body(fetchMock, 'POST', '/leagues/3/tournaments')).toEqual({
      ...copa,
      yellow_card_limit: limit,
    })
  })

  it('sends nothing of it for American football, even after one was picked', async () => {
    const fetchMock = apiOfLiga()
    const { wrapper, router } = await mountApp(NEW, { token: '1|abc' })
    await formShown(wrapper)
    await fields(wrapper).sport.setValue('1')
    await fields(wrapper).limit.setValue('3')

    await fillIn(wrapper, clausura)

    await inLeague(router)
    await vi.waitFor(() =>
      expect(calls(fetchMock, 'POST', '/leagues/3/tournaments')).toHaveLength(1),
    )
    expect(body(fetchMock, 'POST', '/leagues/3/tournaments')).toEqual(clausura)
    expect(body(fetchMock, 'POST', '/leagues/3/tournaments')).not.toHaveProperty(
      'yellow_card_limit',
    )
  })

  it.each([
    [3, '3'],
    [10, '10'],
    [null, '0'],
  ])('opens with the tournament’s own: %s', async (limit, shown) => {
    apiOfLiga({}, [{ ...torneoApertura, yellow_card_limit: limit }])
    const { wrapper } = await mountApp(EDIT, { token: '1|abc' })
    await formShown(wrapper)

    expect(fields(wrapper).limit.element.value).toBe(shown)
  })

  it.each([
    ['another limit', '3', 3],
    ['no limit', '0', null],
  ])('saves %s on its own', async (_case, pick, limit) => {
    const fetchMock = apiOfLiga()
    const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })
    await formShown(wrapper)

    await fields(wrapper).limit.setValue(pick)
    await wrapper.get('form').trigger('submit')

    await inLeague(router)
    expect(await saved(fetchMock)).toEqual({
      tournament_name: 'Apertura 2027',
      sport: 1,
      description: torneoApertura.description,
      rules_url: torneoApertura.rules_url,
      start_date: '2027-01-16',
      format: 1,
      branch: 1,
      group_count: 1,
      yellow_card_limit: limit,
    })
  })

  it('is never asked for when editing an American football tournament', async () => {
    const fetchMock = apiOfLiga({}, [{ ...torneoApertura, sport: 2, yellow_card_limit: null }])
    const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })
    await formShown(wrapper)
    expect(fields(wrapper).limit).toBeUndefined()

    await fillIn(wrapper, { tournament_name: 'Apertura 2027 A' })

    await inLeague(router)
    expect(await saved(fetchMock)).not.toHaveProperty('yellow_card_limit')
  })

  it('gives a tournament that becomes a soccer one the limit shown', async () => {
    const fetchMock = apiOfLiga({}, [{ ...torneoApertura, sport: 2, yellow_card_limit: null }])
    const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })
    await formShown(wrapper)

    await fields(wrapper).sport.setValue('1')
    expect(fields(wrapper).limit.element.value).toBe('5')
    await wrapper.get('form').trigger('submit')

    await inLeague(router)
    expect(await saved(fetchMock)).toMatchObject({ sport: 1, yellow_card_limit: 5 })
  })

  it('takes the limit away from a tournament that becomes an American football one', async () => {
    const fetchMock = apiOfLiga()
    const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })

    await fillIn(wrapper, { sport: 2 })

    await inLeague(router)
    expect(await saved(fetchMock)).not.toHaveProperty('yellow_card_limit')
    // The league shows it without one from then on.
    await expect(readCache('league-tournaments:3')).resolves.toMatchObject({
      data: [{ id: 11, sport: 2, yellow_card_limit: null }],
    })
  })

  describe('of a tournament saved before the API told it', () => {
    it('shows the usual one, and sends nothing when nothing changed', async () => {
      const fetchMock = apiOfLiga({}, [aperturaWithoutLimit])
      const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })
      await formShown(wrapper)
      expect(fields(wrapper).limit.element.value).toBe('5')

      await fillIn(wrapper, {})

      await inLeague(router)
      expect(pendingCount.value).toBe(0)
      expect(calls(fetchMock, 'PUT', '/tournaments/11')).toHaveLength(0)
    })

    it('is left to the API when something else changes', async () => {
      const fetchMock = apiOfLiga({}, [aperturaWithoutLimit])
      const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })

      await fillIn(wrapper, { tournament_name: 'Apertura 2027 A' })

      await inLeague(router)
      const sent = await saved(fetchMock)
      expect(sent).toMatchObject({ tournament_name: 'Apertura 2027 A', sport: 1 })
      expect(sent).not.toHaveProperty('yellow_card_limit')
    })

    it.each([
      ['another one', '4', 4],
      ['the usual one', '5', 5],
    ])('is sent once the user picks %s', async (_case, pick, limit) => {
      const fetchMock = apiOfLiga({}, [aperturaWithoutLimit])
      const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })
      await formShown(wrapper)

      await fields(wrapper).limit.setValue(pick)
      await wrapper.get('form').trigger('submit')

      await inLeague(router)
      expect(await saved(fetchMock)).toMatchObject({ yellow_card_limit: limit })
    })
  })

  it('asks to pick one when the tournament has a limit the form does not offer', async () => {
    const fetchMock = apiOfLiga({}, [{ ...torneoApertura, yellow_card_limit: 15 }])
    const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })

    await fillIn(wrapper, {})

    expect(wrapper.text()).toContain('Elige cuántas amarillas suspenden a un jugador.')
    expect(router.currentRoute.value.name).toBe('tournament-edit')
    expect(calls(fetchMock, 'PUT', '/tournaments/11')).toHaveLength(0)

    await fields(wrapper).limit.setValue('10')
    await wrapper.get('form').trigger('submit')

    await inLeague(router)
    expect(await saved(fetchMock)).toMatchObject({ yellow_card_limit: 10 })
  })
})

describe('TournamentFormView, the tournament’s branch', () => {
  const ASK = 'Elige la rama del torneo.'
  const SEVERAL =
    'El torneo tiene equipos de distintas ramas. Para elegir su rama, quita antes los que no sean de ella.'
  const rex = { id: 7, team_name: 'Team Rex', sport: 1 }

  const offered = (wrapper: VueWrapper) =>
    fields(wrapper)
      .branch.findAll('option:not([disabled])')
      .map((option) => option.text())

  it('has to be chosen for a new tournament, of the ones its sport has', async () => {
    const fetchMock = apiOfLiga()
    const { wrapper, router } = await mountApp(NEW, { token: '1|abc' })
    await formShown(wrapper)
    expect(offered(wrapper)).toEqual(['Varonil', 'Femenil'])
    expect(wrapper.text()).toContain('Solo entran al torneo equipos de esta rama.')

    await fields(wrapper).sport.setValue('3')
    expect(offered(wrapper)).toEqual(['Varonil', 'Femenil', 'Mixta'])
    await fields(wrapper).sport.setValue('2')
    expect(offered(wrapper)).toEqual(['Varonil', 'Femenil'])

    await fillIn(wrapper, { ...clausura, branch: null })

    expect(wrapper.text()).toContain(ASK)
    expect(router.currentRoute.value.name).toBe('tournament-new')
    expect(pendingCount.value).toBe(0)
    expect(calls(fetchMock, 'POST', '/leagues/3/tournaments')).toHaveLength(0)
  })

  it('is sent with a new tournament, and shown with it in its league', async () => {
    const fetchMock = apiOfLiga()
    const { wrapper, router } = await mountApp(NEW, { token: '1|abc' })

    await fillIn(wrapper, { ...clausura, sport: 3, branch: 3 })

    await inLeague(router)
    await vi.waitFor(() =>
      expect(calls(fetchMock, 'POST', '/leagues/3/tournaments')).toHaveLength(1),
    )
    expect(
      JSON.parse(String(calls(fetchMock, 'POST', '/leagues/3/tournaments')[0]![1]?.body)),
    ).toMatchObject({ sport: 3, branch: 3 })
    await vi.waitFor(() => expect(tournamentsCard(wrapper).text()).toContain('Rama mixta'))
    expect(tournamentsCard(wrapper).text()).toContain('Flag football')
  })

  it('is let go when the sport changes to one that does not have it', async () => {
    const fetchMock = apiOfLiga()
    const { wrapper } = await mountApp(NEW, { token: '1|abc' })
    await formShown(wrapper)
    await fields(wrapper).sport.setValue('3')
    await fields(wrapper).branch.setValue('2')

    // Soccer is played by women too: it stays.
    await fields(wrapper).sport.setValue('1')
    await settle()
    expect(fields(wrapper).branch.element.value).toBe('2')

    await fields(wrapper).sport.setValue('3')
    await fields(wrapper).branch.setValue('3')
    await fields(wrapper).sport.setValue('1')
    await settle()
    expect(fields(wrapper).branch.element.value).not.toBe('3')

    await fillIn(wrapper, { ...clausura, sport: null, branch: null })

    expect(wrapper.text()).toContain(ASK)
    expect(calls(fetchMock, 'POST', '/leagues/3/tournaments')).toHaveLength(0)
  })

  it('opens with the tournament’s, which can be changed', async () => {
    const fetchMock = apiOfLiga()
    const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })
    await formShown(wrapper)
    await settle()
    expect(fields(wrapper).branch.element.value).toBe('1')

    await fillIn(wrapper, { branch: 2 })

    await inLeague(router)
    await vi.waitFor(() => expect(calls(fetchMock, 'PUT', '/tournaments/11')).toHaveLength(1))
    expect(
      JSON.parse(String(calls(fetchMock, 'PUT', '/tournaments/11')[0]![1]?.body)),
    ).toMatchObject({ branch: 2 })
    await vi.waitFor(() => expect(tournamentsCard(wrapper).text()).toContain('Rama femenil'))
  })

  it('can only be the one of the teams already in the tournament', async () => {
    apiOfLiga({
      '/tournaments/11/teams': () =>
        ok([
          { ...rex, branch: 1 },
          { ...rex, id: 8, branch: null },
        ]),
    })
    const { wrapper } = await mountApp(EDIT, { token: '1|abc' })
    await formShown(wrapper)

    await vi.waitFor(() => expect(offered(wrapper)).toEqual(['Varonil']))
    expect(fields(wrapper).branch.element.value).toBe('1')
    expect(wrapper.text()).not.toContain(SEVERAL)
  })

  it('can be any of its sport’s while none of its teams chose theirs', async () => {
    apiOfLiga({ '/tournaments/11/teams': () => ok([rex, { ...rex, id: 8, branch: null }]) })
    const { wrapper } = await mountApp(EDIT, { token: '1|abc' })
    await formShown(wrapper)
    await settle()

    expect(offered(wrapper)).toEqual(['Varonil', 'Femenil'])
  })

  it('is asked for when the tournament was made before there were branches', async () => {
    const fetchMock = apiOfLiga({}, [{ ...torneoApertura, branch: null }])
    const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })

    await fillIn(wrapper, { tournament_name: 'Apertura 2027 A' })

    expect(wrapper.text()).toContain(ASK)
    expect(router.currentRoute.value.name).toBe('tournament-edit')
    expect(calls(fetchMock, 'PUT', '/tournaments/11')).toHaveLength(0)

    await fillIn(wrapper, { branch: 1 })

    await inLeague(router)
    await vi.waitFor(() => expect(calls(fetchMock, 'PUT', '/tournaments/11')).toHaveLength(1))
    expect(
      JSON.parse(String(calls(fetchMock, 'PUT', '/tournaments/11')[0]![1]?.body)),
    ).toMatchObject({ tournament_name: 'Apertura 2027 A', branch: 1 })
  })

  it('stays as it is while the tournament has teams of several branches', async () => {
    const fetchMock = apiOfLiga(
      {
        '/tournaments/11/teams': () =>
          ok([
            { ...rex, branch: 1 },
            { ...rex, id: 8, branch: 2 },
          ]),
      },
      [{ ...torneoApertura, branch: null }],
    )
    const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })
    await formShown(wrapper)

    await vi.waitFor(() => expect(wrapper.text()).toContain(SEVERAL))
    expect(fields(wrapper).branch).toBeUndefined()

    await fillIn(wrapper, { tournament_name: 'Apertura 2027 A' })

    await inLeague(router)
    await vi.waitFor(() => expect(calls(fetchMock, 'PUT', '/tournaments/11')).toHaveLength(1))
    const sent = JSON.parse(String(calls(fetchMock, 'PUT', '/tournaments/11')[0]![1]?.body))
    expect(sent).toMatchObject({ tournament_name: 'Apertura 2027 A' })
    expect(sent).not.toHaveProperty('branch')
  })

  it('goes back to none when teams of another branch arrive late', async () => {
    const late = deferred<Response>()
    const fetchMock = apiOfLiga({ '/tournaments/11/teams': () => late.promise }, [
      { ...torneoApertura, branch: null },
    ])
    const { wrapper } = await mountApp(EDIT, { token: '1|abc' })
    await formShown(wrapper)
    await fields(wrapper).branch.setValue('2')

    late.resolve(ok([{ ...rex, branch: 1 }]))

    await vi.waitFor(() => expect(offered(wrapper)).toEqual(['Varonil']))
    await wrapper.get('form').trigger('submit')

    expect(wrapper.text()).toContain(ASK)
    expect(calls(fetchMock, 'PUT', '/tournaments/11')).toHaveLength(0)
  })
})

describe('TournamentFormView, the groups', () => {
  it('are one unless the responsible user says otherwise, and up to eight', async () => {
    const fetchMock = apiOfLiga()
    const { wrapper, router } = await mountApp(NEW, { token: '1|abc' })
    await formShown(wrapper)

    expect(fields(wrapper).groups.element.value).toBe('1')
    expect(
      fields(wrapper)
        .groups.findAll('option:not([disabled])')
        .map((option) => option.text()),
    ).toEqual([
      'Un solo grupo',
      '2 grupos',
      '3 grupos',
      '4 grupos',
      '5 grupos',
      '6 grupos',
      '7 grupos',
      '8 grupos',
    ])
    expect(wrapper.text()).toContain('Con un solo grupo, todos juegan contra todos.')

    await fillIn(wrapper)

    await inLeague(router)
    await vi.waitFor(() =>
      expect(calls(fetchMock, 'POST', '/leagues/3/tournaments')).toHaveLength(1),
    )
    expect(
      JSON.parse(String(calls(fetchMock, 'POST', '/leagues/3/tournaments')[0]![1]?.body)),
    ).toMatchObject({ group_count: 1 })
    await settle()
    expect(tournamentsCard(wrapper).text()).not.toContain('grupo')
  })

  it('are sent with a new tournament, and told with it in its league', async () => {
    const fetchMock = apiOfLiga()
    const { wrapper, router } = await mountApp(NEW, { token: '1|abc' })
    await formShown(wrapper)
    await fields(wrapper).groups.setValue('4')

    await fillIn(wrapper)

    await inLeague(router)
    await vi.waitFor(() =>
      expect(calls(fetchMock, 'POST', '/leagues/3/tournaments')).toHaveLength(1),
    )
    expect(
      JSON.parse(String(calls(fetchMock, 'POST', '/leagues/3/tournaments')[0]![1]?.body)),
    ).toMatchObject({ group_count: 4 })
    await vi.waitFor(() => expect(tournamentsCard(wrapper).text()).toContain('4 grupos'))
  })

  it('open with the tournament’s, and go back to one', async () => {
    const fetchMock = apiOfLiga({}, [{ ...torneoApertura, group_count: 3 }])
    const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })
    await formShown(wrapper)
    await settle()
    expect(fields(wrapper).groups.element.value).toBe('3')

    await fields(wrapper).groups.setValue('1')
    await wrapper.get('form').trigger('submit')

    await inLeague(router)
    await vi.waitFor(() => expect(calls(fetchMock, 'PUT', '/tournaments/11')).toHaveLength(1))
    expect(
      JSON.parse(String(calls(fetchMock, 'PUT', '/tournaments/11')[0]![1]?.body)),
    ).toMatchObject({ group_count: 1 })
    await settle()
    expect(tournamentsCard(wrapper).text()).not.toContain('3 grupos')
  })

  it('are one for a tournament saved before the API told, with nothing to send', async () => {
    const { group_count: count, ...older } = torneoApertura
    expect(count).toBe(1)
    const fetchMock = apiOfLiga({}, [older as Tournament])
    const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })
    await formShown(wrapper)
    await settle()

    expect(fields(wrapper).groups.element.value).toBe('1')

    await wrapper.get('form').trigger('submit')

    await inLeague(router)
    expect(pendingCount.value).toBe(0)
    expect(calls(fetchMock, 'PUT', '/tournaments/11')).toHaveLength(0)
  })

  it('go back to the tournament’s when its matches arrive late', async () => {
    const late = deferred<Response>()
    const fetchMock = apiOfLiga({ '/tournaments/11/fixtures': () => late.promise })
    const { wrapper } = await mountApp(EDIT, { token: '1|abc' })
    await formShown(wrapper)
    await vi.waitFor(() => expect(fields(wrapper).groups).toBeDefined())

    await wrapper.get('input').setValue('Apertura 2027 A')
    await fields(wrapper).groups.setValue('2')
    late.resolve(ok([rexHalcones]))
    await vi.waitFor(() => expect(fields(wrapper).groups).toBeUndefined())
    await wrapper.get('form').trigger('submit')

    await vi.waitFor(() => expect(calls(fetchMock, 'PUT', '/tournaments/11')).toHaveLength(1))
    expect(
      JSON.parse(String(calls(fetchMock, 'PUT', '/tournaments/11')[0]![1]?.body)),
    ).toMatchObject({ tournament_name: 'Apertura 2027 A', group_count: 1 })
  })

  it('are told, and not asked for, once the tournament has matches', async () => {
    apiOfLiga({ '/tournaments/11/fixtures': () => ok([rexHalcones]) }, [
      { ...torneoApertura, group_count: 2 },
    ])
    const { wrapper } = await mountApp(EDIT, { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.get('form').text()).toContain('2 grupos'))
    expect(fields(wrapper).groups).toBeUndefined()
  })
})
