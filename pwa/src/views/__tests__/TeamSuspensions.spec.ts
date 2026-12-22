import type { VueWrapper } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { anaOnRex, betoOnRex, fakeApi, members, ok, teamRex } from '@/__tests__/api'
import { mountApp } from '@/__tests__/app'
import { failingFetch, jsonResponse, settle } from '@/__tests__/helpers'
import type { TeamSuspension } from '@/api/suspensions'
import { readCache, writeCache } from '@/lib/cache'

const apertura = { id: 11, league_id: 3, tournament_name: 'Apertura 2027' }
const copa = { id: 12, league_id: 4, tournament_name: 'Copa 2027' }

/** Beto misses Team Rex's next match of Apertura, and Ana its next two of the cup. */
const suspended: TeamSuspension[] = [
  { tournament: apertura, player: betoOnRex.user, matches: 1, reasons: ['sent_off'] },
  { tournament: copa, player: anaOnRex.user, matches: 2, reasons: ['sent_off', 'yellow_cards'] },
]

type Answers = Parameters<typeof fakeApi>[0]

/** Team Rex (id 7), a soccer team, as anyone signed in sees it. */
function rex(suspensions: TeamSuspension[], answers: Answers = {}) {
  return fakeApi({
    '/teams/7': () => ok(teamRex),
    '/teams/7/members': () => members([anaOnRex, betoOnRex]),
    '/teams/7/suspensions': () => ok(suspensions),
    ...answers,
  })
}

const open = async () => (await mountApp('/teams/7', { token: '1|abc' })).wrapper

const card = (wrapper: VueWrapper) => wrapper.find('[aria-labelledby="suspended-title"]')

/** The lines of each suspended player. */
const rows = (wrapper: VueWrapper) =>
  card(wrapper)
    .findAll('li')
    .map((row) => row.findAll(':scope > *').map((line) => line.text()))

const asked = (fetchMock: ReturnType<typeof fakeApi>) =>
  fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/suspensions'))

async function teamShown(wrapper: VueWrapper) {
  await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('Team Rex'))
  await vi.waitFor(() => expect(wrapper.findAll('.player__name').length).toBeGreaterThan(0))
}

describe('TeamView, suspended players', () => {
  it('lists who misses the team’s next match, why, and in which tournament', async () => {
    rex(suspended)
    const wrapper = await open()

    await vi.waitFor(() =>
      expect(rows(wrapper)).toEqual([
        ['beto99', '1 partido · expulsión', 'Apertura 2027'],
        ['Ana López', '2 partidos · expulsión y acumulación de amarillas', 'Copa 2027'],
      ]),
    )
    expect(card(wrapper).get('h2').text()).toBe('Suspendidos')
    expect(card(wrapper).text()).toContain(
      'Se pierden el próximo partido del equipo en su torneo, por sus tarjetas.',
    )
    // Each leads to the lists of its tournament, where everyone suspended is.
    expect(
      card(wrapper)
        .findAll('a')
        .map((link) => link.attributes('href')),
    ).toEqual(['/leagues/3/tournaments/11/stats', '/leagues/4/tournaments/12/stats'])
  })

  it('has no card when nobody is suspended', async () => {
    const fetchMock = rex([])
    const wrapper = await open()
    await teamShown(wrapper)

    await vi.waitFor(() => expect(asked(fetchMock)).toHaveLength(1))
    await settle()
    expect(card(wrapper).exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Suspendidos')
  })

  it('keeps showing the saved ones without signal', async () => {
    await writeCache('team:7', teamRex)
    await writeCache('team-suspensions:7', [suspended[0]])
    failingFetch()
    const wrapper = await open()

    await vi.waitFor(() =>
      expect(rows(wrapper)).toEqual([['beto99', '1 partido · expulsión', 'Apertura 2027']]),
    )
  })

  it('saves them on the device, apart from those of other teams', async () => {
    rex(suspended)
    const wrapper = await open()
    await vi.waitFor(() => expect(rows(wrapper)).toHaveLength(2))

    await expect(readCache('team-suspensions:7')).resolves.toMatchObject({ data: suspended })
    await expect(readCache('team-suspensions:8')).resolves.toBeUndefined()
  })

  it('shows the team all the same when they cannot be loaded', async () => {
    rex([], { '/teams/7/suspensions': () => jsonResponse(500, {}) })
    const wrapper = await open()

    await teamShown(wrapper)
    await settle()
    expect(card(wrapper).exists()).toBe(false)
    expect(wrapper.findAll('.player__name')).toHaveLength(2)
  })
})

describe('TeamView, an American football team', () => {
  const gladiadores = { ...teamRex, team_name: 'Gladiadores', sport: 2 }

  it('never asks who is suspended, and has no card of them', async () => {
    // Even if the API had someone to tell of, which it never does.
    const fetchMock = rex(suspended, { '/teams/7': () => ok(gladiadores) })
    const wrapper = await open()

    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('Gladiadores'))
    await vi.waitFor(() => expect(wrapper.findAll('.player__name')).toHaveLength(2))
    await settle()
    expect(asked(fetchMock)).toHaveLength(0)
    expect(card(wrapper).exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Suspendidos')
    await expect(readCache('team-suspensions:7')).resolves.toBeUndefined()
  })

  it('shows nothing saved of them either', async () => {
    await writeCache('team:7', gladiadores)
    await writeCache('team-suspensions:7', suspended)
    failingFetch()
    const wrapper = await open()

    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('Gladiadores'))
    await settle()
    expect(card(wrapper).exists()).toBe(false)
  })
})
