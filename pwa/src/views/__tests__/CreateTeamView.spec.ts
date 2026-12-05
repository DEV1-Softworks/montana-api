import type { VueWrapper } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { fakeApi, ok, teamRex } from '@/__tests__/api'
import { mountApp } from '@/__tests__/app'
import { failingFetch, jsonResponse, settle } from '@/__tests__/helpers'
import { readCache } from '@/lib/cache'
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

async function fillIn(wrapper: VueWrapper, name: string, date = '2024-02-01') {
  await vi.waitFor(() => expect(wrapper.find('form').exists()).toBe(true))
  await fields(wrapper).name.setValue(name)
  await fields(wrapper).date.setValue(date)
  await wrapper.get('form').trigger('submit')
}

function captainedCard(wrapper: VueWrapper) {
  return wrapper.get('[aria-labelledby="teams-title"]')
}

describe('CreateTeamView', () => {
  it('is opened from home', async () => {
    fakeApi()
    const { wrapper, router } = await mountApp('/', { token: '1|abc' })
    const link = captainedCard(wrapper)
      .findAll('a')
      .find((candidate) => candidate.text() === 'Crear equipo')

    expect(link?.attributes('href')).toBe('/equipos/nuevo')
    await link?.trigger('click')

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('team-new'))
    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('Crear equipo'))
  })

  it('creates the team and lists it at home, opening its page', async () => {
    const fetchMock = apiCreatingHalcones()
    const { wrapper, router } = await mountApp('/equipos/nuevo', { token: '1|abc' })

    await fillIn(wrapper, '  Halcones ')

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('home'))
    await vi.waitFor(() => expect(createCalls(fetchMock)).toHaveLength(1))
    const [, init] = createCalls(fetchMock)[0]!
    expect(JSON.parse(String(init?.body))).toEqual({
      team_name: 'Halcones',
      foundation_date: '2024-02-01',
    })
    expect(init?.headers).toMatchObject({ 'Idempotency-Key': expect.any(String) })
    await vi.waitFor(() =>
      expect(
        captainedCard(wrapper)
          .findAll('a')
          .map((link) => link.attributes('href')),
      ).toEqual(['/equipos/7', '/equipos/12', '/equipos/nuevo']),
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

    await router.push('/equipos/nuevo')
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
    ).toEqual(['/equipos/7', '/equipos/12', '/equipos/nuevo'])
  })

  it('says it works without signal', async () => {
    resetConnectivity(false)
    fakeApi()
    const { wrapper } = await mountApp('/equipos/nuevo', { token: '1|abc' })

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
    const { wrapper } = await mountApp('/equipos/nuevo', { token: '1|abc' })

    await fillIn(wrapper, 'Halcones')

    await vi.waitFor(() =>
      expect(wrapper.text()).toContain(`No se pudo guardar «Crear el equipo Halcones»: ${message}`),
    )
    expect(captainedCard(wrapper).text()).not.toContain('Halcones')
  })

  it('starts on today, and offers no later date', async () => {
    fakeApi()
    const { wrapper } = await mountApp('/equipos/nuevo', { token: '1|abc' })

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
    const { wrapper, router } = await mountApp('/equipos/nuevo', { token: '1|abc' })

    await fillIn(wrapper, name, date)

    expect(wrapper.text()).toContain(message)
    expect(router.currentRoute.value.name).toBe('team-new')
    expect(pendingCount.value).toBe(0)
    expect(createCalls(fetchMock)).toHaveLength(0)
  })

  it('takes a name of up to 255 characters', async () => {
    const fetchMock = apiCreatingHalcones()
    const { wrapper, router } = await mountApp('/equipos/nuevo', { token: '1|abc' })

    await fillIn(wrapper, 'a'.repeat(255))

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('home'))
    await vi.waitFor(() => expect(createCalls(fetchMock)).toHaveLength(1))
  })

  it('creates the team once, however many times it is sent', async () => {
    const fetchMock = failingFetch()
    const { wrapper, router } = await mountApp('/equipos/nuevo', { token: '1|abc' })
    await fields(wrapper).name.setValue('Halcones')

    await wrapper.get('form').trigger('submit')
    await wrapper.get('form').trigger('submit')

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('home'))
    expect(pendingCount.value).toBe(1)
    // One attempt to create it, then home's four lists.
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(5))
    await settle()
  })

  it('goes back home', async () => {
    fakeApi()
    const { wrapper, router } = await mountApp('/equipos/nuevo', { token: '1|abc' })

    await wrapper
      .findAll('a')
      .find((link) => link.text() === '‹ Inicio')
      ?.trigger('click')

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('home'))
    expect(pendingCount.value).toBe(0)
  })
})
