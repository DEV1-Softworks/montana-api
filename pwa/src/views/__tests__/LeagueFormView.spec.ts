import type { VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ana, fakeApi, ligaNorte, ok, torneoApertura } from '@/__tests__/api'
import { deferred, mountApp } from '@/__tests__/app'
import { failingFetch, jsonResponse, settle } from '@/__tests__/helpers'
import type { League } from '@/api/leagues'
import { readCache, writeCache } from '@/lib/cache'
import { resetConnectivity } from '@/lib/connectivity'
import { flush, pendingCount } from '@/lib/outbox'

/** Ana is responsible for Liga Norte here, so she may change it. */
const ligaDeAna = { ...ligaNorte, responsible_user_id: ana.id }

const sur = {
  name: 'Liga Sur',
  address: 'Calle 5, Saltillo',
  coordinates: '25.4232, -101.0053',
}
const surFields = {
  league_name: 'Liga Sur',
  address: 'Calle 5, Saltillo',
  latitude: '25.4232',
  longitude: '-101.0053',
}

const NEW = '/leagues/new'
const EDIT = '/leagues/3/edit'

/** Has the device say which time zone it is in: a new league starts there. */
function deviceIn(timeZone: string) {
  vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
    timeZone,
  } as Intl.ResolvedDateTimeFormatOptions)
}

// Wherever the tests run, the device is in Monterrey, which keeps the centre's hour.
beforeEach(() => deviceIn('America/Monterrey'))
afterEach(() => vi.restoreAllMocks())

const timezone = (wrapper: VueWrapper) => wrapper.get('select')

/**
 * The API as Ana sees it: it starts with Liga Norte (id 3), and creating,
 * changing and deleting leagues shows in the list.
 */
function apiOfLeagues(answers: Parameters<typeof fakeApi>[0] = {}, initial = [ligaDeAna]) {
  let leagues: League[] = [...initial]

  return fakeApi({
    '/leagues': (init) => {
      if (init.method !== 'POST') {
        return ok(leagues)
      }

      const created = { ...JSON.parse(String(init.body)), id: 4, responsible_user_id: ana.id }
      leagues = [...leagues, created]

      return jsonResponse(200, {
        success: true,
        message: 'Liga creada correctamente',
        data: created,
      })
    },
    '/leagues/3': (init) => {
      leagues =
        init.method === 'DELETE'
          ? leagues.filter((each) => each.id !== 3)
          : leagues.map((each) =>
              each.id === 3 ? { ...each, ...JSON.parse(String(init.body)) } : each,
            )

      return jsonResponse(200, { success: true, message: 'Listo' })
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
  const [name, address, coordinates] = wrapper.findAll('input')

  return { name: name!, address: address!, coordinates: coordinates! }
}

async function formShown(wrapper: VueWrapper) {
  await vi.waitFor(() => expect(wrapper.find('form').exists()).toBe(true))
}

async function type(wrapper: VueWrapper, league: Partial<typeof sur>) {
  await formShown(wrapper)

  for (const key of ['name', 'address', 'coordinates'] as const) {
    if (league[key] !== undefined) {
      await fields(wrapper)[key].setValue(league[key])
    }
  }
}

async function fillIn(wrapper: VueWrapper, league: Partial<typeof sur> = sur) {
  await type(wrapper, league)
  await wrapper.get('form').trigger('submit')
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

function leaguesCard(wrapper: VueWrapper) {
  return wrapper.get('[aria-labelledby="leagues-title"]')
}

function names(wrapper: VueWrapper) {
  return leaguesCard(wrapper)
    .findAll('strong')
    .map((name) => name.text())
}

type Router = Awaited<ReturnType<typeof mountApp>>['router']

async function on(router: Router, path: string) {
  await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe(path))
}

describe('LeagueFormView, creating', () => {
  it('is opened from home by anyone signed in', async () => {
    apiOfLeagues()
    const { wrapper, router } = await mountApp('/', { token: '1|abc' })

    expect(link(wrapper, 'Crear liga')?.attributes('href')).toBe(NEW)
    await link(wrapper, 'Crear liga')?.trigger('click')

    await on(router, NEW)
    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('Crear liga'))
    expect(wrapper.text()).toContain('Serás su responsable')
    expect(link(wrapper, '‹ Inicio')?.attributes('href')).toBe('/')
    // Deleting is only for a league that exists.
    expect(wrapper.text()).not.toContain('Eliminar liga')
  })

  it('creates the league and lists it at home', async () => {
    const fetchMock = apiOfLeagues()
    const { wrapper, router } = await mountApp(NEW, { token: '1|abc' })

    await fillIn(wrapper, {
      name: '  Liga Sur ',
      address: ' Calle 5, Saltillo ',
      coordinates: ' (25.42320, -101.0053) ',
    })

    await on(router, '/')
    await vi.waitFor(() => expect(calls(fetchMock, 'POST', '/leagues')).toHaveLength(1))
    const [, init] = calls(fetchMock, 'POST', '/leagues')[0]!
    // In the time zone the device is in, which nobody had to pick.
    expect(JSON.parse(String(init?.body))).toEqual({
      ...surFields,
      timezone: 'America/Mexico_City',
    })
    expect(init?.headers).toMatchObject({ 'Idempotency-Key': expect.any(String) })
    await vi.waitFor(() => expect(names(wrapper)).toEqual(['Liga Norte', 'Liga Sur']))
    await vi.waitFor(() => expect(leaguesCard(wrapper).text()).not.toContain('Por enviar'))
    expect(
      leaguesCard(wrapper)
        .findAll('a')
        .map((each) => each.attributes('href')),
    ).toEqual(['/leagues/3', '/leagues/4', NEW])
  })

  it('creates a league without signal, and lets it be opened once the API has it', async () => {
    apiOfLeagues()
    const { wrapper, router } = await mountApp('/', { token: '1|abc' })
    await vi.waitFor(() => expect(names(wrapper)).toEqual(['Liga Norte']))
    failingFetch()

    await router.push(NEW)
    await fillIn(wrapper)

    await on(router, '/')
    await vi.waitFor(() => expect(names(wrapper)).toEqual(['Liga Norte', 'Liga Sur']))
    expect(leaguesCard(wrapper).text()).toContain('Por enviar')
    // It has no id yet, so it has no page to open.
    expect(leaguesCard(wrapper).findAll('a')).toHaveLength(2)
    expect(pendingCount.value).toBe(1)

    // The API answers with the new league; the list isn't asked for again.
    const fetchMock = apiOfLeagues()
    await flush()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(leaguesCard(wrapper).text()).not.toContain('Por enviar'))
    expect(leaguesCard(wrapper).findAll('a')[1]?.attributes('href')).toBe('/leagues/4')
    await expect(readCache('leagues')).resolves.toMatchObject({
      data: [ligaDeAna, { ...surFields, id: 4, responsible_user_id: ana.id }],
    })
  })

  it('needs nothing saved on the device, and says it works without signal', async () => {
    resetConnectivity(false)
    failingFetch()
    const { wrapper, router } = await mountApp(NEW, { token: '1|abc' })

    expect(wrapper.text()).toContain('Sin señal: la liga se creará en cuanto vuelva la conexión.')
    await fillIn(wrapper)

    await on(router, '/')
    await vi.waitFor(() => expect(names(wrapper)).toEqual(['Liga Sur']))
  })

  it('links to the place typed, to check it on the map', async () => {
    apiOfLeagues()
    const { wrapper } = await mountApp(NEW, { token: '1|abc' })
    await formShown(wrapper)
    expect(link(wrapper, 'Comprobar en el mapa')).toBeUndefined()

    await type(wrapper, { coordinates: sur.coordinates })

    expect(link(wrapper, 'Comprobar en el mapa')?.attributes()).toMatchObject({
      href: 'https://www.google.com/maps/search/?api=1&query=25.4232%2C-101.0053',
      target: '_blank',
      rel: 'noopener noreferrer',
    })
  })

  it.each([
    [{ name: '   ' }, 'Escribe el nombre de la liga.'],
    [{ name: 'a'.repeat(256) }, 'El nombre puede tener hasta 255 caracteres.'],
    [{ address: '' }, 'Escribe la dirección de la liga.'],
    [{ address: 'a'.repeat(256) }, 'La dirección puede tener hasta 255 caracteres.'],
    [{ coordinates: ' ' }, 'Escribe las coordenadas de la liga.'],
    [{ coordinates: '25.4232' }, 'Escribe la latitud y la longitud, por ejemplo:'],
    // The wrong way round: no latitude is beyond 90.
    [{ coordinates: '-101.0053, 25.4232' }, 'Escribe la latitud y la longitud, por ejemplo:'],
  ])('checks the league before saving it: %j', async (wrong, message) => {
    const fetchMock = apiOfLeagues()
    const { wrapper, router } = await mountApp(NEW, { token: '1|abc' })

    await fillIn(wrapper, { ...sur, ...wrong })

    expect(wrapper.text()).toContain(message)
    expect(router.currentRoute.value.name).toBe('league-new')
    expect(pendingCount.value).toBe(0)
    expect(calls(fetchMock, 'POST', '/leagues')).toHaveLength(0)
  })

  it('says everything that is missing at once', async () => {
    apiOfLeagues()
    const { wrapper } = await mountApp(NEW, { token: '1|abc' })

    await fillIn(wrapper, {})

    expect(wrapper.text()).toContain('Escribe el nombre de la liga.')
    expect(wrapper.text()).toContain('Escribe la dirección de la liga.')
    expect(wrapper.text()).toContain('Escribe las coordenadas de la liga.')
  })

  it('creates the league once, however many times it is sent', async () => {
    apiOfLeagues()
    const { wrapper, router } = await mountApp(NEW, { token: '1|abc' })
    failingFetch()
    await type(wrapper, sur)

    await wrapper.get('form').trigger('submit')
    await wrapper.get('form').trigger('submit')

    await on(router, '/')
    expect(pendingCount.value).toBe(1)
    await settle()
  })

  it('takes the league back off and explains why when the API refuses', async () => {
    const message = 'El campo nombre de la liga es obligatorio.'
    apiOfLeagues({
      '/leagues': (init) =>
        init.method === 'POST'
          ? jsonResponse(400, { success: false, error: { league_name: [message] } })
          : ok([ligaDeAna]),
    })
    const { wrapper, router } = await mountApp(NEW, { token: '1|abc' })

    await fillIn(wrapper)

    await on(router, '/')
    await vi.waitFor(() =>
      expect(wrapper.text()).toContain(`No se pudo guardar «Crear la liga Liga Sur»: ${message}`),
    )
    await vi.waitFor(() => expect(names(wrapper)).toEqual(['Liga Norte']))
  })
})

describe('LeagueFormView, the league’s time zone', () => {
  const inTijuana = { ...ligaDeAna, timezone: 'America/Tijuana' }

  it('offers Mexico’s time zones, and says what the choice is for', async () => {
    apiOfLeagues()
    const { wrapper } = await mountApp(NEW, { token: '1|abc' })
    await formShown(wrapper)

    expect(wrapper.get('label[for="' + timezone(wrapper).attributes('id') + '"]').text()).toBe(
      'Zona horaria',
    )
    expect(
      timezone(wrapper)
        .findAll('option:not([disabled])')
        .map((option) => [option.attributes('value'), option.text()]),
    ).toEqual([
      ['America/Mexico_City', 'Centro: Ciudad de México, Guadalajara, Monterrey'],
      ['America/Cancun', 'Sureste: Quintana Roo'],
      ['America/Mazatlan', 'Pacífico: Sonora, Sinaloa, Nayarit, Baja California Sur'],
      ['America/Tijuana', 'Noroeste: Baja California'],
      ['America/Matamoros', 'Frontera noreste: Nuevo Laredo, Reynosa, Matamoros'],
      ['America/Ciudad_Juarez', 'Ciudad Juárez y municipios vecinos'],
    ])
    expect(wrapper.text()).toContain(
      'La hora de los partidos es la de esta zona. Así el calendario de cada equipo la muestra bien en cualquier teléfono.',
    )
    expect(timezone(wrapper).element.value).toBe('America/Mexico_City')
  })

  it('starts a new league in the time zone the device is in', async () => {
    deviceIn('America/Hermosillo')
    const fetchMock = apiOfLeagues()
    const { wrapper, router } = await mountApp(NEW, { token: '1|abc' })
    await formShown(wrapper)

    // Hermosillo keeps the Pacific's hour.
    expect(timezone(wrapper).element.value).toBe('America/Mazatlan')

    await fillIn(wrapper)

    await on(router, '/')
    await vi.waitFor(() => expect(calls(fetchMock, 'POST', '/leagues')).toHaveLength(1))
    expect(JSON.parse(String(calls(fetchMock, 'POST', '/leagues')[0]![1]?.body))).toEqual({
      ...surFields,
      timezone: 'America/Mazatlan',
    })
  })

  it('creates the league in the one that was picked', async () => {
    const fetchMock = apiOfLeagues()
    const { wrapper, router } = await mountApp(NEW, { token: '1|abc' })
    await type(wrapper, sur)
    await timezone(wrapper).setValue('America/Cancun')
    await wrapper.get('form').trigger('submit')

    await on(router, '/')
    await vi.waitFor(() => expect(calls(fetchMock, 'POST', '/leagues')).toHaveLength(1))
    expect(JSON.parse(String(calls(fetchMock, 'POST', '/leagues')[0]![1]?.body)).timezone).toBe(
      'America/Cancun',
    )
  })

  it('shows the one a league has, whatever the device is in', async () => {
    deviceIn('America/Cancun')
    apiOfLeagues({}, [inTijuana])
    const { wrapper } = await mountApp(EDIT, { token: '1|abc' })
    await formShown(wrapper)

    expect(timezone(wrapper).element.value).toBe('America/Tijuana')
  })

  it('shows the centre’s for a league saved before leagues had one', async () => {
    deviceIn('America/Tijuana')
    apiOfLeagues()
    const { wrapper } = await mountApp(EDIT, { token: '1|abc' })
    await formShown(wrapper)

    expect(timezone(wrapper).element.value).toBe('America/Mexico_City')
  })

  it('saves a change of time zone alone, and shows it on the league', async () => {
    const fetchMock = apiOfLeagues({}, [inTijuana])
    const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })
    await formShown(wrapper)
    await timezone(wrapper).setValue('America/Matamoros')
    await wrapper.get('form').trigger('submit')

    await on(router, '/leagues/3')
    await vi.waitFor(() => expect(calls(fetchMock, 'PUT', '/leagues/3')).toHaveLength(1))
    expect(JSON.parse(String(calls(fetchMock, 'PUT', '/leagues/3')[0]![1]?.body))).toMatchObject({
      league_name: 'Liga Norte',
      timezone: 'America/Matamoros',
    })
    await vi.waitFor(() => expect(wrapper.text()).toContain('Zona horaria: Frontera noreste'))
    await vi.waitFor(() => expect(wrapper.text()).not.toContain('Por enviar'))
  })

  it('sends nothing when the league keeps the one it had', async () => {
    const fetchMock = apiOfLeagues({}, [inTijuana])
    const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })

    await fillIn(wrapper, {})

    await on(router, '/leagues/3')
    expect(pendingCount.value).toBe(0)
    expect(calls(fetchMock, 'PUT', '/leagues/3')).toHaveLength(0)
  })

  it('changes it without signal, and starts from that change next time', async () => {
    apiOfLeagues()
    const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })
    await formShown(wrapper)
    failingFetch()
    await timezone(wrapper).setValue('America/Cancun')
    await wrapper.get('form').trigger('submit')

    await on(router, '/leagues/3')
    await vi.waitFor(() => expect(wrapper.text()).toContain('Zona horaria: Sureste'))
    expect(wrapper.text()).toContain('Por enviar')

    await link(wrapper, 'Editar liga')?.trigger('click')
    await formShown(wrapper)
    expect(timezone(wrapper).element.value).toBe('America/Cancun')

    apiOfLeagues()
    await flush()
    await settle()
  })
})

describe('LeagueFormView, editing', () => {
  it('is opened from the league by its responsible user, filled in', async () => {
    apiOfLeagues()
    const { wrapper, router } = await mountApp('/leagues/3', { token: '1|abc' })
    await vi.waitFor(() => expect(link(wrapper, 'Editar liga')).toBeDefined())

    await link(wrapper, 'Editar liga')?.trigger('click')

    await on(router, EDIT)
    await formShown(wrapper)
    expect(wrapper.get('h1').text()).toBe('Editar liga')
    expect(wrapper.text()).not.toContain('Serás su responsable')
    expect(fields(wrapper).name.element.value).toBe('Liga Norte')
    expect(fields(wrapper).address.element.value).toBe('Av. Siempre Viva 742, Monterrey')
    expect(fields(wrapper).coordinates.element.value).toBe('25.6866, -100.3161')
    expect(link(wrapper, '‹ Liga Norte')?.attributes('href')).toBe('/leagues/3')
  })

  it('saves the changes and shows them on the league', async () => {
    const fetchMock = apiOfLeagues()
    const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })

    await fillIn(wrapper, { name: ' Liga Norte Varonil ' })

    await on(router, '/leagues/3')
    await vi.waitFor(() => expect(calls(fetchMock, 'PUT', '/leagues/3')).toHaveLength(1))
    expect(JSON.parse(String(calls(fetchMock, 'PUT', '/leagues/3')[0]![1]?.body))).toEqual({
      league_name: 'Liga Norte Varonil',
      address: 'Av. Siempre Viva 742, Monterrey',
      latitude: '25.6866',
      longitude: '-100.3161',
      // Saved before leagues had one: the centre's, as the API has it.
      timezone: 'America/Mexico_City',
    })
    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('Liga Norte Varonil'))
    await vi.waitFor(() => expect(wrapper.text()).not.toContain('Por enviar'))
  })

  it('changes a league without signal, and starts from that change next time', async () => {
    apiOfLeagues()
    const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })
    await formShown(wrapper)
    failingFetch()

    await fillIn(wrapper)

    await on(router, '/leagues/3')
    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('Liga Sur'))
    expect(wrapper.text()).toContain('Por enviar')
    expect(wrapper.text()).toContain('Calle 5, Saltillo')

    await link(wrapper, 'Editar liga')?.trigger('click')
    await formShown(wrapper)
    expect(fields(wrapper).name.element.value).toBe('Liga Sur')
    expect(fields(wrapper).coordinates.element.value).toBe('25.4232, -101.0053')
    expect(wrapper.text()).toContain(
      'Sin señal: los cambios se guardarán en cuanto vuelva la conexión.',
    )

    // Its tournaments' form goes by the new name too.
    await router.push('/leagues/3/tournaments/new')
    await vi.waitFor(() => expect(wrapper.text()).toContain('Aparecerá en Liga Sur'))

    apiOfLeagues()
    await flush()

    expect(pendingCount.value).toBe(0)
    await expect(readCache('leagues')).resolves.toMatchObject({
      data: [{ ...ligaDeAna, ...surFields }],
    })
  })

  it('sends nothing when nothing changed', async () => {
    const fetchMock = apiOfLeagues()
    const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })

    await fillIn(wrapper, {})

    await on(router, '/leagues/3')
    expect(pendingCount.value).toBe(0)
    expect(calls(fetchMock, 'PUT', '/leagues/3')).toHaveLength(0)
  })

  it('never replaces what the user typed with what arrives later', async () => {
    const list = deferred<Response>()
    await writeCache('leagues', [ligaDeAna])
    apiOfLeagues({ '/leagues': () => list.promise })
    const { wrapper } = await mountApp(EDIT, { token: '1|abc' })

    // The form opens from the saved copy while the list is still on its way.
    await type(wrapper, { name: 'Liga Norte (corregida)' })
    list.resolve(ok([{ ...ligaDeAna, league_name: 'Liga renombrada' }]))
    await settle()

    expect(fields(wrapper).name.element.value).toBe('Liga Norte (corregida)')
  })

  it('has no form for anyone but the responsible user', async () => {
    apiOfLeagues({}, [ligaNorte])
    const { wrapper } = await mountApp(EDIT, { token: '1|abc' })

    await vi.waitFor(() =>
      expect(wrapper.text()).toContain('Solo el responsable de la liga puede modificarla.'),
    )
    expect(wrapper.find('form').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Eliminar liga')
  })

  it('says the league was not found', async () => {
    apiOfLeagues({}, [])
    const { wrapper } = await mountApp(EDIT, { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.text()).toContain('No encontramos esta liga.'))
    expect(wrapper.find('form').exists()).toBe(false)
    expect(link(wrapper, '‹ Liga')).toBeDefined()
  })

  it('waits for what it needs, and says why when it cannot get it', async () => {
    const leagues = deferred<Response>()
    apiOfLeagues({ '/leagues': () => leagues.promise })
    const { wrapper } = await mountApp(EDIT, { token: '1|abc' })
    expect(wrapper.text()).toContain('Cargando…')

    leagues.resolve(jsonResponse(500, { message: 'Server Error' }))

    await vi.waitFor(() =>
      expect(wrapper.get('[role="alert"]').text()).toContain('Montana tiene un problema temporal.'),
    )
    expect(wrapper.find('form').exists()).toBe(false)
  })
})

describe('LeagueFormView, deleting', () => {
  it('asks before deleting, and can be called off', async () => {
    const fetchMock = apiOfLeagues()
    const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })
    await formShown(wrapper)

    await button(wrapper, 'Eliminar liga').trigger('click')
    expect(wrapper.text()).toContain(
      '¿Eliminar Liga Norte? Dejará de aparecer, junto con sus torneos.',
    )
    await button(wrapper, 'Cancelar').trigger('click')

    expect(wrapper.text()).not.toContain('¿Eliminar Liga Norte?')
    expect(router.currentRoute.value.name).toBe('league-edit')
    expect(pendingCount.value).toBe(0)
    expect(calls(fetchMock, 'DELETE', '/leagues/3')).toHaveLength(0)
  })

  it('deletes the league without signal: it is gone at once, and once', async () => {
    apiOfLeagues({ '/leagues/3/tournaments': () => ok([torneoApertura]) })
    const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })
    await formShown(wrapper)
    failingFetch()

    await button(wrapper, 'Eliminar liga').trigger('click')
    const confirm = button(wrapper, 'Sí, eliminar')
    await Promise.all([confirm.trigger('click'), confirm.trigger('click')])

    await on(router, '/')
    await vi.waitFor(() =>
      expect(leaguesCard(wrapper).text()).toContain('Todavía no hay ligas registradas.'),
    )
    expect(pendingCount.value).toBe(1)
    // Still saved until the API deletes it too.
    await expect(readCache('leagues')).resolves.toMatchObject({ data: [ligaDeAna] })

    // Nor does its page open meanwhile.
    await router.push('/leagues/3')
    await vi.waitFor(() => expect(wrapper.text()).toContain('No encontramos esta liga.'))

    const fetchMock = apiOfLeagues()
    await flush()

    expect(calls(fetchMock, 'DELETE', '/leagues/3')).toHaveLength(1)
    expect(calls(fetchMock, 'DELETE', '/leagues/3')[0]![1]?.body).toBeNull()
    await expect(readCache('leagues')).resolves.toMatchObject({ data: [] })
  })

  it('puts the league back and explains why when the API refuses', async () => {
    const message = 'Solo el responsable de la liga puede eliminarla.'
    apiOfLeagues({ '/leagues/3': () => jsonResponse(403, { success: false, message }) })
    const { wrapper, router } = await mountApp(EDIT, { token: '1|abc' })
    await formShown(wrapper)

    await button(wrapper, 'Eliminar liga').trigger('click')
    await button(wrapper, 'Sí, eliminar').trigger('click')

    await on(router, '/')
    await vi.waitFor(() =>
      expect(wrapper.text()).toContain(
        `No se pudo guardar «Eliminar la liga Liga Norte»: ${message}`,
      ),
    )
    await vi.waitFor(() => expect(names(wrapper)).toEqual(['Liga Norte']))
  })
})
