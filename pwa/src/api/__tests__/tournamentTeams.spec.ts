import { describe, expect, it } from 'vitest'
import { isProxy, reactive } from 'vue'
import { fakeApi, ok, teamRex, torneoApertura } from '@/__tests__/api'
import { jsonResponse, sentHeaders } from '@/__tests__/helpers'
import { readCache, writeCache } from '@/lib/cache'
import type { OutboxEntry } from '@/lib/db'
import type { NewChange } from '@/lib/outbox'
import { updateSavedData } from '../saved'
import type { Team } from '../teams'
import { deleteTournament } from '../tournaments'
import {
  addTeamToTournament,
  drawGroups,
  lookUpTeams,
  moveTeamToGroup,
  rememberDraw,
  removeTeamFromTournament,
  tournamentTeamsWithPendingChanges,
} from '../tournamentTeams'
import { generateFixtures } from '../fixtures'
import { updateTournament } from '../tournaments'

const aguilas: Team = { ...teamRex, id: 8, team_name: 'Águilas' }
const zorros: Team = { ...teamRex, id: 9, team_name: 'Zorros' }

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

const add = (team: Team) => queued(addTeamToTournament(torneoApertura, team))
const remove = (team: Team) => queued(removeTeamFromTournament(torneoApertura, team))
const move = (team: Team, group: number) => queued(moveTeamToGroup(torneoApertura, team, group))

describe('tournament team changes for the outbox', () => {
  it('adds a team, sending only its id', () => {
    expect(addTeamToTournament(torneoApertura, teamRex)).toEqual({
      method: 'POST',
      path: '/tournaments/11/teams',
      body: { team_id: 7 },
      // It gets in without a group.
      details: { team: { ...teamRex, group_number: null } },
      label: 'Agregar a Team Rex al torneo Apertura 2027',
    })
  })

  it('keeps the team’s sport, soccer when it was saved before the API sent it', () => {
    const { sport, ...old } = teamRex
    expect(sport).toBe(1)

    expect(addTeamToTournament(torneoApertura, { ...teamRex, sport: 2 }).details).toEqual({
      team: { ...teamRex, sport: 2, group_number: null },
    })
    expect(addTeamToTournament(torneoApertura, old).details).toEqual({
      team: { ...teamRex, group_number: null },
    })
  })

  it('removes a team, with nothing to send but its address', () => {
    expect(removeTeamFromTournament(torneoApertura, teamRex)).toEqual({
      method: 'DELETE',
      path: '/tournaments/11/teams/7',
      label: 'Quitar a Team Rex del torneo Apertura 2027',
    })
  })

  it('moves a team to a group, named in what it says', () => {
    expect(moveTeamToGroup(torneoApertura, teamRex, 2)).toEqual({
      method: 'PUT',
      path: '/tournaments/11/teams/7/group',
      body: { group_number: 2 },
      label: 'Pasar a Team Rex al Grupo B del torneo Apertura 2027',
    })
  })

  it('keeps the team’s branch, none when it never chose one', () => {
    const { branch, ...old } = teamRex
    expect(branch).toBe(1)

    expect(addTeamToTournament(torneoApertura, { ...teamRex, branch: 2 }).details).toEqual({
      team: { ...teamRex, branch: 2, group_number: null },
    })
    expect(addTeamToTournament(torneoApertura, old).details).toEqual({
      team: { ...teamRex, branch: null, group_number: null },
    })
  })

  it('keeps a plain copy of the team, which IndexedDB can store', () => {
    const { details } = addTeamToTournament(torneoApertura, reactive({ ...teamRex }))

    expect(isProxy((details as { team: Team }).team)).toBe(false)
  })
})

describe('a tournament’s teams with the changes waiting to be sent', () => {
  it('applies them in the order they were made, and lists the teams by name', () => {
    const listed = tournamentTeamsWithPendingChanges(
      [zorros, teamRex],
      [add(aguilas), remove(teamRex)],
      11,
    )

    expect(listed.map(({ team_name: name, pending }) => [name, pending])).toEqual([
      ['Águilas', true],
      ['Zorros', false],
    ])
    expect(tournamentTeamsWithPendingChanges([], [add(teamRex), remove(teamRex)], 11)).toEqual([])
    expect(
      tournamentTeamsWithPendingChanges([teamRex], [remove(teamRex), add(teamRex)], 11),
    ).toEqual([{ ...teamRex, group_number: null, pending: true }])
  })

  it('does not mark a team that was already in', () => {
    expect(tournamentTeamsWithPendingChanges([teamRex], [add(teamRex)], 11)).toEqual([
      { ...teamRex, pending: false },
    ])
  })

  it('shows a moved team in its new group, marked as waiting', () => {
    const inA = { ...teamRex, group_number: 1 }

    expect(tournamentTeamsWithPendingChanges([inA, zorros], [move(inA, 2)], 11)).toEqual([
      { ...inA, group_number: 2, pending: true },
      { ...zorros, pending: false },
    ])
    // The last move is the one that counts, and a team just added can be moved too.
    expect(
      tournamentTeamsWithPendingChanges(
        [inA],
        [move(inA, 2), move(inA, 3), add(aguilas), move(aguilas, 1)],
        11,
      ).map(({ team_name: name, group_number: group }) => [name, group]),
    ).toEqual([
      ['Águilas', 1],
      ['Team Rex', 3],
    ])
  })

  it('moves nobody who is not in the tournament, or with a change it cannot read', () => {
    const unreadable = { ...move(teamRex, 2), body: { group_number: 'B' } }
    const other = { ...move(teamRex, 2), method: 'DELETE' as const }

    expect(
      tournamentTeamsWithPendingChanges(
        [teamRex],
        [move(zorros, 2), remove(aguilas), unreadable, other, { ...unreadable, body: undefined }],
        11,
      ),
    ).toEqual([{ ...teamRex, pending: false }])
  })

  it('ignores other tournaments, other changes and ones it cannot read', () => {
    const unreadable = { ...add(zorros), details: undefined }

    expect(
      tournamentTeamsWithPendingChanges(
        [teamRex],
        [
          queued(addTeamToTournament({ ...torneoApertura, id: 12 }, zorros)),
          queued(removeTeamFromTournament({ ...torneoApertura, id: 12 }, teamRex)),
          queued(deleteTournament(torneoApertura)),
          unreadable,
        ],
        11,
      ),
    ).toEqual([{ ...teamRex, pending: false }])
  })
})

describe('the saved teams once the API accepts a change', () => {
  const saved = async () => (await readCache<Team[]>('tournament-teams:11'))?.data

  it('takes in an added team, by name and only once', async () => {
    await writeCache('tournament-teams:11', [zorros])

    await updateSavedData(add(aguilas), { success: true })
    await updateSavedData(add(aguilas), { success: true })

    expect(await saved()).toEqual([{ ...aguilas, group_number: null }, zorros])
  })

  it('lets go of a removed team', async () => {
    await writeCache('tournament-teams:11', [teamRex, zorros])

    await updateSavedData(remove(teamRex), { success: true })

    expect(await saved()).toEqual([zorros])
  })

  it('puts a moved team in its group', async () => {
    await writeCache('tournament-teams:11', [{ ...teamRex, group_number: 1 }, zorros])

    await updateSavedData(move(teamRex, 2), { success: true })

    expect(await saved()).toEqual([{ ...teamRex, group_number: 2 }, zorros])
  })

  it('takes the groups the teams were drawn into when the matches were made', async () => {
    await writeCache('tournament-teams:11', [
      { ...teamRex, group_number: null },
      { ...aguilas, group_number: 2 },
      zorros,
    ])
    const match = (group: number | null, home: Team, away: Team) => ({
      group_number: group,
      home_team: { id: home.id, team_name: home.team_name },
      away_team: { id: away.id, team_name: away.team_name },
    })

    await updateSavedData(queued(generateFixtures(torneoApertura)), {
      success: true,
      data: [match(1, teamRex, aguilas), 'not a match', { group_number: 2, home_team: null }],
    })

    expect(await saved()).toEqual([
      { ...teamRex, group_number: 1 },
      { ...aguilas, group_number: 1 },
      zorros,
    ])
  })

  it('leaves the groups alone when the matches made have none, or the answer says nothing', async () => {
    const teams = [{ ...teamRex, group_number: null }, zorros]
    await writeCache('tournament-teams:11', teams)

    await updateSavedData(queued(generateFixtures(torneoApertura)), {
      success: true,
      data: [{ group_number: null, home_team: { id: 7 }, away_team: { id: 9 } }],
    })
    await updateSavedData(queued(generateFixtures(torneoApertura)), { success: true })
    await updateSavedData(queued(generateFixtures(torneoApertura)), undefined)

    expect(await saved()).toEqual(teams)
  })

  it('takes the teams out of the groups a tournament no longer has', async () => {
    const teams = [
      { ...teamRex, group_number: 1 },
      { ...aguilas, group_number: 3 },
      { ...zorros, group_number: 2 },
    ]
    const withGroups = (count: number) =>
      queued(
        updateTournament(torneoApertura, {
          tournament_name: torneoApertura.tournament_name,
          sport: 1,
          description: torneoApertura.description,
          rules_url: torneoApertura.rules_url,
          start_date: '2027-01-16',
          format: 1,
          group_count: count,
        }),
      )

    await writeCache('tournament-teams:11', teams)
    await updateSavedData(withGroups(2), { success: true })
    expect((await saved())!.map((team) => team.group_number)).toEqual([1, null, 2])

    await updateSavedData(withGroups(1), { success: true })
    expect((await saved())!.map((team) => team.group_number)).toEqual([null, null, null])
  })

  it('leaves them alone for any other change, and saves nothing new', async () => {
    await updateSavedData(add(teamRex), { success: true })
    expect(await saved()).toBeUndefined()

    await writeCache('tournament-teams:11', [teamRex])
    await updateSavedData(queued(deleteTournament(torneoApertura)), { success: true })
    expect(await saved()).toEqual([teamRex])
  })
})

describe('drawing a tournament’s groups', () => {
  it('asks the API, which draws, and answers the teams with their groups', async () => {
    const drawn = [
      { ...teamRex, group_number: 2 },
      { ...zorros, group_number: 1 },
    ]
    const fetchMock = fakeApi({ '/tournaments/11/groups': () => ok(drawn) })

    expect(await drawGroups('1|abc', 11)).toEqual(drawn)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]![1]!.method).toBe('PUT')
    expect(sentHeaders(fetchMock).Authorization).toBe('Bearer 1|abc')
  })

  it('passes on what the API refuses', async () => {
    const message = 'El torneo ya tiene partidos. Elimínalos para poder cambiar los grupos.'
    fakeApi({ '/tournaments/11/groups': () => jsonResponse(409, { success: false, message }) })

    await expect(drawGroups('1|abc', 11)).rejects.toMatchObject({
      status: 409,
      body: { success: false, message },
    })
  })

  it('is kept on the device, in place of the teams saved before', async () => {
    const drawn = [{ ...teamRex, group_number: 2 }]
    await writeCache('tournament-teams:11', [teamRex, zorros])

    await rememberDraw(11, drawn)

    expect((await readCache<Team[]>('tournament-teams:11'))?.data).toEqual(drawn)
  })
})

describe('looking up a captain’s teams', () => {
  it('sends the email in the body', async () => {
    const fetchMock = fakeApi({ '/teams/lookup': () => ok([teamRex]) })

    expect(await lookUpTeams('1|abc', 'beto@example.com')).toEqual([teamRex])
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({
      method: 'POST',
      body: JSON.stringify({ email: 'beto@example.com' }),
    })
    expect(sentHeaders(fetchMock).Authorization).toBe('Bearer 1|abc')
  })

  it('answers null when nobody has the email, and passes on other problems', async () => {
    fakeApi()
    expect(await lookUpTeams('1|abc', 'nadie@example.com')).toBeNull()

    fakeApi({ '/teams/lookup': () => jsonResponse(429, {}) })
    await expect(lookUpTeams('1|abc', 'nadie@example.com')).rejects.toMatchObject({ status: 429 })
  })
})
