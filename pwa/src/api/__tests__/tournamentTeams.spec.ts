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
  lookUpTeams,
  removeTeamFromTournament,
  tournamentTeamsWithPendingChanges,
} from '../tournamentTeams'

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

describe('tournament team changes for the outbox', () => {
  it('adds a team, sending only its id', () => {
    expect(addTeamToTournament(torneoApertura, teamRex)).toEqual({
      method: 'POST',
      path: '/tournaments/11/teams',
      body: { team_id: 7 },
      details: { team: teamRex },
      label: 'Agregar a Team Rex al torneo Apertura 2027',
    })
  })

  it('keeps the team’s sport, soccer when it was saved before the API sent it', () => {
    const { sport, ...old } = teamRex
    expect(sport).toBe(1)

    expect(addTeamToTournament(torneoApertura, { ...teamRex, sport: 2 }).details).toEqual({
      team: { ...teamRex, sport: 2 },
    })
    expect(addTeamToTournament(torneoApertura, old).details).toEqual({ team: teamRex })
  })

  it('removes a team, with nothing to send but its address', () => {
    expect(removeTeamFromTournament(torneoApertura, teamRex)).toEqual({
      method: 'DELETE',
      path: '/tournaments/11/teams/7',
      label: 'Quitar a Team Rex del torneo Apertura 2027',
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
    ).toEqual([{ ...teamRex, pending: true }])
  })

  it('does not mark a team that was already in', () => {
    expect(tournamentTeamsWithPendingChanges([teamRex], [add(teamRex)], 11)).toEqual([
      { ...teamRex, pending: false },
    ])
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

    expect(await saved()).toEqual([aguilas, zorros])
  })

  it('lets go of a removed team', async () => {
    await writeCache('tournament-teams:11', [teamRex, zorros])

    await updateSavedData(remove(teamRex), { success: true })

    expect(await saved()).toEqual([zorros])
  })

  it('leaves them alone for any other change, and saves nothing new', async () => {
    await updateSavedData(add(teamRex), { success: true })
    expect(await saved()).toBeUndefined()

    await writeCache('tournament-teams:11', [teamRex])
    await updateSavedData(queued(deleteTournament(torneoApertura)), { success: true })
    expect(await saved()).toEqual([teamRex])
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
