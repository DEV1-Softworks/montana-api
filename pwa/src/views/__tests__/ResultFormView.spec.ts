import type { VueWrapper } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { ana, fakeApi, ligaNorte, ok, rexHalcones, torneoApertura } from '@/__tests__/api'
import { deferred, mountApp } from '@/__tests__/app'
import { failingFetch, jsonResponse, settle } from '@/__tests__/helpers'
import type { Fixture } from '@/api/fixtures'
import { CURRENT_USER_KEY } from '@/api/profile'
import { writeCache } from '@/lib/cache'
import { flush, pendingCount } from '@/lib/outbox'

const LIST = '/leagues/3/tournaments/11/fixtures'
const RESULT = `${LIST}/21/result`
const API_RESULT = '/tournaments/11/fixtures/21/result'
const ligaDeAna = { ...ligaNorte, responsible_user_id: ana.id }
const played: Fixture = { ...rexHalcones, home_score: 2, away_score: 1 }
const missed: Fixture = { ...rexHalcones, home_score: 3, away_score: 0, no_show_team_id: 8 }

type Answers = Parameters<typeof fakeApi>[0]

/**
 * Team Rex vs. Halcones as Ana, responsible for the league, sees it. The
 * API keeps its result, as the schedule is loaded again after saving it.
 */
function apertura(initial: Fixture = rexHalcones, answers: Answers = {}) {
  let fixture = initial

  return fakeApi({
    '/leagues': () => ok([ligaDeAna]),
    '/leagues/3/tournaments': () => ok([torneoApertura]),
    '/tournaments/11/fixtures': () => ok([fixture]),
    [API_RESULT]: (init) => {
      const result = init.method === 'PUT' ? JSON.parse(String(init.body)) : {}
      const missing = result.no_show_team_id ?? null

      fixture = {
        ...fixture,
        home_score: missing === null ? (result.home_score ?? null) : missing === 7 ? 0 : 3,
        away_score: missing === null ? (result.away_score ?? null) : missing === 7 ? 3 : 0,
        no_show_team_id: missing,
      }

      return jsonResponse(200, { success: true })
    },
    ...answers,
  })
}

function sent(fetchMock: ReturnType<typeof fakeApi>) {
  return fetchMock.mock.calls
    .filter(([url]) => String(url).endsWith(API_RESULT))
    .map(([, init]) => [init?.method, init?.body ? JSON.parse(String(init.body)) : undefined])
}

async function openForm() {
  const app = await mountApp(RESULT, { token: '1|abc' })
  await vi.waitFor(() => expect(app.wrapper.find('form').exists()).toBe(true))

  return app
}

const goals = (wrapper: VueWrapper) => wrapper.findAll('input').map((input) => input.element.value)

async function score(wrapper: VueWrapper, home: string, away: string) {
  const [first, second] = wrapper.findAll('input')
  await first!.setValue(home)
  await second!.setValue(away)
}

const submit = (wrapper: VueWrapper) => wrapper.get('form').trigger('submit')

async function press(wrapper: VueWrapper, text: string) {
  await wrapper
    .findAll('button')
    .find((button) => button.text() === text)!
    .trigger('click')
}

describe('ResultFormView', () => {
  it('records a score from the schedule, which shows it', async () => {
    const fetchMock = apertura()
    const { wrapper, router } = await mountApp(LIST, { token: '1|abc' })
    const link = () => wrapper.find('[aria-label="Resultado de Team Rex vs. Halcones"]')
    await vi.waitFor(() => expect(link().exists()).toBe(true))

    await link().trigger('click')
    await vi.waitFor(() => expect(goals(wrapper)).toEqual(['', '']))
    expect(router.currentRoute.value.fullPath).toBe(RESULT)
    expect(wrapper.text()).toContain('Goles de Team Rex')
    expect(wrapper.text()).toContain('Goles de Halcones')
    expect(wrapper.text()).not.toContain('Quitar resultado')
    await score(wrapper, ' 2 ', '0')
    await submit(wrapper)

    await vi.waitFor(() => expect(wrapper.text()).toContain('Team Rex 2 – 0 Halcones'))
    expect(router.currentRoute.value.fullPath).toBe(LIST)
    await vi.waitFor(() =>
      expect(sent(fetchMock)).toEqual([['PUT', { home_score: 2, away_score: 0 }]]),
    )
    // Still there after the schedule has been loaded again.
    await settle()
    expect(wrapper.text()).toContain('Team Rex 2 – 0 Halcones')
  })

  it.each([
    ['7', 'Halcones gana 3 a 0.', 'Team Rex 0 – 3 Halcones', 'Team Rex no se presentó.'],
    ['8', 'Team Rex gana 3 a 0.', 'Team Rex 3 – 0 Halcones', 'Halcones no se presentó.'],
  ])('records that team %s did not show up', async (team, outcome, title, note) => {
    const fetchMock = apertura()
    const { wrapper } = await openForm()

    await wrapper.get('select').setValue(team)
    expect(wrapper.text()).toContain(outcome)
    expect(wrapper.findAll('input')).toHaveLength(0)
    await submit(wrapper)

    await vi.waitFor(() => expect(wrapper.text()).toContain(title))
    expect(wrapper.text()).toContain(note)
    await vi.waitFor(() =>
      expect(sent(fetchMock)).toEqual([['PUT', { no_show_team_id: Number(team) }]]),
    )
  })

  it('opens filled in with the result to correct', async () => {
    const fetchMock = apertura(played)
    const { wrapper } = await openForm()

    expect(goals(wrapper)).toEqual(['2', '1'])
    await score(wrapper, '2', '2')
    await submit(wrapper)

    await vi.waitFor(() =>
      expect(sent(fetchMock)).toEqual([['PUT', { home_score: 2, away_score: 2 }]]),
    )
  })

  it('corrects a match that was played after all, without goals nobody scored', async () => {
    const fetchMock = apertura(missed)
    const { wrapper } = await openForm()

    expect(wrapper.get('select').element.value).toBe('8')
    await wrapper.get('select').setValue('0')
    expect(goals(wrapper)).toEqual(['', ''])
    // The score it counted as can still be the one played.
    await score(wrapper, '3', '0')
    await submit(wrapper)

    await vi.waitFor(() =>
      expect(sent(fetchMock)).toEqual([['PUT', { home_score: 3, away_score: 0 }]]),
    )
  })

  it.each([played, missed])('sends nothing when nothing changed', async (fixture) => {
    const fetchMock = apertura(fixture)
    const { wrapper, router } = await openForm()

    await submit(wrapper)

    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe(LIST))
    expect(sent(fetchMock)).toEqual([])
    expect(pendingCount.value).toBe(0)
  })

  it.each([
    ['', '1', 1],
    ['-1', '1.5', 2],
    ['dos', '100', 2],
  ])('does not take %j and %j as goals', async (home, away, errors) => {
    const fetchMock = apertura()
    const { wrapper } = await openForm()

    await score(wrapper, home, away)
    await submit(wrapper)

    expect(wrapper.findAll('.field__error').map((error) => error.text())).toEqual(
      Array(errors).fill('Escribe los goles, de 0 a 99.'),
    )
    expect(sent(fetchMock)).toEqual([])
  })

  it('works without signal, and sends the result once it returns', async () => {
    apertura()
    const { wrapper } = await openForm()
    failingFetch()

    await score(wrapper, '2', '1')
    await submit(wrapper)

    await vi.waitFor(() => expect(wrapper.text()).toContain('Team Rex 2 – 1 Halcones'))
    expect(wrapper.text()).toContain('Por enviar')

    const fetchMock = apertura(played)
    await flush()

    expect(sent(fetchMock)).toHaveLength(1)
    await vi.waitFor(() => expect(wrapper.text()).not.toContain('Por enviar'))
    expect(wrapper.text()).toContain('Team Rex 2 – 1 Halcones')
  })

  it('takes the result back out and explains why when the API refuses', async () => {
    apertura(rexHalcones, {
      [API_RESULT]: () => jsonResponse(404, { success: false, message: 'Partido no encontrado.' }),
    })
    const { wrapper } = await openForm()

    await score(wrapper, '2', '1')
    await submit(wrapper)

    await vi.waitFor(() =>
      expect(wrapper.text()).toContain(
        'No se pudo guardar «Guardar el resultado de Team Rex vs. Halcones»: Partido no encontrado.',
      ),
    )
    expect(wrapper.text()).not.toContain('2 – 1')
  })

  it('never replaces what the user typed with what arrives later', async () => {
    const late = deferred<Response>()
    await writeCache('tournament-fixtures:11', [rexHalcones])
    apertura(rexHalcones, { '/tournaments/11/fixtures': () => late.promise })
    const { wrapper } = await openForm()

    await score(wrapper, '4', '')
    late.resolve(ok([played]))
    await vi.waitFor(() => expect(wrapper.text()).toContain('Quitar resultado'))

    expect(goals(wrapper)).toEqual(['4', ''])
  })

  it('asks before taking a result back, and can be cancelled', async () => {
    const fetchMock = apertura(played)
    const { wrapper } = await openForm()

    await press(wrapper, 'Quitar resultado')
    expect(wrapper.text()).toContain('¿Quitar el resultado de Team Rex vs. Halcones?')
    await press(wrapper, 'Cancelar')
    expect(wrapper.text()).not.toContain('¿Quitar')
    expect(sent(fetchMock)).toEqual([])

    await press(wrapper, 'Quitar resultado')
    await press(wrapper, 'Sí, quitar')

    await vi.waitFor(() => expect(wrapper.text()).toContain('Jornada 1'))
    await vi.waitFor(() => expect(sent(fetchMock)).toEqual([['DELETE', undefined]]))
  })

  it.each<[string, Answers, string]>([
    [
      'anyone but the responsible user',
      { '/leagues': () => ok([ligaNorte]) },
      'Solo el responsable de la liga puede registrar los resultados de sus torneos.',
    ],
    [
      'a match that is gone',
      { '/tournaments/11/fixtures': () => ok([]) },
      'No encontramos este partido.',
    ],
    [
      'fixtures that cannot be loaded',
      { '/tournaments/11/fixtures': () => jsonResponse(500, {}) },
      'Montana tiene un problema temporal.',
    ],
  ])('has no form for %s', async (_case, answers, message) => {
    apertura(rexHalcones, answers)
    const { wrapper } = await mountApp(RESULT, { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.text()).toContain(message))
    expect(wrapper.find('form').exists()).toBe(false)
  })
})

describe('ResultFormView, playoffs', () => {
  const semifinal: Fixture = { ...rexHalcones, round: 4, stage: 4, bracket_position: 1 }
  const final: Fixture = { ...semifinal, id: 22, round: 5, stage: 5 }

  it('asks for the penalties of a draw', async () => {
    const fetchMock = apertura(semifinal)
    const { wrapper } = await openForm()
    expect(wrapper.text()).toContain('Semifinales')
    expect(goals(wrapper)).toHaveLength(2)

    await score(wrapper, '1', '1')
    expect(wrapper.text()).toContain('Penales de Team Rex')
    expect(wrapper.text()).toContain('Penales de Halcones')
    await submit(wrapper)
    expect(wrapper.text()).toContain('Escribe los penales anotados, de 0 a 99.')

    const penalties = () => wrapper.findAll('input').slice(2)
    await penalties()[0]!.setValue('4')
    await penalties()[1]!.setValue('4')
    await submit(wrapper)
    expect(wrapper.text()).toContain('Los penales no pueden terminar en empate.')
    expect(sent(fetchMock)).toEqual([])

    await penalties()[1]!.setValue(' 3 ')
    await submit(wrapper)

    await vi.waitFor(() =>
      expect(sent(fetchMock)).toEqual([
        ['PUT', { home_score: 1, away_score: 1, home_penalties: 4, away_penalties: 3 }],
      ]),
    )
  })

  it('opens with the penalties, and lets go of them with the draw', async () => {
    const fetchMock = apertura({
      ...semifinal,
      home_score: 1,
      away_score: 1,
      home_penalties: 4,
      away_penalties: 3,
    })
    const { wrapper } = await openForm()
    expect(goals(wrapper)).toEqual(['1', '1', '4', '3'])

    await score(wrapper, '2', '1')
    expect(goals(wrapper)).toEqual(['2', '1'])
    await submit(wrapper)

    await vi.waitFor(() =>
      expect(sent(fetchMock)).toEqual([['PUT', { home_score: 2, away_score: 1 }]]),
    )
  })

  it('never asks for them in a regular match', async () => {
    apertura()
    const { wrapper } = await openForm()

    await score(wrapper, '1', '1')

    expect(goals(wrapper)).toHaveLength(2)
  })

  describe('in a tie of two matches', () => {
    // Halcones vs. Team Rex and then, in the match the form is for, Team Rex vs. Halcones.
    const ida: Fixture = {
      ...semifinal,
      id: 20,
      leg: 1,
      home_team: semifinal.away_team,
      away_team: semifinal.home_team,
    }
    const vuelta: Fixture = { ...semifinal, leg: 2 }
    const tie = (first: Partial<Fixture>, second: Partial<Fixture> = {}): Answers => ({
      '/tournaments/11/fixtures': () =>
        ok([
          { ...ida, ...first },
          { ...vuelta, ...second },
        ]),
    })

    it('lets the first one end in a draw', async () => {
      const fetchMock = apertura({ ...semifinal, leg: 1 })
      const { wrapper } = await openForm()
      expect(wrapper.text()).toContain('Semifinales, ida')
      expect(wrapper.text()).not.toContain('En la ida')

      await score(wrapper, '1', '1')
      expect(goals(wrapper)).toHaveLength(2)
      await submit(wrapper)

      await vi.waitFor(() =>
        expect(sent(fetchMock)).toEqual([['PUT', { home_score: 1, away_score: 1 }]]),
      )
    })

    it('asks for the penalties of the second when they are level over both', async () => {
      const fetchMock = apertura(vuelta, tie({ home_score: 1, away_score: 0 }))
      const { wrapper } = await openForm()
      expect(wrapper.text()).toContain('Semifinales, vuelta')
      expect(wrapper.text()).toContain('En la ida: Halcones 1 – 0 Team Rex')

      // A draw now leaves Halcones ahead: there is nothing to settle.
      await score(wrapper, '1', '1')
      expect(goals(wrapper)).toHaveLength(2)

      // 1–0 and 2–1: two each.
      await score(wrapper, '2', '1')
      expect(wrapper.text()).toContain(
        'El marcador global no puede quedar empatado. ¿Cómo quedaron los penales?',
      )
      const penalties = () => wrapper.findAll('input').slice(2)
      await penalties()[0]!.setValue('5')
      await penalties()[1]!.setValue('4')
      await submit(wrapper)

      await vi.waitFor(() =>
        expect(sent(fetchMock)).toEqual([
          ['PUT', { home_score: 2, away_score: 1, home_penalties: 5, away_penalties: 4 }],
        ]),
      )
    })

    it('goes by the first result as it stands on this device', async () => {
      await writeCache('leagues', [ligaDeAna])
      await writeCache('league-tournaments:3', [torneoApertura])
      await writeCache('tournament-fixtures:11', [ida, vuelta])
      await writeCache(CURRENT_USER_KEY, ana)
      failingFetch()
      const first = await mountApp(`${LIST}/20/result`, { token: '1|abc' })
      await vi.waitFor(() => expect(first.wrapper.find('form').exists()).toBe(true))
      await score(first.wrapper, '0', '0')
      await submit(first.wrapper)
      await vi.waitFor(() => expect(pendingCount.value).toBe(1))
      first.wrapper.unmount()

      const { wrapper } = await openForm()
      expect(wrapper.text()).toContain('En la ida: Halcones 0 – 0 Team Rex')
      await score(wrapper, '1', '1')

      expect(wrapper.text()).toContain('Penales de Team Rex')
    })

    it.each<[string, Answers, string]>([
      ['the first has no result yet', tie({}), 'Registra primero el resultado del partido de ida.'],
      [
        'it is the first and the second has a result',
        {
          '/tournaments/11/fixtures': () =>
            ok([
              { ...ida, id: 21, home_score: 1, away_score: 0 },
              { ...vuelta, id: 22, home_score: 2, away_score: 0 },
            ]),
        },
        'El partido de vuelta ya tiene resultado. Quítalo para poder cambiar el de ida.',
      ],
    ])('says why it cannot change when %s', async (_case, answers, reason) => {
      apertura(vuelta, answers)
      const { wrapper } = await mountApp(RESULT, { token: '1|abc' })

      await vi.waitFor(() => expect(wrapper.text()).toContain(reason))
      expect(wrapper.find('form').exists()).toBe(false)
    })

    it('takes no level score over both in American football', async () => {
      const fetchMock = apertura(vuelta, {
        '/leagues/3/tournaments': () => ok([{ ...torneoApertura, sport: 2 }]),
        ...tie({ home_score: 14, away_score: 7 }),
      })
      const { wrapper } = await openForm()

      await score(wrapper, '21', '14')
      expect(goals(wrapper)).toHaveLength(2)
      await submit(wrapper)

      expect(wrapper.text()).toContain(
        'El marcador global no puede quedar empatado: escribe el marcador con el tiempo extra.',
      )
      expect(sent(fetchMock)).toEqual([])
    })
  })

  it.each<[string, Fixture[], string]>([
    ['the tournament has playoffs', [played, final], 'El torneo ya tiene liguilla.'],
    [
      'the match for third place has a result',
      [
        { ...semifinal, home_score: 1, away_score: 0 },
        final,
        { ...final, id: 23, stage: 6, home_score: 2, away_score: 1 },
      ],
      'El partido por el tercer lugar ya tiene resultado.',
    ],
    [
      'the next match has a result',
      [
        { ...semifinal, home_score: 1, away_score: 0 },
        { ...final, home_score: 1, away_score: 0 },
      ],
      'El siguiente partido de la liguilla ya tiene resultado.',
    ],
    [
      'the match is postponed',
      [{ ...rexHalcones, postponed_at: '2027-01-10T15:00:00.000000Z' }],
      'El partido está pospuesto. Reprográmalo antes de registrar su resultado.',
    ],
  ])('says why it cannot change when %s', async (_case, fixtures, reason) => {
    apertura(rexHalcones, { '/tournaments/11/fixtures': () => ok(fixtures) })
    const { wrapper } = await mountApp(RESULT, { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.text()).toContain(reason))
    expect(wrapper.find('form').exists()).toBe(false)
  })
})

describe('ResultFormView, American football', () => {
  const football = { '/leagues/3/tournaments': () => ok([{ ...torneoApertura, sport: 2 }]) }
  const semifinal: Fixture = { ...rexHalcones, round: 4, stage: 4, bracket_position: 1 }

  it('asks for points', async () => {
    const fetchMock = apertura(rexHalcones, football)
    const { wrapper } = await openForm()

    expect(wrapper.text()).toContain('Puntos de Team Rex')
    expect(wrapper.text()).toContain('Puntos de Halcones')
    expect(wrapper.text()).not.toContain('Goles')
    await submit(wrapper)
    expect(wrapper.text()).toContain('Escribe los puntos, de 0 a 99.')

    await score(wrapper, '21', '14')
    await submit(wrapper)

    await vi.waitFor(() =>
      expect(sent(fetchMock)).toEqual([['PUT', { home_score: 21, away_score: 14 }]]),
    )
  })

  it('gives the win by one point when a team does not show up', async () => {
    await writeCache('leagues', [ligaDeAna])
    await writeCache('league-tournaments:3', [{ ...torneoApertura, sport: 2 }])
    await writeCache('tournament-fixtures:11', [rexHalcones])
    await writeCache(CURRENT_USER_KEY, ana)
    failingFetch()
    const { wrapper } = await openForm()

    await wrapper.get('select').setValue('8')
    expect(wrapper.text()).toContain('Team Rex gana 1 a 0.')
    await submit(wrapper)

    // Shown at once, as the API will record it.
    await vi.waitFor(() => expect(wrapper.text()).toContain('Team Rex 1 – 0 Halcones'))
    expect(wrapper.text()).toContain('Halcones no se presentó.')
  })

  it('takes no draw in the postseason, and has no penalties', async () => {
    const fetchMock = apertura(semifinal, football)
    const { wrapper } = await openForm()

    await score(wrapper, '14', '14')
    expect(goals(wrapper)).toHaveLength(2)
    expect(wrapper.text()).not.toContain('Penales')
    await submit(wrapper)

    expect(wrapper.text()).toContain(
      'En la postemporada no puede haber empate: escribe el marcador con el tiempo extra.',
    )
    expect(sent(fetchMock)).toEqual([])

    await score(wrapper, '14', '17')
    await submit(wrapper)

    await vi.waitFor(() =>
      expect(sent(fetchMock)).toEqual([['PUT', { home_score: 14, away_score: 17 }]]),
    )
  })

  it('still takes a draw in the regular rounds', async () => {
    const fetchMock = apertura(rexHalcones, football)
    const { wrapper } = await openForm()

    await score(wrapper, '7', '7')
    await submit(wrapper)

    await vi.waitFor(() =>
      expect(sent(fetchMock)).toEqual([['PUT', { home_score: 7, away_score: 7 }]]),
    )
  })

  it('says why a result cannot change, in its words', async () => {
    const final: Fixture = { ...semifinal, id: 22, round: 5, stage: 5 }
    apertura(rexHalcones, {
      ...football,
      '/tournaments/11/fixtures': () => ok([played, final]),
    })
    const { wrapper } = await mountApp(RESULT, { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.text()).toContain('El torneo ya tiene postemporada.'))
  })
})

describe('ResultFormView, the tournament', () => {
  it('has to be known: its sport decides what a result is', async () => {
    apertura(rexHalcones, { '/leagues/3/tournaments': () => ok([]) })
    const { wrapper } = await mountApp(RESULT, { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.text()).toContain('No encontramos este partido.'))
    expect(wrapper.find('form').exists()).toBe(false)
  })
})
