import { describe, expect, it } from 'vitest'
import { isProxy, reactive } from 'vue'
import { rexHalcones, torneoApertura } from '@/__tests__/api'
import { readCache, writeCache } from '@/lib/cache'
import type { OutboxEntry } from '@/lib/db'
import type { NewChange } from '@/lib/outbox'
import {
  aggregateSummary,
  champion,
  clearResult,
  createPlayoffs,
  decidesTie,
  deleteFixtures,
  deletePlayoffs,
  firstLegOf,
  fixtureTitle,
  generateFixtures,
  hasPlayoffs,
  hasResults,
  hasSchedule,
  isPostponed,
  legName,
  matchName,
  missingTeam,
  moveNotice,
  moveOf,
  pendingFixtureChanges,
  pendingResults,
  playoffSizes,
  postponeFixture,
  recordResult,
  regularRoundsAreOver,
  resultLock,
  roundName,
  rounds,
  scheduleWithPendingChanges,
  tieOutcome,
  updateFixture,
  whenAndWhere,
  type Fixture,
  type FixtureFields,
  type NewResult,
  type PlayoffsPlan,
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
/** What saving them leaves in a match: one that is given its day isn't postponed. */
const set = { ...moved, postponed_at: null }

/** Playoffs between this many teams: one match per tie and none for third place, unless told. */
const plan = (teams: number, more: Partial<PlayoffsPlan> = {}): PlayoffsPlan => ({
  teams,
  legs: 1,
  finalLegs: 1,
  thirdPlace: false,
  ...more,
})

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
const postpone = (fixture = rexHalcones) => queued(postponeFixture(fixture))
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

  it('postpones a match, with nothing to send but its address', () => {
    expect(postponeFixture(rexHalcones)).toEqual({
      method: 'PUT',
      path: '/tournaments/11/fixtures/21/postponement',
      label: 'Posponer el partido Team Rex vs. Halcones',
    })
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
      listed({ ...rexHalcones, ...set }, true),
      listed(torosRex),
    ])
  })

  it('shows a postponed match as postponed since the change was made', () => {
    const change = { ...postpone(), createdAt: Date.UTC(2027, 0, 10, 15) }

    expect(scheduleWithPendingChanges([rexHalcones, torosRex], [change], 11).fixtures).toEqual([
      listed({ ...rexHalcones, postponed_at: '2027-01-10T15:00:00.000Z' }, true),
      listed(torosRex),
    ])
  })

  it('shows a postponed match that is given a day as back in the schedule', () => {
    const waiting = { ...rexHalcones, postponed_at: '2027-01-10T15:00:00.000000Z' }

    expect(scheduleWithPendingChanges([waiting], [move(waiting)], 11).fixtures).toEqual([
      listed({ ...waiting, ...set }, true),
    ])
    // Postponed and given a day before either was sent.
    expect(scheduleWithPendingChanges([rexHalcones], [postpone(), move()], 11).fixtures).toEqual([
      listed({ ...rexHalcones, ...set }, true),
    ])
  })

  it('ignores a change to a postponement it cannot read', () => {
    const undo = { ...postpone(), method: 'DELETE' as const }

    expect(scheduleWithPendingChanges([rexHalcones], [undo], 11).fixtures).toEqual([
      listed(rexHalcones),
    ])
  })

  it('counts a postponement among the changes to matches, and not among the results', () => {
    expect(pendingFixtureChanges([postpone()])).toBe(1)
    expect(pendingResults([postpone()], 11)).toBe(0)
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

  it('names a match’s group after its round', () => {
    expect(matchName({ ...rexHalcones, group_number: 1 })).toBe('Jornada 1 · Grupo A')
    expect(matchName({ ...halconesToros, group_number: 2 })).toBe('Jornada 2 · Grupo B')
    expect(matchName({ ...rexHalcones, group_number: null })).toBe('Jornada 1')
  })

  it('has each group’s teams rest only while their group still plays', () => {
    // Group A has three teams, so three rounds and one resting in each;
    // group B has two, so it is done after the first.
    const inA = (fixture: Fixture) => listed({ ...fixture, group_number: 1 })
    const lobos = { id: 10, team_name: 'Lobos' }
    const osos = { id: 11, team_name: 'Osos' }
    const lobosOsos = listed({
      ...rexHalcones,
      id: 30,
      group_number: 2,
      home_team: lobos,
      away_team: osos,
    })

    const listedRounds = rounds([inA(rexHalcones), lobosOsos, inA(halconesToros), inA(torosRex)])

    expect(
      listedRounds.map(({ number, fixtures, resting }) => [number, fixtures.length, resting]),
    ).toEqual([
      [1, 2, [toros]],
      [2, 1, [rexHalcones.home_team]],
      [3, 1, [rexHalcones.away_team]],
    ])
  })

  it('lists the resting teams group by group', () => {
    const lobos = { id: 10, team_name: 'Lobos' }
    const osos = { id: 11, team_name: 'Osos' }
    const pumas = { id: 12, team_name: 'Pumas' }
    const inB = (id: number, round: number, home: typeof lobos, away: typeof lobos) =>
      listed({ ...rexHalcones, id, round, group_number: 2, home_team: home, away_team: away })
    const inA = (fixture: Fixture) => listed({ ...fixture, group_number: 1 })

    const [first] = rounds([
      // Group B's match comes first in the list: the resting ones still go by group.
      inB(30, 1, lobos, osos),
      inA(rexHalcones),
      inA(halconesToros),
      inA(torosRex),
      inB(31, 2, osos, pumas),
      inB(32, 3, pumas, lobos),
    ])

    expect(first!.resting).toEqual([toros, pumas])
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

    expect(await saved()).toEqual([sameRound, { ...rexHalcones, ...set }])
  })

  it('takes whether the change moved the match from the API’s answer', async () => {
    const was = { match_date: '2027-01-16', match_time: null, field_name: null }
    const answered = { ...rexHalcones, ...set, moved_at: '2027-01-10T15:00:00.000000Z' }
    await writeCache(KEY, [rexHalcones, halconesToros])

    await updateSavedData(move(), { success: true, data: { ...answered, moved_from: was } })

    expect(await saved()).toEqual([{ ...answered, moved_from: was }, halconesToros])

    // Put back where it was: the notice goes with the answer too.
    await updateSavedData(move(rexHalcones, was), {
      success: true,
      data: { ...rexHalcones, moved_at: null, moved_from: null, postponed_at: null },
    })

    expect(await saved()).toEqual([
      { ...rexHalcones, moved_at: null, moved_from: null, postponed_at: null },
      halconesToros,
    ])
  })

  it.each([
    ['another match', { ...halconesToros, moved_at: 'x', moved_from: moved }],
    ['a match that does not say', { ...rexHalcones }],
    ['a move without where it was', { ...rexHalcones, moved_at: 'x', moved_from: null }],
    ['a move from nowhere readable', { ...rexHalcones, moved_at: 'x', moved_from: { a: 1 } }],
    ['something else', 'no'],
  ])('keeps the change alone when the API answers with %s', async (_case, data) => {
    await writeCache(KEY, [rexHalcones])

    await updateSavedData(move(), { success: true, data })

    expect(await saved()).toEqual([{ ...rexHalcones, ...set }])
  })

  it('takes when a match was postponed from the API’s answer', async () => {
    const answered = {
      ...rexHalcones,
      moved_at: null,
      moved_from: null,
      postponed_at: '2027-01-10T15:00:07.000000Z',
    }
    await writeCache(KEY, [rexHalcones, halconesToros])

    await updateSavedData(postpone(), { success: true, data: answered })

    expect(await saved()).toEqual([answered, halconesToros])

    // Given a new day: the answer says it moved, and that it isn't postponed.
    const was = { match_date: '2027-01-16', match_time: null, field_name: null }
    const back = { ...answered, ...set, moved_at: '2027-01-12T09:00:00.000000Z', moved_from: was }

    await updateSavedData(move(), { success: true, data: back })

    expect(await saved()).toEqual([back, halconesToros])
  })

  it.each([
    ['nothing', undefined],
    ['another match', { ...halconesToros, postponed_at: 'x' }],
    ['a match that does not say', { ...rexHalcones }],
    ['something unreadable', { ...rexHalcones, postponed_at: 7 }],
  ])('keeps a postponement as the device has it when the API answers with %s', async (_c, data) => {
    const change = { ...postpone(), createdAt: Date.UTC(2027, 0, 10, 15) }
    await writeCache(KEY, [rexHalcones])

    await updateSavedData(change, { success: true, data })

    expect(await saved()).toEqual([{ ...rexHalcones, postponed_at: '2027-01-10T15:00:00.000Z' }])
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

describe('a match that was moved', () => {
  const TODAY = '2027-01-10'
  const was: FixtureFields = {
    match_date: '2027-01-16',
    match_time: '18:30',
    field_name: 'Cancha 2',
  }
  /** Team Rex vs. Halcones, moved to these from Saturday the 16th at 18:30 on Cancha 2. */
  const movedTo = (fields: Partial<Fixture>, from: FixtureFields = was): Fixture => ({
    ...rexHalcones,
    ...was,
    ...fields,
    moved_at: '2027-01-10T15:00:00.000000Z',
    moved_from: from,
  })

  it.each<[string, Partial<Fixture>, string]>([
    ['its day', { match_date: '2027-01-17' }, 'Cambió de día'],
    ['its time', { match_time: '20:00' }, 'Cambió de hora'],
    ['its field', { field_name: 'Cancha 1' }, 'Cambió de cancha'],
    ['two of them', { match_date: '2027-01-17', match_time: '20:00' }, 'Cambió de día y hora'],
    [
      'all three',
      { match_date: '2027-01-17', match_time: '20:00', field_name: 'Cancha 1' },
      'Cambió de día, hora y cancha',
    ],
    ['a time no longer known', { match_time: null }, 'Cambió de hora'],
  ])('says what changed when it is %s', (_case, now, summary) => {
    expect(moveOf(movedTo(now), TODAY)).toEqual({
      summary,
      before: 'sábado, 16 de enero · 18:30 · Cancha 2',
    })
  })

  it('reads in one line where matches are listed', () => {
    expect(moveNotice(movedTo({ match_date: '2027-01-17' }), TODAY)).toBe(
      'Cambió de día. Antes: sábado, 16 de enero · 18:30 · Cancha 2',
    )
  })

  it('leaves out a time or field it got later, having none before', () => {
    const bare = { match_date: '2027-01-16', match_time: null, field_name: null }

    expect(moveOf(movedTo({ match_date: '2027-01-17', match_time: '18:30' }, bare), TODAY)).toEqual(
      { summary: 'Cambió de día', before: 'sábado, 16 de enero' },
    )
  })

  it.each<[string, Fixture]>([
    ['never moved', rexHalcones],
    ['comes from a copy saved before the API told', { ...rexHalcones, moved_at: undefined }],
    ['has no place it moved from', { ...movedTo({ match_date: '2027-01-17' }), moved_from: null }],
    ['was played', movedTo({ match_date: '2027-01-17', home_score: 2, away_score: 1 })],
    ['was to be played on a day that passed', movedTo({ match_date: '2027-01-09' })],
    ['is where it was', movedTo({})],
  ])('has nothing to tell of a match that %s', (_case, fixture) => {
    expect(moveOf(fixture, TODAY)).toBeNull()
    expect(moveNotice(fixture, TODAY)).toBeNull()
  })

  it('is still news on the day of the match', () => {
    expect(moveOf(movedTo({ match_date: '2027-01-17' }), '2027-01-17')).not.toBeNull()
    expect(moveOf(movedTo({ match_date: '2027-01-17' }), '2027-01-18')).toBeNull()
  })

  it('goes by today when no day is given', () => {
    expect(moveOf(movedTo({ match_date: '2099-01-17' }))).not.toBeNull()
    expect(moveNotice(movedTo({ match_date: '2020-01-17' }))).toBeNull()
  })
})

describe('a match that was postponed', () => {
  const TODAY = '2027-01-10'
  /** Team Rex vs. Halcones, which was going to be played on Saturday the 16th at 18:30 on Cancha 2. */
  const waiting: Fixture = {
    ...rexHalcones,
    match_time: '18:30',
    field_name: 'Cancha 2',
    moved_at: null,
    moved_from: null,
    postponed_at: '2027-01-10T15:00:00.000000Z',
  }

  it('is one the API says so of', () => {
    expect(isPostponed(waiting)).toBe(true)
    expect(isPostponed({ ...waiting, postponed_at: null })).toBe(false)
    // A copy saved before the API told.
    expect(isPostponed(rexHalcones)).toBe(false)
  })

  it('has no day to go by, though it keeps the one it had', () => {
    expect(whenAndWhere(waiting)).toBe('Por reprogramar')
    expect(whenAndWhere({ ...waiting, postponed_at: null })).toBe(
      'sábado, 16 de enero · 18:30 · Cancha 2',
    )
  })

  it('tells its teams, with when it was going to be played', () => {
    expect(moveOf(waiting, TODAY)).toEqual({
      summary: 'Pospuesto',
      before: 'sábado, 16 de enero · 18:30 · Cancha 2',
    })
    expect(moveNotice(waiting, TODAY)).toBe(
      'Pospuesto. Antes: sábado, 16 de enero · 18:30 · Cancha 2',
    )
  })

  it('is news whenever its day was, until it is played', () => {
    expect(moveNotice(waiting, '2027-06-01')).toBe(
      'Pospuesto. Antes: sábado, 16 de enero · 18:30 · Cancha 2',
    )
    expect(moveOf({ ...waiting, home_score: 2, away_score: 1 }, TODAY)).toBeNull()
  })

  it('says it is postponed, not where it had been moved from before that', () => {
    const was = { match_date: '2027-01-09', match_time: '18:30', field_name: 'Cancha 2' }
    const movedFirst = { ...waiting, moved_at: '2027-01-05T15:00:00.000000Z', moved_from: was }

    expect(moveOf(movedFirst, TODAY)?.summary).toBe('Pospuesto')
    expect(moveOf(movedFirst, TODAY)?.before).toBe('sábado, 16 de enero · 18:30 · Cancha 2')
  })

  it('takes no result until it has a day again', () => {
    const lock = (fixture: Fixture) =>
      resultLock(fixture, scheduleWithPendingChanges([fixture], [], 11), SOCCER)

    expect(lock(waiting)).toBe(
      'El partido está pospuesto. Reprográmalo antes de registrar su resultado.',
    )
    expect(lock({ ...waiting, postponed_at: null })).toBeNull()
    // One that somehow has a result can have it corrected.
    expect(lock({ ...waiting, home_score: 2, away_score: 1 })).toBeNull()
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
  const create = (teams = 4) => queued(createPlayoffs(torneoApertura, plan(teams)))
  const undo = () => queued(deletePlayoffs(torneoApertura))
  const after = (fixtures: Fixture[], entries: OutboxEntry[] = []) =>
    scheduleWithPendingChanges(fixtures, entries, 11)
  const ids = (fixtures: Fixture[] | undefined) => fixtures?.map(({ id }) => id)

  it('are created with a number of teams, and deleted', () => {
    expect(createPlayoffs(torneoApertura, plan(8))).toEqual({
      method: 'POST',
      path: '/tournaments/11/playoffs',
      body: { teams: 8, legs: 1, final_legs: 1, third_place: false },
      label: 'Crear la liguilla del torneo Apertura 2027',
    })
    expect(
      createPlayoffs(torneoApertura, plan(4, { legs: 2, finalLegs: 2, thirdPlace: true })).body,
    ).toEqual({ teams: 4, legs: 2, final_legs: 2, third_place: true })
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
      hasPlayoffs(after(regular, [queued(createPlayoffs({ ...torneoApertura, id: 1 }, plan(2)))])),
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
    const { stage, bracket_position, leg, home_penalties, away_penalties, ...old } = rexHalcones
    expect([stage, bracket_position, leg, home_penalties, away_penalties]).toEqual([
      1,
      null,
      0,
      null,
      null,
    ])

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

  describe('with ties of two matches', () => {
    // Pumas vs. Rex and then Rex vs. Pumas: the better team is at home last.
    const leg = (id: number, number: number, home: number | null, away: number | null) =>
      playoff(id, 4, 1, {
        leg: number,
        home_team: number === 1 ? pumas : rex,
        away_team: number === 1 ? rex : pumas,
        match_date: number === 1 ? '2027-02-27' : '2027-03-06',
        home_score: home,
        away_score: away,
      })
    const [ida, vuelta] = [leg(41, 1, null, null), leg(42, 2, null, null)]
    const record = (fixture: Fixture, home: number, away: number) =>
      queued(recordResult(fixture, { home_score: home, away_score: away }, SOCCER))
    const lockOf = (fixture: Fixture, fixtures: Fixture[], entries: OutboxEntry[] = []) =>
      resultLock(fixture, after(fixtures, entries), SOCCER)

    it('name each match', () => {
      expect([legName(ida), legName(vuelta), legName(final), legName({})]).toEqual([
        'Ida',
        'Vuelta',
        null,
        null,
      ])
      expect(matchName(ida)).toBe('Semifinales, ida')
      expect(matchName(vuelta)).toBe('Semifinales, vuelta')
      expect(matchName(final)).toBe('Final')
      expect(matchName(rexHalcones)).toBe('Jornada 1')
      // One saved before the API said which match of its tie it is.
      const { leg: number, ...old } = final
      expect([number, matchName(old)]).toEqual([0, 'Final'])
    })

    it('are won by whoever scores more over both', () => {
      // Pumas win 2–0 at home and lose 3–0 away.
      const legs = [leg(41, 1, 2, 0), leg(42, 2, 3, 0)]

      expect(tieOutcome(legs)).toEqual({
        home: 3,
        away: 2,
        winner: rex,
        loser: pumas,
        onPenalties: false,
      })
      expect(aggregateSummary(legs[1]!, legs)).toBe('Global: 3 – 2. Gana Team Rex.')
      // Only the second leg tells it.
      expect(aggregateSummary(legs[0]!, legs)).toBeNull()
      expect(aggregateSummary(first, [first])).toBeNull()
    })

    it('have no winner until both have a result', () => {
      expect(tieOutcome([])).toBeNull()
      expect(tieOutcome([leg(41, 1, 2, 0), vuelta])).toBeNull()
      expect(aggregateSummary(vuelta, [leg(41, 1, 2, 0), vuelta])).toBeNull()
    })

    it('go to the penalties of the second when they are level over both', () => {
      // 1–0 and 2–1: two each.
      const second = { ...leg(42, 2, 2, 1), home_penalties: 3, away_penalties: 5 }
      const legs = [leg(41, 1, 1, 0), second]

      expect(tieOutcome(legs)).toMatchObject({ home: 2, away: 2, winner: pumas, onPenalties: true })
      expect(fixtureTitle(second)).toBe('Team Rex 2 (3) – (5) 1 Pumas')
      expect(aggregateSummary(second, legs)).toBe('Global: 2 – 2. Gana Pumas en penales.')
      // Nothing tells them apart, which the API doesn't let happen.
      expect(aggregateSummary(legs[0]!, legs)).toBeNull()
      expect(aggregateSummary(leg(42, 2, 2, 1), [legs[0]!, leg(42, 2, 2, 1)])).toBe(
        'Global: 2 – 2.',
      )
    })

    it('are lost by the team that misses the second when they are level', () => {
      const missed = { ...leg(42, 2, 3, 0), no_show_team_id: pumas.id }
      const legs = [leg(41, 1, 3, 0), missed]

      expect(tieOutcome(legs)).toMatchObject({ home: 3, away: 3, winner: rex, onPenalties: false })
      expect(
        tieOutcome([leg(41, 1, 3, 0), { ...leg(42, 2, 0, 3), no_show_team_id: rex.id }]),
      ).toMatchObject({ home: 0, away: 6, winner: pumas })
    })

    it('are decided by the second, which knows its first', () => {
      const legs = [ida, vuelta]

      expect(firstLegOf(vuelta, legs)).toEqual(ida)
      expect(firstLegOf(ida, legs)).toBeUndefined()
      expect(firstLegOf(final, [...legs, final])).toBeUndefined()
      expect([ida, vuelta, final, rexHalcones].map(decidesTie)).toEqual([false, true, true, false])
    })

    it('take the first result first, and then hold it', () => {
      expect(lockOf(ida, [ida, vuelta])).toBeNull()
      expect(lockOf(vuelta, [ida, vuelta])).toBe(
        'Registra primero el resultado del partido de ida.',
      )
      // Recorded on this device, and not sent yet.
      expect(lockOf(vuelta, [ida, vuelta], [record(ida, 1, 1)])).toBeNull()

      const played = [leg(41, 1, 1, 1), leg(42, 2, 1, 0)]
      expect(lockOf(played[0]!, played)).toBe(
        'El partido de vuelta ya tiene resultado. Quítalo para poder cambiar el de ida.',
      )
      expect(lockOf(played[1]!, [...played, second, final])).toBeNull()
      expect(lockOf(played[1]!, [...played, second, finished])).toContain('El siguiente partido')
      expect(lockOf(played[0]!, [...played, second, finished])).toContain('partido de vuelta')
    })

    it('leave out the next match when another team wins over both', () => {
      // Rex are through, 3–2, and play Halcones.
      const played = [leg(41, 1, 2, 0), leg(42, 2, 3, 0), second, final]
      const left = (entry: OutboxEntry) => ids(after(played, [entry]).fixtures)

      expect(left(record(played[1]!, 4, 0))).toEqual([32, 41, 42, 33])
      expect(left(record(played[1]!, 1, 0))).toEqual([32, 41, 42])
      expect(left(queued(clearResult(played[1]!)))).toEqual([32, 41, 42])
    })

    it('have a champion over both matches of the final', () => {
      const finals = (home: number | null, away: number | null) => [
        playoff(51, 5, 1, {
          leg: 1,
          home_team: halcones,
          away_team: rex,
          home_score: 1,
          away_score: 0,
        }),
        playoff(52, 5, 1, { leg: 2, home_score: home, away_score: away }),
      ]

      expect(champion(finals(null, null))).toBeUndefined()
      expect(champion(finals(2, 0))).toEqual(rex)
      expect(champion(finals(1, 1))).toEqual(halcones)
      // Whatever order they are listed in.
      expect(champion(finals(2, 0).reverse())).toEqual(rex)
    })
  })

  describe('with a match for third place', () => {
    // Pumas and Toros lost the semifinals. It is listed before the final.
    const third: Fixture = playoff(34, 6, 1, { round: 5, home_team: pumas, away_team: toros })
    const thirdPlayed: Fixture = { ...third, home_score: 2, away_score: 1 }
    const last: Fixture = { ...final, round: 6 }
    const lockOf = (fixture: Fixture, fixtures: Fixture[]) =>
      resultLock(fixture, after(fixtures), SOCCER)

    it('list it by name, before the final', () => {
      const listedRounds = rounds(after([...regular, first, second, third, last]).fixtures)

      expect(listedRounds.slice(0, 3).map(({ name }) => name)).toEqual([
        'Semifinales',
        'Tercer lugar',
        'Final',
      ])
      expect(matchName(third)).toBe('Tercer lugar')
      expect(decidesTie(third)).toBe(true)
    })

    it('keep the semifinals as they are once it has a result', () => {
      const played = [first, second, thirdPlayed, last]

      expect(lockOf(first, [first, second, third, last])).toBeNull()
      expect(lockOf(first, played)).toBe(
        'El partido por el tercer lugar ya tiene resultado. Quítalo para poder cambiar este.',
      )
      expect(lockOf(second, played)).toContain('tercer lugar')
      // Nothing comes after it or the final.
      expect(
        lockOf(thirdPlayed, [
          first,
          second,
          thirdPlayed,
          { ...last, home_score: 1, away_score: 0 },
        ]),
      ).toBeNull()
      expect(lockOf({ ...last, home_score: 1, away_score: 0 }, played)).toBeNull()
    })

    it('leave it out when another team loses its semifinal', () => {
      const correct = (home: number, away: number) =>
        queued(recordResult(first, { home_score: home, away_score: away }, SOCCER))
      const left = (entry: OutboxEntry) =>
        ids(after([first, second, third, last], [entry]).fixtures)

      expect(left(correct(5, 0))).toEqual([31, 32, 34, 33])
      // Rex would play it instead of Pumas, and Pumas the final.
      expect(left(correct(0, 1))).toEqual([31, 32])
      expect(left(queued(clearResult(second)))).toEqual([31, 32])
    })

    it('leave it alone when the final changes, and out of who is champion', () => {
      const result = queued(recordResult(last, { home_score: 0, away_score: 1 }, SOCCER))
      const { fixtures } = after([first, second, thirdPlayed, last], [result])

      expect(ids(fixtures)).toEqual([31, 32, 34, 33])
      expect(champion(fixtures)).toEqual(halcones)
      expect(champion([first, second, thirdPlayed, last])).toBeUndefined()
    })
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

    expect(createPlayoffs(football, plan(4)).label).toBe(
      'Crear la postemporada del torneo Apertura 2027',
    )
    expect(deletePlayoffs(football).label).toBe('Eliminar la postemporada del torneo Apertura 2027')
    expect(createPlayoffs({ id: 11, tournament_name: 'Apertura 2027' }, plan(4)).label).toBe(
      'Crear la liguilla del torneo Apertura 2027',
    )
    expect(resultLock(schedule.fixtures[0]!, schedule, AMERICAN_FOOTBALL)).toBe(
      'El torneo ya tiene postemporada. Elimínala para poder cambiar los resultados de las jornadas.',
    )
    expect(resultLock(schedule.fixtures[0]!, schedule, undefined)).toContain('ya tiene liguilla')
  })
})
