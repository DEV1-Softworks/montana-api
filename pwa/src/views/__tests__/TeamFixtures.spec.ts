import type { VueWrapper } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { fakeApi, members, ok, rexHalcones, teamRex } from '@/__tests__/api'
import { mountApp } from '@/__tests__/app'
import { clockAt, failingFetch, jsonResponse } from '@/__tests__/helpers'
import { recordResult } from '@/api/fixtures'
import type { TeamFixture } from '@/api/teamFixtures'
import { writeCache } from '@/lib/cache'
import { enqueue, flush } from '@/lib/outbox'

const apertura = { id: 11, league_id: 3, tournament_name: 'Apertura 2027', sport: 1 }
const toros = { id: 9, team_name: 'Toros' }

// Days far from today, so the tests don't depend on when they run.
/** A match Team Rex (id 7) is still to play, on a day of January 2099. */
function toCome(day: number, fields: Partial<TeamFixture> = {}): TeamFixture {
  return {
    ...rexHalcones,
    id: 100 + day,
    round: day,
    match_date: `2099-01-${String(day).padStart(2, '0')}`,
    tournament: apertura,
    ...fields,
  }
}

/** A match of Team Rex on a day of January 2020, which has passed. */
function behind(day: number, fields: Partial<TeamFixture> = {}): TeamFixture {
  return {
    ...toCome(day, fields),
    id: 200 + day,
    match_date: `2020-01-${String(day).padStart(2, '0')}`,
  }
}

function rex(fixtures: TeamFixture[], answers: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    '/teams/7': () => ok(teamRex),
    '/teams/7/members': () => members([]),
    '/teams/7/fixtures': () => ok(fixtures),
    ...answers,
  })
}

const open = async () => (await mountApp('/teams/7', { token: '1|abc' })).wrapper

const card = (wrapper: VueWrapper) => wrapper.get('[aria-labelledby="fixtures-title"]')

/** The lines of each match under a heading of the card. */
function listed(wrapper: VueWrapper, heading: string): string[][] {
  const group = card(wrapper)
    .findAll('.matches')
    .find((candidate) => candidate.get('h3').text() === heading)

  return (group?.findAll('.match') ?? []).map((match) =>
    match.findAll(':scope > *').map((line) => line.text().replace(/\s+/g, ' ')),
  )
}

/** The same match, moved from the day before at 18:30 on Cancha 2. */
function movedFromTheDayBefore(fixture: TeamFixture): TeamFixture {
  const day = Number(fixture.match_date.slice(-2)) - 1

  return {
    ...fixture,
    moved_at: '2098-12-21T15:00:00.000000Z',
    moved_from: {
      match_date: `${fixture.match_date.slice(0, 8)}${String(day).padStart(2, '0')}`,
      match_time: '18:30',
      field_name: 'Cancha 2',
    },
  }
}

function button(wrapper: VueWrapper, text: string) {
  const found = card(wrapper)
    .findAll('button')
    .find((candidate) => candidate.text() === text)

  if (!found) {
    throw new Error(`No button "${text}" in: ${card(wrapper).text()}`)
  }

  return found
}

describe('TeamView, its matches', () => {
  it('shows the next match first, with when and where it is played', async () => {
    rex([
      toCome(23, { away_team: toros }),
      toCome(16, { match_time: '18:30', field_name: 'Cancha 2' }),
    ])
    const wrapper = await open()

    await vi.waitFor(() =>
      expect(listed(wrapper, 'Próximo partido')).toEqual([
        [
          'Team Rex vs. Halcones',
          'viernes, 16 de enero · 18:30 · Cancha 2',
          'Jornada 16 · Apertura 2027',
        ],
      ]),
    )
    expect(listed(wrapper, 'Después')).toEqual([
      ['Team Rex vs. Toros', 'viernes, 23 de enero', 'Jornada 23 · Apertura 2027'],
    ])
    expect(card(wrapper).text()).toContain('En cada partido, el primer equipo es el local.')
    expect(listed(wrapper, 'Anteriores')).toEqual([])
  })

  it('opens the tournament’s schedule from a match', async () => {
    rex([toCome(16, { tournament: { ...apertura, id: 12, league_id: 4 } })])
    const wrapper = await open()

    await vi.waitFor(() => expect(listed(wrapper, 'Próximo partido')).toHaveLength(1))
    expect(card(wrapper).get('.match a').attributes('href')).toBe(
      '/leagues/4/tournaments/12/fixtures',
    )
  })

  it('names the playoff round a match belongs to', async () => {
    rex([toCome(16, { stage: 4, bracket_position: 1 })])
    const wrapper = await open()

    await vi.waitFor(() =>
      expect(listed(wrapper, 'Próximo partido')[0]?.[2]).toBe('Semifinales · Apertura 2027'),
    )
  })

  it('says which match of a tie that is played twice it is', async () => {
    rex([toCome(16, { stage: 4, bracket_position: 1, leg: 1 })])
    const wrapper = await open()

    await vi.waitFor(() =>
      expect(listed(wrapper, 'Próximo partido')[0]?.[2]).toBe('Semifinales, ida · Apertura 2027'),
    )
  })

  it('shows three of the matches after the next one until asked for all', async () => {
    rex([10, 11, 12, 13, 14, 15].map((day) => toCome(day)))
    const wrapper = await open()

    await vi.waitFor(() => expect(listed(wrapper, 'Después')).toHaveLength(3))
    expect(listed(wrapper, 'Después').map((lines) => lines[2])).toEqual([
      'Jornada 11 · Apertura 2027',
      'Jornada 12 · Apertura 2027',
      'Jornada 13 · Apertura 2027',
    ])

    await button(wrapper, 'Ver los 5 que siguen').trigger('click')

    expect(listed(wrapper, 'Después')).toHaveLength(5)
    expect(card(wrapper).findAll('button')).toHaveLength(0)
  })

  it('shows how the matches behind it went, the latest first', async () => {
    rex([
      behind(4, { home_score: 2, away_score: 1 }),
      behind(11, {
        home_team: toros,
        away_team: rexHalcones.home_team,
        home_score: 3,
        away_score: 0,
      }),
      behind(18, { home_score: 1, away_score: 1 }),
      behind(25, {
        stage: 5,
        home_score: 1,
        away_score: 1,
        home_penalties: 4,
        away_penalties: 3,
      }),
    ])
    const wrapper = await open()

    await vi.waitFor(() => expect(listed(wrapper, 'Anteriores')).toHaveLength(3))
    expect(listed(wrapper, 'Anteriores').map((lines) => lines.slice(0, 2))).toEqual([
      ['Team Rex 1 (4) – (3) 1 Halcones', 'Victoria en penales'],
      ['Team Rex 1 – 1 Halcones', 'Empate'],
      ['Toros 3 – 0 Team Rex', 'Derrota'],
    ])
    expect(listed(wrapper, 'Anteriores')[0]?.slice(2)).toEqual([
      'sábado, 25 de enero',
      'Final · Apertura 2027',
    ])
    expect(listed(wrapper, 'Próximo partido')).toEqual([])
    expect(card(wrapper).text()).toContain('No tiene partidos por jugar.')

    await button(wrapper, 'Ver los 4 anteriores').trigger('click')

    expect(listed(wrapper, 'Anteriores')[3]?.slice(0, 2)).toEqual([
      'Team Rex 2 – 1 Halcones',
      'Victoria',
    ])
  })

  it('says who did not show up, and when a result is still missing', async () => {
    rex([behind(11, { home_score: 0, away_score: 3, no_show_team_id: 7 }), behind(18)])
    const wrapper = await open()

    await vi.waitFor(() => expect(listed(wrapper, 'Anteriores')).toHaveLength(2))
    expect(listed(wrapper, 'Anteriores')).toEqual([
      [
        'Team Rex vs. Halcones',
        'Falta el resultado',
        'sábado, 18 de enero',
        'Jornada 18 · Apertura 2027',
      ],
      [
        'Team Rex 0 – 3 Halcones',
        'Derrota',
        'Team Rex no se presentó.',
        'sábado, 11 de enero',
        'Jornada 11 · Apertura 2027',
      ],
    ])
  })

  it('says when the team has no matches yet', async () => {
    rex([])
    const wrapper = await open()

    await vi.waitFor(() =>
      expect(card(wrapper).text()).toContain('Este equipo todavía no tiene partidos.'),
    )
    expect(card(wrapper).findAll('.match')).toHaveLength(0)
  })

  it('shows the saved ones without signal', async () => {
    await writeCache('team:7', teamRex)
    await writeCache('team-fixtures:7', [toCome(16)])
    failingFetch()
    const wrapper = await open()

    await vi.waitFor(() => expect(listed(wrapper, 'Próximo partido')).toHaveLength(1))
  })

  it('says why they could not be loaded when none are saved', async () => {
    rex([], { '/teams/7/fixtures': () => jsonResponse(500, {}) })
    const wrapper = await open()

    await vi.waitFor(() => expect(card(wrapper).find('.alert--error').exists()).toBe(true))
    expect(card(wrapper).findAll('.match')).toHaveLength(0)
  })

  // Only a league's responsible user changes matches, and may look at a team meanwhile.
  it('says when changes to matches wait to be sent, and shows them once they are', async () => {
    const match = toCome(16, { id: rexHalcones.id })
    rex([match], {
      '/tournaments/11/fixtures/21/result': () => jsonResponse(503, {}),
    })
    const wrapper = await open()
    await vi.waitFor(() => expect(listed(wrapper, 'Próximo partido')).toHaveLength(1))
    expect(card(wrapper).text()).not.toContain('Hay cambios de partidos por enviar.')

    await enqueue(recordResult(rexHalcones, { home_score: 2, away_score: 1 }, 1))

    await vi.waitFor(() =>
      expect(card(wrapper).text()).toContain(
        'Hay cambios de partidos por enviar. Se verán aquí cuando se envíen.',
      ),
    )
    expect(listed(wrapper, 'Próximo partido')).toHaveLength(1)

    rex([{ ...match, home_score: 2, away_score: 1 }])
    await flush()

    await vi.waitFor(() =>
      expect(listed(wrapper, 'Anteriores').map((lines) => lines[0])).toEqual([
        'Team Rex 2 – 1 Halcones',
      ]),
    )
    expect(card(wrapper).text()).not.toContain('Hay cambios de partidos por enviar.')
  })

  it('is not shown for a team that does not exist', async () => {
    fakeApi({ '/teams/7': () => ok(null) })
    const wrapper = await open()

    await vi.waitFor(() => expect(wrapper.text()).toContain('No encontramos este equipo.'))
    expect(wrapper.find('[aria-labelledby="fixtures-title"]').exists()).toBe(false)
  })
})

describe('TeamView, matches that moved', () => {
  const notes = (wrapper: VueWrapper) =>
    card(wrapper)
      .findAll('.moved-note')
      .map((note) => note.text())

  it('says what changed in the next match and in the ones after it', async () => {
    rex([
      movedFromTheDayBefore(toCome(10, { match_time: '20:00', field_name: 'Cancha 2' })),
      toCome(17),
      movedFromTheDayBefore(toCome(24, { match_time: '18:30', field_name: 'Cancha 1' })),
    ])
    const wrapper = await open()

    await vi.waitFor(() => expect(listed(wrapper, 'Después')).toHaveLength(2))
    expect(notes(wrapper)).toEqual([
      'Cambió de día y hora. Antes: viernes, 9 de enero · 18:30 · Cancha 2',
      'Cambió de día y cancha. Antes: viernes, 23 de enero · 18:30 · Cancha 2',
    ])
    expect(listed(wrapper, 'Próximo partido')[0]).toContain(
      'Cambió de día y hora. Antes: viernes, 9 de enero · 18:30 · Cancha 2',
    )
  })

  it('lists the postponed ones apart, with the day they had', async () => {
    const at = '2098-12-21T15:00:00.000000Z'
    rex([
      toCome(10, { postponed_at: at, match_time: '18:30' }),
      // Its day passed, and it still has to be played.
      behind(12, { postponed_at: at }),
      toCome(17),
      toCome(24),
    ])
    const wrapper = await open()

    await vi.waitFor(() => expect(listed(wrapper, 'Pospuestos')).toHaveLength(2))
    expect(listed(wrapper, 'Pospuestos')).toEqual([
      [
        'Team Rex vs. Halcones',
        'Pospuesto. Antes: domingo, 12 de enero',
        'Jornada 12 · Apertura 2027',
      ],
      [
        'Team Rex vs. Halcones',
        'Pospuesto. Antes: sábado, 10 de enero · 18:30',
        'Jornada 10 · Apertura 2027',
      ],
    ])
    // The next one is the first with a day.
    expect(listed(wrapper, 'Próximo partido')[0]).toContain('sábado, 17 de enero')
    expect(listed(wrapper, 'Después')).toHaveLength(1)
    expect(listed(wrapper, 'Anteriores')).toEqual([])
  })

  it('says so when all the matches a team has left are postponed', async () => {
    rex([toCome(10, { postponed_at: '2098-12-21T15:00:00.000000Z' })])
    const wrapper = await open()

    await vi.waitFor(() => expect(listed(wrapper, 'Pospuestos')).toHaveLength(1))
    expect(card(wrapper).text()).toContain(
      'No tiene partidos con día: los que le faltan están pospuestos.',
    )
    expect(card(wrapper).text()).not.toContain('No tiene partidos por jugar.')
  })

  it('says nothing of the ones behind it', async () => {
    rex([
      movedFromTheDayBefore(behind(10)),
      movedFromTheDayBefore(toCome(10, { home_score: 2, away_score: 1 })),
    ])
    const wrapper = await open()

    await vi.waitFor(() => expect(listed(wrapper, 'Anteriores')).toHaveLength(2))
    expect(notes(wrapper)).toEqual([])
  })
})

describe('TeamView, the day at the field', () => {
  const inLeague = (id: number, name: string, timezone?: string): TeamFixture => ({
    ...rexHalcones,
    id,
    match_date: '2027-01-20',
    tournament: { ...apertura, id, tournament_name: name, ...(timezone ? { timezone } : {}) },
  })
  const names = (matches: string[][]) => matches.map((lines) => lines.at(-1))

  it('goes by the day in each match’s league, not by this phone’s', async () => {
    // Half past midnight in Cancún: the 21st there, still the 20th further west.
    clockAt('2027-01-21T05:30:00Z')
    rex([
      inLeague(1, 'Copa Caribe', 'America/Cancun'),
      inLeague(2, 'Copa Centro', 'America/Mexico_City'),
      inLeague(3, 'Copa Baja', 'America/Tijuana'),
    ])
    const wrapper = await open()

    await vi.waitFor(() =>
      expect(names(listed(wrapper, 'Próximo partido'))).toEqual(['Jornada 1 · Copa Centro']),
    )
    expect(names(listed(wrapper, 'Después'))).toEqual(['Jornada 1 · Copa Baja'])
    expect(names(listed(wrapper, 'Anteriores'))).toEqual(['Jornada 1 · Copa Caribe'])
  })

  it('counts a match saved before the API told its time zone by the centre’s day', async () => {
    clockAt('2027-01-21T05:30:00Z')
    rex([inLeague(1, 'Copa Centro')])
    const wrapper = await open()

    await vi.waitFor(() => expect(listed(wrapper, 'Próximo partido')).toHaveLength(1))

    wrapper.unmount()
    clockAt('2027-01-21T06:00:00Z')
    const later = await open()

    await vi.waitFor(() => expect(listed(later, 'Anteriores')).toHaveLength(1))
    expect(listed(later, 'Próximo partido')).toEqual([])
  })

  it('tells of a move until the match’s day passes at its field', async () => {
    const moved = (id: number, name: string, timezone: string): TeamFixture => ({
      ...inLeague(id, name, timezone),
      moved_at: '2027-01-10T15:00:00.000000Z',
      moved_from: { match_date: '2027-01-19', match_time: null, field_name: null },
    })

    // Half past eleven at night in Tijuana, on the 20th.
    clockAt('2027-01-21T07:30:00Z')
    rex([moved(1, 'Copa Caribe', 'America/Cancun'), moved(3, 'Copa Baja', 'America/Tijuana')])
    const wrapper = await open()

    await vi.waitFor(() => expect(listed(wrapper, 'Próximo partido')).toHaveLength(1))
    expect(listed(wrapper, 'Próximo partido')[0]).toEqual([
      'Team Rex vs. Halcones',
      'miércoles, 20 de enero',
      'Cambió de día. Antes: martes, 19 de enero',
      'Jornada 1 · Copa Baja',
    ])
    expect(listed(wrapper, 'Anteriores').flat()).not.toContain(
      'Cambió de día. Antes: martes, 19 de enero',
    )
  })
})
