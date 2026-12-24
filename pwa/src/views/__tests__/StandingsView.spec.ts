import { describe, expect, it, vi } from 'vitest'
import { fakeApi, ok, rexHalcones, torneoApertura } from '@/__tests__/api'
import { mountApp } from '@/__tests__/app'
import { failingFetch, jsonResponse } from '@/__tests__/helpers'
import { recordResult } from '@/api/fixtures'
import type { Standing } from '@/api/standings'
import { writeCache } from '@/lib/cache'
import { enqueue, flush } from '@/lib/outbox'

const PATH = '/leagues/3/tournaments/11/standings'
const WAITING = 'Hay resultados por enviar.'

const rex: Standing = {
  position: 1,
  team: { id: 7, team_name: 'Team Rex' },
  played: 3,
  won: 2,
  drawn: 1,
  lost: 0,
  score_for: 8,
  score_against: 3,
  score_difference: 5,
  points: 7,
}
const halcones: Standing = {
  position: 2,
  team: { id: 8, team_name: 'Halcones' },
  played: 3,
  won: 0,
  drawn: 1,
  lost: 2,
  score_for: 3,
  score_against: 8,
  score_difference: -5,
  points: 1,
}

function apertura(answers: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    '/leagues/3/tournaments': () => ok([torneoApertura]),
    '/tournaments/11/standings': () => ok([rex, halcones]),
    ...answers,
  })
}

const open = async () => (await mountApp(PATH, { token: '1|abc' })).wrapper

type Wrapper = Awaited<ReturnType<typeof open>>

function table(wrapper: Wrapper) {
  return wrapper
    .findAll('tbody tr')
    .map((row) => row.findAll('td, th').map((cell) => cell.text().replace(/\s+/g, ' ')))
}

describe('StandingsView', () => {
  it('shows every team in order, with its numbers', async () => {
    apertura()
    const wrapper = await open()

    await vi.waitFor(() =>
      expect(table(wrapper)).toEqual([
        ['1', 'Team Rex 2 G · 1 E · 0 P · 8:3', '3', '+5', '7'],
        ['2', 'Halcones 0 G · 1 E · 2 P · 3:8', '3', '−5', '1'],
      ]),
    )
    expect(wrapper.get('.back-link').text()).toBe('‹ Apertura 2027')
    expect(wrapper.get('.back-link').attributes('href')).toBe('/leagues/3/tournaments/11')
    expect(wrapper.text()).not.toContain(WAITING)
  })

  it('says when there are no fixtures to make it from', async () => {
    apertura({ '/tournaments/11/standings': () => ok([]) })
    const wrapper = await open()

    await vi.waitFor(() =>
      expect(wrapper.text()).toContain('La tabla aparecerá cuando el torneo tenga partidos.'),
    )
    expect(wrapper.find('table').exists()).toBe(false)
  })

  it('says when the tournament is gone', async () => {
    apertura({
      '/leagues/3/tournaments': () => ok([]),
      '/tournaments/11/standings': () => jsonResponse(404, {}),
    })
    const wrapper = await open()

    await vi.waitFor(() => expect(wrapper.text()).toContain('No encontramos este torneo.'))
  })

  // Before the scores were renamed the table was saved as "tournament-standings".
  it('does not show a table saved with the old names of the scores', async () => {
    await writeCache('league-tournaments:3', [torneoApertura])
    await writeCache('tournament-standings:11', [
      { ...rex, goals_for: 8, goals_against: 3, goal_difference: 5 },
    ])
    failingFetch()
    const wrapper = await open()

    await vi.waitFor(() => expect(wrapper.find('.alert').exists()).toBe(true))
    expect(wrapper.find('table').exists()).toBe(false)
  })

  it('shows the saved one without signal, and counts a waiting result once it is sent', async () => {
    await writeCache('league-tournaments:3', [torneoApertura])
    await writeCache('tournament-table:11', [rex, halcones])
    failingFetch()
    const wrapper = await open()
    await enqueue(recordResult(rexHalcones, { home_score: 2, away_score: 1 }, 1))

    await vi.waitFor(() => expect(wrapper.text()).toContain(WAITING))
    expect(table(wrapper)[0]![4]).toBe('7')

    apertura({ '/tournaments/11/standings': () => ok([{ ...rex, points: 10 }, halcones]) })
    await flush()

    await vi.waitFor(() => expect(table(wrapper)[0]![4]).toBe('10'))
    expect(wrapper.text()).not.toContain(WAITING)
  })
})

describe('StandingsView, sports', () => {
  it('counts goals in soccer, where a win gives 3 points', async () => {
    apertura()
    const wrapper = await open()

    await vi.waitFor(() => expect(table(wrapper)).toHaveLength(2))
    expect(wrapper.get('thead').text()).toContain('DG')
    expect(wrapper.find('abbr[title="Diferencia de goles"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('DG: diferencia de goles.')
    expect(wrapper.text()).toContain('se deciden por diferencia de goles, luego por goles a favor')
    expect(wrapper.text()).toContain('Ganar da 3 puntos de la tabla y empatar, 1.')
    expect(wrapper.text()).toContain('goles a favor y en contra')
  })

  it('counts points in American football, where a win gives 2 and the difference is the average', async () => {
    apertura({ '/leagues/3/tournaments': () => ok([{ ...torneoApertura, sport: 2 }]) })
    const wrapper = await open()

    await vi.waitFor(() => expect(wrapper.find('abbr[title="Average"]').exists()).toBe(true))
    expect(wrapper.get('thead').text()).toContain('AVG')
    expect(wrapper.get('thead').text()).not.toContain('DG')
    expect(wrapper.text()).toContain('AVG: average, los puntos a favor menos los puntos en contra.')
    expect(wrapper.text()).toContain('Ganar da 2 puntos de la tabla y empatar, 1.')
    expect(wrapper.text()).toContain('se deciden por average, luego por puntos a favor')
    expect(wrapper.text()).not.toContain('goles')
  })
})

describe('StandingsView, groups', () => {
  const LEGEND = 'Cada equipo juega contra los de su grupo.'
  const lobos: Standing = { ...rex, team: { id: 10, team_name: 'Lobos' }, group_number: 2 }
  const osos: Standing = { ...halcones, team: { id: 11, team_name: 'Osos' }, group_number: 2 }

  const tables = (wrapper: Wrapper) =>
    wrapper
      .findAll('table')
      .map((each) => [
        each.find('caption').exists() ? each.get('caption').text() : null,
        each.findAll('tbody th').map((team) => team.element.firstChild?.textContent?.trim()),
      ])

  it('has a table for each group, under its name, in the groups’ order', async () => {
    apertura({
      '/leagues/3/tournaments': () => ok([{ ...torneoApertura, group_count: 2 }]),
      // However the API orders the rows, group A goes first.
      '/tournaments/11/standings': () =>
        ok([lobos, osos, { ...rex, group_number: 1 }, { ...halcones, group_number: 1 }]),
    })
    const wrapper = await open()

    await vi.waitFor(() =>
      expect(tables(wrapper)).toEqual([
        ['Grupo A', ['Team Rex', 'Halcones']],
        ['Grupo B', ['Lobos', 'Osos']],
      ]),
    )
    // Each group has its first place.
    expect(table(wrapper).map((row) => row[0])).toEqual(['1', '2', '1', '2'])
    expect(wrapper.text()).toContain(LEGEND)
    expect(wrapper.text()).toContain(
      'A la liguilla pasan primero los primeros de cada grupo, luego los segundos, y así.',
    )
  })

  it('names the playoffs as the sport does', async () => {
    apertura({
      '/leagues/3/tournaments': () => ok([{ ...torneoApertura, sport: 3, group_count: 2 }]),
      '/tournaments/11/standings': () => ok([{ ...rex, group_number: 1 }, lobos]),
    })
    const wrapper = await open()

    await vi.waitFor(() => expect(tables(wrapper)).toHaveLength(2))
    expect(wrapper.text()).toContain('A la postemporada pasan primero los primeros de cada grupo')
    expect(wrapper.get('thead').text()).toContain('AVG')
  })

  it('has one table, with no name, in a tournament of one group', async () => {
    apertura({
      '/tournaments/11/standings': () =>
        ok([
          { ...rex, group_number: null },
          { ...halcones, group_number: null },
        ]),
    })
    const wrapper = await open()

    await vi.waitFor(() => expect(tables(wrapper)).toEqual([[null, ['Team Rex', 'Halcones']]]))
    expect(wrapper.text()).not.toContain(LEGEND)
    expect(wrapper.text()).not.toContain('Grupo')
  })
})
