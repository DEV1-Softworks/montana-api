import { describe, expect, it } from 'vitest'
import { isProxy, reactive } from 'vue'
import { rexHalcones, torneoApertura } from '@/__tests__/api'
import { readCache, writeCache } from '@/lib/cache'
import type { OutboxEntry } from '@/lib/db'
import type { NewChange } from '@/lib/outbox'
import {
  clearResult,
  deleteFixtures,
  fixtureTitle,
  generateFixtures,
  hasResults,
  hasSchedule,
  missingTeam,
  pendingResults,
  recordResult,
  rounds,
  scheduleWithPendingChanges,
  updateFixture,
  type Fixture,
  type FixtureFields,
  type NewResult,
} from '../fixtures'
import { updateSavedData } from '../saved'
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
    })
    expect(scheduleWithPendingChanges([], [generate(), remove()], 11)).toEqual({
      fixtures: [],
      generating: false,
    })
    expect(scheduleWithPendingChanges(all, [remove()], 11).fixtures).toEqual([])
    expect(scheduleWithPendingChanges(all, [remove(), generate()], 11).generating).toBe(true)
  })

  it('stays when it is asked for again', () => {
    expect(scheduleWithPendingChanges([rexHalcones], [generate()], 11)).toEqual({
      fixtures: [listed(rexHalcones)],
      generating: false,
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
  const record = (result: NewResult) => queued(recordResult(rexHalcones, result))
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
    expect(recordResult(rexHalcones, { home_score: 2, away_score: 1 })).toEqual({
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
      queued(recordResult({ ...rexHalcones, tournament_id: 1 }, { home_score: 1, away_score: 0 })),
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
      { number: 1, fixtures: [listed(rexHalcones)], resting: [toros] },
      { number: 2, fixtures: [listed(halconesToros)], resting: [rexHalcones.home_team] },
      { number: 3, fixtures: [listed(torosRex)], resting: [rexHalcones.away_team] },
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
