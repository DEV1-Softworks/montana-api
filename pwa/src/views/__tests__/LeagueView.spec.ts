import { describe, expect, it, vi } from 'vitest'
import { ana, fakeApi, ligaNorte, ok, torneoApertura } from '@/__tests__/api'
import { mountApp } from '@/__tests__/app'
import { failingFetch, jsonResponse, settle } from '@/__tests__/helpers'
import { writeCache } from '@/lib/cache'

const ligaSur = { ...ligaNorte, id: 4, league_name: 'Liga Sur', address: 'Calle 5, Saltillo' }

function link(wrapper: Awaited<ReturnType<typeof mountApp>>['wrapper'], text: string) {
  return wrapper.findAll('a').find((candidate) => candidate.text() === text)
}

describe('LeagueView', () => {
  it('shows the league, where it plays and its tournaments', async () => {
    const fetchMock = fakeApi({
      '/leagues': () => ok([ligaSur, ligaNorte]),
      '/leagues/3/tournaments': () => ok([torneoApertura]),
    })
    const { wrapper } = await mountApp('/leagues/3', { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.text()).toContain('Apertura 2027'))
    expect(wrapper.get('h1').text()).toBe('Liga Norte')
    expect(wrapper.text()).toContain('Av. Siempre Viva 742, Monterrey')
    // One saved before leagues had a time zone is in the centre's.
    expect(wrapper.text()).toContain('Zona horaria: Centro')
    expect(wrapper.text()).toContain('Torneo de 8 jornadas.')
    expect(wrapper.text()).toContain('Fútbol soccer')
    expect(wrapper.text()).toContain('Rama varonil')
    // Nothing is said of the groups of a tournament of one.
    expect(wrapper.text()).not.toContain('grupo')
    expect(wrapper.text()).toContain('Inicio: 16 de enero de 2027')
    expect(wrapper.text()).toContain('Todos contra todos, una vuelta')

    const map = link(wrapper, 'Ver en el mapa')
    expect(map?.attributes()).toMatchObject({
      href: 'https://www.google.com/maps/search/?api=1&query=25.6866%2C-100.3161',
      target: '_blank',
      rel: 'noopener noreferrer',
    })
    expect(link(wrapper, 'Ver reglamento')?.attributes()).toMatchObject({
      href: 'https://example.com/reglamento.pdf',
      target: '_blank',
      rel: 'noopener noreferrer',
    })
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual(
      expect.arrayContaining([expect.stringMatching(/\/leagues\/3\/tournaments$/)]),
    )
  })

  it('says which time zone its matches are in, and nothing for one it doesn’t know', async () => {
    fakeApi({
      '/leagues': () =>
        ok([
          { ...ligaNorte, timezone: 'America/Tijuana' },
          { ...ligaSur, timezone: 'America/Bogota' },
        ]),
      '/leagues/3/tournaments': () => ok([]),
      [`/leagues/${ligaSur.id}/tournaments`]: () => ok([]),
    })
    const { wrapper, router } = await mountApp('/leagues/3', { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.text()).toContain('Zona horaria: Noroeste'))

    await router.push(`/leagues/${ligaSur.id}`)
    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe(ligaSur.league_name))
    expect(wrapper.text()).not.toContain('Zona horaria')
  })

  it('never links to rules that are not a web address', async () => {
    fakeApi({
      '/leagues': () => ok([ligaNorte]),
      '/leagues/3/tournaments': () =>
        ok([
          { ...torneoApertura, rules_url: 'javascript:alert(1)' },
          { ...torneoApertura, id: 12, tournament_name: 'Clausura 2027', rules_url: '' },
        ]),
    })
    const { wrapper } = await mountApp('/leagues/3', { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.text()).toContain('Clausura 2027'))
    expect(link(wrapper, 'Ver reglamento')).toBeUndefined()
    expect(wrapper.html()).not.toContain('javascript:')
  })

  it('leaves out the map when the coordinates are not valid', async () => {
    fakeApi({ '/leagues': () => ok([{ ...ligaNorte, latitude: '', longitude: '' }]) })
    const { wrapper } = await mountApp('/leagues/3', { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('Liga Norte'))
    expect(link(wrapper, 'Ver en el mapa')).toBeUndefined()
  })

  it('says when a league has no tournaments yet', async () => {
    fakeApi({ '/leagues': () => ok([ligaNorte]) })
    const { wrapper } = await mountApp('/leagues/3', { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.text()).toContain('Esta liga todavía no tiene torneos.'))
  })

  it('says why when the tournaments cannot be loaded and none are saved', async () => {
    fakeApi({
      '/leagues': () => ok([ligaNorte]),
      '/leagues/3/tournaments': () => jsonResponse(500, { message: 'Server Error' }),
    })
    const { wrapper } = await mountApp('/leagues/3', { token: '1|abc' })

    await vi.waitFor(() =>
      expect(wrapper.get('[aria-labelledby="tournaments-title"] [role="alert"]').text()).toContain(
        'Montana tiene un problema temporal.',
      ),
    )
  })

  it('lets only its responsible user edit it, and create and edit its tournaments', async () => {
    fakeApi({
      '/leagues': () => ok([{ ...ligaNorte, responsible_user_id: ana.id }]),
      '/leagues/3/tournaments': () => ok([torneoApertura]),
    })
    const { wrapper } = await mountApp('/leagues/3', { token: '1|abc' })

    await vi.waitFor(() => expect(link(wrapper, 'Crear torneo')).toBeDefined())
    expect(link(wrapper, 'Crear torneo')?.attributes('href')).toBe('/leagues/3/tournaments/new')
    expect(link(wrapper, 'Editar liga')?.attributes('href')).toBe('/leagues/3/edit')
    const edit = link(wrapper, 'Editar')
    expect(edit?.attributes()).toMatchObject({
      href: '/leagues/3/tournaments/11/edit',
      'aria-label': 'Editar Apertura 2027',
    })
  })

  it('opens each tournament for anyone', async () => {
    fakeApi({
      '/leagues': () => ok([ligaNorte]),
      '/leagues/3/tournaments': () => ok([torneoApertura]),
    })
    const { wrapper } = await mountApp('/leagues/3', { token: '1|abc' })

    await vi.waitFor(() =>
      expect(link(wrapper, 'Ver equipos y partidos')?.attributes()).toMatchObject({
        href: '/leagues/3/tournaments/11',
        'aria-label': 'Ver equipos y partidos de Apertura 2027',
      }),
    )
  })

  it('offers none of it to anyone else', async () => {
    const fetchMock = fakeApi({
      '/leagues': () => ok([ligaNorte]),
      '/leagues/3/tournaments': () => ok([torneoApertura]),
    })
    const { wrapper } = await mountApp('/leagues/3', { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.text()).toContain('Apertura 2027'))
    // Who is signed in is known too, so nothing more is on its way.
    await vi.waitFor(() =>
      expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual(
        expect.arrayContaining([expect.stringMatching(/\/user$/)]),
      ),
    )
    await settle()
    expect(link(wrapper, 'Crear torneo')).toBeUndefined()
    expect(link(wrapper, 'Editar')).toBeUndefined()
    expect(link(wrapper, 'Editar liga')).toBeUndefined()
  })

  it.each([
    ['there are no leagues', []],
    ['it is not in the list', [ligaSur]],
  ])('says the league was not found when %s', async (_case, leagues) => {
    fakeApi({ '/leagues': () => ok(leagues) })
    const { wrapper } = await mountApp('/leagues/3', { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.text()).toContain('No encontramos esta liga.'))
    expect(wrapper.find('h1').exists()).toBe(false)
  })

  it('shows no tournaments of a deleted league, not even saved ones', async () => {
    await writeCache('leagues', [ligaNorte])
    await writeCache('league-tournaments:3', [torneoApertura])
    const fetchMock = fakeApi({
      '/leagues': () => ok([ligaSur]),
      '/leagues/3/tournaments': () =>
        jsonResponse(404, { success: false, message: 'Liga no encontrada.' }),
    })
    const { wrapper } = await mountApp('/leagues/3', { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.text()).toContain('No encontramos esta liga.'))
    await vi.waitFor(() => expect(wrapper.get('.freshness').text()).toContain('Actualizado:'))
    await settle()
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual(
      expect.arrayContaining([expect.stringMatching(/\/leagues\/3\/tournaments$/)]),
    )
    expect(wrapper.find('[aria-labelledby="tournaments-title"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Apertura 2027')
    // The list of leagues did update: nothing failed.
    expect(wrapper.text()).not.toContain('No se pudo actualizar')
  })

  it('keeps showing the saved league without signal', async () => {
    await writeCache('leagues', [ligaNorte])
    await writeCache('league-tournaments:3', [torneoApertura])
    failingFetch()
    const { wrapper } = await mountApp('/leagues/3', { token: '1|abc' })

    await vi.waitFor(() =>
      expect(wrapper.get('.freshness').text()).toContain('Mostrando la información guardada del'),
    )
    await vi.waitFor(() => {
      expect(wrapper.get('h1').text()).toBe('Liga Norte')
      expect(wrapper.text()).toContain('Apertura 2027')
    })
  })

  it('shows only the league in the address when moving between leagues', async () => {
    fakeApi({
      '/leagues': () => ok([ligaNorte, ligaSur]),
      '/leagues/3/tournaments': () => ok([torneoApertura]),
      '/leagues/4/tournaments': () => ok([]),
    })
    const { wrapper, router } = await mountApp('/leagues/3', { token: '1|abc' })
    await vi.waitFor(() => expect(wrapper.text()).toContain('Apertura 2027'))

    await router.push('/leagues/4')

    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('Liga Sur'))
    await vi.waitFor(() => expect(wrapper.text()).toContain('Esta liga todavía no tiene torneos.'))
    expect(wrapper.text()).not.toContain('Apertura 2027')
  })

  it('goes back home', async () => {
    fakeApi({ '/leagues': () => ok([ligaNorte]) })
    const { wrapper, router } = await mountApp('/leagues/3', { token: '1|abc' })

    await link(wrapper, '‹ Inicio')?.trigger('click')

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('home'))
  })
})
