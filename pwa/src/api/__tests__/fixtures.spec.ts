import { describe, expect, it } from 'vitest'
import { isProxy, reactive } from 'vue'
import { rexHalcones, torneoApertura } from '@/__tests__/api'
import { readCache, writeCache } from '@/lib/cache'
import type { OutboxEntry } from '@/lib/db'
import type { NewChange } from '@/lib/outbox'
import {
  champion,
  clearResult,
  createPlayoffs,
  deleteFixtures,
  deletePlayoffs,
  fixtureTitle,
  generateFixtures,
  hasPlayoffs,
  hasResults,
  hasSchedule,
  missingTeam,
  pendingResults,
  playoffSizes,
  recordResult,
  regularRoundsAreOver,
  resultLock,
  roundName,
  rounds,
  scheduleWithPendingChanges,
  updateFixture,
  type Fixture,
  type FixtureFields,
  type NewResult,
} from '../fixtures'
import { updateSavedData } from '../saved'
import { AMERICAN_FOOTBALL, SOCCER } from '../sports'
import { removeTeamFromTournament } from '../tournamentTeams'

const toros = { id: 9, team_name: 'Toros' }
const halconesToros: Fixture = {
  ...rexHalcones,
  id: 22,
  round: 2,
  match_date: '2027-01-23',
  home_team: rexHalcones.away_team,
  away_team: toros,
}
const torosRex: Fixture = {
  ...rexHalcones,
  id: 23,
  round: 3,
  match_date: '2027-01-30',
  home_team: toros,
  away_team: rexHalcones.home_team,
}
const all = [rexHalcones, halconesToros, torosRex]
const moved: FixtureFields = {
  match_date: '2027-01-17',
  match_time: '18:30',
  field_name: 'Cancha 2',
}

let queuedCount = 0

/** A change as the outbox keeps it while it waits to be sent. */
function queued(change: NewChange): OutboxEntry {
  queuedCount += 1

  return {
    ...change,
    id: `change-${queuedCount}`,
    idempotencyKey: `key-${queuedCount}`,
    createdAt: queuedCount,
    attempts: 0,
    status: 'pending',
  }
}

const generate = () => queued(generateFixtures(torneoApertura))
const remove = () => queued(deleteFixtures(torneoApertura))
const move = (fixture = rexHalcones, fields = moved) => queued(updateFixture(fixture, fields))
const listed = (fixture: Fixture, pending = false) => ({ ...fixture, pending })

describe('fixture changes for the outbox', () => {
  it('makes and deletes the schedule, with nothing to send but its address', () => {
    expect(generateFixtures(torneoApertura)).toEqual({
      method: 'POST',
      path: '/tournaments/11/fixtures',
      label: 'Crear los partidos del torneo Apertura 2027',
    })
    expect(deleteFixtures(torneoApertura)).toEqual({
      method: 'DELETE',
      path: '/tournaments/11/fixtures',
      label: 'Eliminar los partidos del torneo Apertura 2027',
    })
  })

  it('changes a match, sending a plain copy of only what can change', () => {
    const change = updateFixture(rexHalcones, reactive({ ...moved, round: 9 }))

    expect(change).toEqual({
      method: 'PUT',
      path: '/tournaments/11/fixtures/21',
      body: moved,
      label: 'Guardar el partido Team Rex vs. Halcones',
    })
    expect(isProxy(change.body)).toBe(false)
  })
})

describe('a schedule with the changes waiting to be sent', () => {
  it('is what is saved when there are none', () => {
    expect(scheduleWithPendingChanges(all, [], 11)).toEqual({
      fixtures: all.map((fixture) => listed(fixture)),
      generating: false,
      creatingPlayoffs: false,
    })
  })

  it('shows a changed match as it will be', () => {
    expect(scheduleWithPendingChanges([rexHalcones, torosRex], [move()], 11).fixtures).toEqual([
      listed({ ...rexHalcones, ...moved }, true),
      listed(torosRex),
    ])
  })

  it('is on its way after being asked for, and gone after being deleted', () => {
    expect(scheduleWithPendingChanges([], [generate()], 11)).toEqual({
      fixtures: [],
      generating: true,
      creatingPlayoffs: false,
    })
    expect(scheduleWithPendingChanges([], [generate(), remove()], 11)).toEqual({
      fixtures: [],
      generating: false,
      creatingPlayoffs: false,
    })
    expect(scheduleWithPendingChanges(all, [remove()], 11).fixtures).toEqual([])
    expect(scheduleWithPendingChanges(all, [remove(), generate()], 11).generating).toBe(true)
  })

  it('stays when it is asked for again', () => {
    expect(scheduleWithPendingChanges([rexHalcones], [generate()], 11)).toEqual({
      fixtures: [listed(rexHalcones)],
      generating: false,
      creatingPlayoffs: false,
    })
  })

  it('ignores other tournaments, other changes and ones it cannot read', () => {
    const entries = [
      queued(deleteFixtures({ ...torneoApertura, id: 12 })),
      queued(updateFixture({ ...rexHalcones, tournament_id: 12 }, moved)),
      queued(removeTeamFromTournament(torneoApertura, rexHalcones.home_team)),
      { ...move(), body: { match_date: '2027-01-17' } },
    ]

    expect(scheduleWithPendingChanges([rexHalcones], entries, 11).fixtures).toEqual([
      listed(rexHalcones),
    ])
  })

  it('lists each round in the order it is played, unknown times last in their day', () => {
    const at = (id: number, fields: Partial<Fixture>) => ({ ...rexHalcones, id, ...fields })
    const { fixtures } = scheduleWithPendingChanges(
      [
        at(6, { round: 2, match_date: '2027-01-10' }),
        at(5, {}),
        at(4, {}),
        at(3, { match_time: '18:30' }),
        at(2, { match_time: '09:00' }),
        at(1, { match_date: '2027-01-17', match_time: '08:00' }),
      ],
      [],
      11,
    )

    expect(fixtures.map(({ id }) => id)).toEqual([2, 3, 4, 5, 1, 6])
  })

  it('settles the teams once there is one, or is about to be', () => {
    expect(hasSchedule(scheduleWithPendingChanges([], [], 11))).toBe(false)
    expect(hasSchedule(scheduleWithPendingChanges([], [generate()], 11))).toBe(true)
    expect(hasSchedule(scheduleWithPendingChanges([rexHalcones], [], 11))).toBe(true)
    expect(hasSchedule(scheduleWithPendingChanges([rexHalcones], [remove()], 11))).toBe(false)
  })
})

describe('results', () => {
  const record = (result: NewResult) => queued(recordResult(rexHalcones, result, SOCCER))
  const clear = () => queued(clearResult(rexHalcones))
  const after = (entries: OutboxEntry[], saved: Fixture[] = [rexHalcones]) => {
    const { home_score, away_score, no_show_team_id, pending } = scheduleWithPendingChanges(
      saved,
      entries,
      11,
    ).fixtures[0]!

    return [home_score, away_score, no_show_team_id, pending]
  }
  const played: Fixture = { ...rexHalcones, home_score: 2, away_score: 1 }

  it('are recorded and taken back at the match’s own address', () => {
    expect(recordResult(rexHalcones, { home_score: 2, away_score: 1 }, SOCCER)).toEqual({
      method: 'PUT',
      path: '/tournaments/11/fixtures/21/result',
      body: { home_score: 2, away_score: 1 },
      label: 'Guardar el resultado de Team Rex vs. Halcones',
    })
    expect(clearResult(rexHalcones)).toEqual({
      method: 'DELETE',
      path: '/tournaments/11/fixtures/21/result',
      label: 'Quitar el resultado de Team Rex vs. Halcones',
    })
  })

  it('show before they are sent', () => {
    expect(after([record({ home_score: 0, away_score: 0 })])).toEqual([0, 0, null, true])
    expect(after([record({ no_show_team_id: 7 })])).toEqual([0, 3, 7, true])
    expect(after([record({ no_show_team_id: 8 })])).toEqual([3, 0, 8, true])
    expect(
      after([record({ no_show_team_id: 8 }), record({ home_score: 1, away_score: 4 })]),
    ).toEqual([1, 4, null, true])
    expect(after([clear()], [played])).toEqual([null, null, null, true])
  })

  it('are left alone by a change of day, and by what cannot be read', () => {
    expect(after([move(played)], [played])).toEqual([2, 1, null, true])

    for (const body of [undefined, { home_score: 1 }]) {
      expect(after([{ ...record({ home_score: 1, away_score: 1 }), body }])).toEqual([
        null,
        null,
        null,
        false,
      ])
    }
  })

  it('are none in fixtures saved before the API sent them', () => {
    const { home_score, away_score, no_show_team_id, ...old } = rexHalcones
    expect([home_score, away_score, no_show_team_id]).toEqual([null, null, null])

    expect(after([], [old as Fixture])).toEqual([null, null, null, false])
  })

  it('keep the schedule from being deleted, even a goalless draw', () => {
    const schedule = (entries: OutboxEntry[]) => scheduleWithPendingChanges(all, entries, 11)

    expect(hasResults(schedule([]))).toBe(false)
    expect(hasResults(schedule([record({ home_score: 0, away_score: 0 })]))).toBe(true)
    expect(hasResults(schedule([record({ home_score: 1, away_score: 0 }), clear()]))).toBe(false)
  })

  it('are counted while they wait, for their own tournament', () => {
    const entries = [
      record({ no_show_team_id: 7 }),
      clear(),
      move(),
      queued(
        recordResult(
          { ...rexHalcones, tournament_id: 1 },
          { home_score: 1, away_score: 0 },
          SOCCER,
        ),
      ),
    ]

    expect(pendingResults(entries, 11)).toBe(2)
    expect(pendingResults(entries, 1)).toBe(1)
  })

  it('are read as a score, or the team that did not show up', () => {
    expect(fixtureTitle(rexHalcones)).toBe('Team Rex vs. Halcones')
    expect(fixtureTitle(played)).toBe('Team Rex 2 – 1 Halcones')
    expect(missingTeam(played)).toBeUndefined()
    expect(missingTeam({ ...played, no_show_team_id: 8 })).toEqual(rexHalcones.away_team)
  })

  it('stay in the saved fixtures once the API accepts them', async () => {
    const saved = async () => (await readCache<Fixture[]>('tournament-fixtures:11'))?.data
    await writeCache('tournament-fixtures:11', [rexHalcones])

    await updateSavedData(record({ no_show_team_id: 8 }), { success: true })
    expect(await saved()).toEqual([
      { ...rexHalcones, home_score: 3, away_score: 0, no_show_team_id: 8 },
    ])

    await updateSavedData(clear(), { success: true })
    expect(await saved()).toEqual([rexHalcones])
  })
})

describe('rounds', () => {
  it('groups the matches, with the team that rests in each', () => {
    const { fixtures } = scheduleWithPendingChanges(all, [], 11)

    expect(rounds(fixtures)).toEqual([
      { number: 1, name: 'Jornada 1', fixtures: [listed(rexHalcones)], resting: [toros] },
      {
        number: 2,
        name: 'Jornada 2',
        fixtures: [listed(halconesToros)],
        resting: [rexHalcones.home_team],
      },
      {
        number: 3,
        name: 'Jornada 3',
        fixtures: [listed(torosRex)],
        resting: [rexHalcones.away_team],
      },
    ])
  })

  it('has nobody resting when everyone plays', () => {
    expect(rounds([listed(rexHalcones)])[0]!.resting).toEqual([])
    expect(rounds([])).toEqual([])
  })
})

describe('the saved fixtures once the API accepts a change', () => {
  const KEY = 'tournament-fixtures:11'
  const saved = async () => (await readCache<Fixture[]>(KEY))?.data

  it('takes the schedule the API drew', async () => {
    await writeCache(KEY, [])

    await updateSavedData(generate(), { success: true, data: all })

    expect(await saved()).toEqual(all)
  })

  it.each([[null], [{ success: true }], [{ data: 'no' }], [{ data: [{ id: 21 }] }]])(
    'waits for the next refresh when the API answers %j',
    async (response) => {
      await writeCache(KEY, [])

      await updateSavedData(generate(), response)

      expect(await saved()).toEqual([])
    },
  )

  it('keeps a changed match, in its new place', async () => {
    const sameRound = { ...halconesToros, round: 1, match_date: '2027-01-16' }
    await writeCache(KEY, [rexHalcones, sameRound])

    await updateSavedData(move(), { success: true })

    expect(await saved()).toEqual([sameRound, { ...rexHalcones, ...moved }])
  })

  it('lets go of a deleted schedule', async () => {
    await writeCache(KEY, all)

    await updateSavedData(remove(), { success: true })

    expect(await saved()).toEqual([])
  })

  it('leaves them alone for any other change', async () => {
    await writeCache(KEY, all)

    await updateSavedData(
      queued(removeTeamFromTournament(torneoApertura, rexHalcones.home_team)),
      {},
    )

    expect(await saved()).toEqual(all)
  })
})

describe('playoffs', () => {
  const KEY = 'tournament-fixtures:11'
  const saved = async () => (await readCache<Fixture[]>(KEY))?.data
  const [rex, halcones] = [rexHalcones.home_team, rexHalcones.away_team]
  const pumas = { id: 10, team_name: 'Pumas' }
  const regular = all.map((fixture) => ({ ...fixture, home_score: 1, away_score: 0 }))
  const playoff = (id: number, stage: number, position: number, fields: Partial<Fixture> = {}) => ({
    ...rexHalcones,
    id,
    round: stage,
    stage,
    bracket_position: position,
    ...fields,
  })
  // Rex vs. Pumas and Halcones vs. Toros, then Rex vs. Halcones.
  const first: Fixture = playoff(31, 4, 1, { away_team: pumas, home_score: 2, away_score: 0 })
  const second: Fixture = playoff(32, 4, 2, {
    home_team: halcones,
    away_team: toros,
    home_score: 1,
    away_score: 1,
    home_penalties: 4,
    away_penalties: 3,
  })
  const final: Fixture = playoff(33, 5, 1)
  const finished: Fixture = { ...final, home_score: 0, away_score: 1 }
  const create = (teams = 4) => queued(createPlayoffs(torneoApertura, teams))
  const undo = () => queued(deletePlayoffs(torneoApertura))
  const after = (fixtures: Fixture[], entries: OutboxEntry[] = []) =>
    scheduleWithPendingChanges(fixtures, entries, 11)
  const ids = (fixtures: Fixture[] | undefined) => fixtures?.map(({ id }) => id)

  it('are created with a number of teams, and deleted', () => {
    expect(createPlayoffs(torneoApertura, 8)).toEqual({
      method: 'POST',
      path: '/tournaments/11/playoffs',
      body: { teams: 8 },
      label: 'Crear la liguilla del torneo Apertura 2027',
    })
    expect(deletePlayoffs(torneoApertura)).toEqual({
      method: 'DELETE',
      path: '/tournaments/11/playoffs',
      label: 'Eliminar la liguilla del torneo Apertura 2027',
    })
  })

  it('are on their way after being asked for, and gone after being deleted', () => {
    expect(after(regular, [create()]).creatingPlayoffs).toBe(true)
    expect(hasPlayoffs(after(regular, [create()]))).toBe(true)
    expect(hasPlayoffs(after(regular, [create(), undo()]))).toBe(false)
    expect(after([...regular, final], [create()]).creatingPlayoffs).toBe(false)
    expect(hasPlayoffs(after([...regular, final]))).toBe(true)
    expect(ids(after([...regular, final], [undo()]).fixtures)).toEqual([21, 22, 23])
    expect(
      hasPlayoffs(after(regular, [queued(createPlayoffs({ ...torneoApertura, id: 1 }, 2))])),
    ).toBe(false)
  })

  it('need every regular result, and offer only as many teams as there are', () => {
    expect(regularRoundsAreOver(after([]))).toBe(false)
    expect(regularRoundsAreOver(after([...regular.slice(1), rexHalcones]))).toBe(false)
    expect(regularRoundsAreOver(after([...regular, final]))).toBe(true)

    expect(playoffSizes(after(regular))).toEqual([{ teams: 2, from: 'Final' }])
    const many = Array.from({ length: 8 }, (_, index) => ({
      ...rexHalcones,
      id: index,
      home_team: { id: 100 + index, team_name: `Local ${index}` },
      away_team: { id: 200 + index, team_name: `Visitante ${index}` },
    }))
    expect(playoffSizes(after(many))).toEqual([
      { teams: 2, from: 'Final' },
      { teams: 4, from: 'Semifinales' },
      { teams: 8, from: 'Cuartos de final' },
      { teams: 16, from: 'Octavos de final' },
    ])
  })

  it('go before the regular rounds, by name and with nobody resting', () => {
    const listedRounds = rounds(after([...regular, first, second, final]).fixtures)

    expect(listedRounds.map(({ name }) => name)).toEqual([
      'Semifinales',
      'Final',
      'Jornada 1',
      'Jornada 2',
      'Jornada 3',
    ])
    expect(listedRounds[1]!.resting).toEqual([])
    expect(roundName(rexHalcones)).toBe('Jornada 1')
  })

  it('are missing from fixtures saved before the API sent them', () => {
    const { stage, bracket_position, home_penalties, away_penalties, ...old } = rexHalcones
    expect([stage, bracket_position, home_penalties, away_penalties]).toEqual([1, null, null, null])

    expect(after([old as Fixture]).fixtures).toEqual([listed(rexHalcones)])
  })

  it('have a champion once the final has a result', () => {
    expect(champion(regular)).toBeUndefined()
    expect(champion([...regular, first, second, final])).toBeUndefined()
    expect(champion([finished])).toEqual(halcones)
    expect(
      champion([{ ...final, home_score: 1, away_score: 1, home_penalties: 5, away_penalties: 4 }]),
    ).toEqual(rex)
  })

  it('show the penalties next to the score, before they are sent too', () => {
    expect(fixtureTitle(second)).toBe('Halcones 1 (4) – (3) 1 Toros')

    const result = { home_score: 0, away_score: 0, home_penalties: 2, away_penalties: 4 }
    const { fixtures } = after([final], [queued(recordResult(final, result, SOCCER))])
    expect(fixtureTitle(fixtures[0]!)).toBe('Team Rex 0 (2) – (4) 0 Halcones')
    expect(champion(fixtures)).toEqual(halcones)
  })

  it('keep the results they come from as they are', () => {
    const lockOf = (fixture: Fixture, fixtures: Fixture[], entries: OutboxEntry[] = []) =>
      resultLock(fixture, after(fixtures, entries), SOCCER)

    expect(lockOf(regular[0]!, regular)).toBeNull()
    expect(lockOf(regular[0]!, regular, [create()])).toContain('ya tiene liguilla')
    expect(lockOf(regular[0]!, [...regular, final])).toContain('ya tiene liguilla')
    expect(lockOf(first, [first, second, final])).toBeNull()
    expect(lockOf(first, [first, second, finished])).toContain('ya tiene resultado')
    expect(lockOf(second, [first, second, finished])).toContain('ya tiene resultado')
    expect(lockOf(finished, [first, second, finished])).toBeNull()
  })

  it('leave out a match whose teams are no longer the right ones', () => {
    const correct = (home: number, away: number) =>
      queued(recordResult(first, { home_score: home, away_score: away }, SOCCER))
    const left = (entry: OutboxEntry) => ids(after([first, second, final], [entry]).fixtures)

    expect(left(correct(5, 0))).toEqual([31, 32, 33])
    // Pumas would play it, but only the API makes the match.
    expect(left(correct(0, 1))).toEqual([31, 32])
    expect(left(queued(clearResult(second)))).toEqual([31, 32])
  })

  it('are not counted as results the standings wait for', () => {
    const entries = [
      queued(recordResult(final, { home_score: 1, away_score: 0 }, SOCCER)),
      queued(clearResult(final)),
      queued(recordResult(rexHalcones, { home_score: 1, away_score: 0 }, SOCCER)),
    ]

    expect(pendingResults(entries, 11)).toBe(1)
  })

  it('are saved as the API answers', async () => {
    const open = { ...second, home_score: null, away_score: null }
    await writeCache(KEY, regular)

    await updateSavedData(create(), { success: true, data: [...regular, first, open] })
    expect(ids(await saved())).toEqual([21, 22, 23, 31, 32])

    // With the next match, which only the API can make.
    const result = { home_score: 1, away_score: 1, home_penalties: 4, away_penalties: 3 }
    await updateSavedData(queued(recordResult(open, result, SOCCER)), {
      success: true,
      data: [first, second, final],
    })
    expect(await saved()).toEqual([...regular, first, second, final])

    await updateSavedData(undo(), { success: true })
    expect(await saved()).toEqual(regular)
  })
})

describe('a tournament’s sport', () => {
  const final: Fixture = { ...rexHalcones, id: 33, round: 4, stage: 5, bracket_position: 1 }
  const shown = (entries: OutboxEntry[]) => {
    const { home_score, away_score } = scheduleWithPendingChanges([rexHalcones], entries, 11)
      .fixtures[0]!

    return [home_score, away_score]
  }

  it('decides the score a team that did not show up loses by, kept with the change', () => {
    const soccer = recordResult(rexHalcones, { no_show_team_id: 8 }, SOCCER)
    const football = recordResult(rexHalcones, { no_show_team_id: 8 }, AMERICAN_FOOTBALL)

    expect(soccer.details).toEqual({ no_show_score: 3 })
    expect(football.details).toEqual({ no_show_score: 1 })
    expect(shown([queued(soccer)])).toEqual([3, 0])
    expect(shown([queued(football)])).toEqual([1, 0])
    expect(
      shown([queued(recordResult(rexHalcones, { no_show_team_id: 7 }, AMERICAN_FOOTBALL))]),
    ).toEqual([0, 1])
    // In the playoffs it is kept next to their mark.
    expect(recordResult(final, { no_show_team_id: 8 }, AMERICAN_FOOTBALL).details).toEqual({
      playoff: true,
      no_show_score: 1,
    })
  })

  it('is soccer for a change queued before there were others', () => {
    const { details, ...old } = recordResult(rexHalcones, { no_show_team_id: 8 }, SOCCER)
    expect(details).toBeDefined()

    expect(shown([queued(old)])).toEqual([3, 0])
    expect(shown([queued({ ...old, details: { no_show_score: 'uno' } })])).toEqual([3, 0])
  })

  it('names the playoffs', () => {
    const football = { ...torneoApertura, sport: AMERICAN_FOOTBALL }
    const regular = { ...rexHalcones, home_score: 21, away_score: 14 }
    const schedule = scheduleWithPendingChanges([regular, final], [], 11)

    expect(createPlayoffs(football, 4).label).toBe('Crear la postemporada del torneo Apertura 2027')
    expect(deletePlayoffs(football).label).toBe('Eliminar la postemporada del torneo Apertura 2027')
    expect(createPlayoffs({ id: 11, tournament_name: 'Apertura 2027' }, 4).label).toBe(
      'Crear la liguilla del torneo Apertura 2027',
    )
    expect(resultLock(schedule.fixtures[0]!, schedule, AMERICAN_FOOTBALL)).toBe(
      'El torneo ya tiene postemporada. Elimínala para poder cambiar los resultados de las jornadas.',
    )
    expect(resultLock(schedule.fixtures[0]!, schedule, undefined)).toContain('ya tiene liguilla')
  })
})
