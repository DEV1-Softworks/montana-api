import { describe, expect, it } from 'vitest'
import { anaOnRex, betoOnRex, teamRex } from '@/__tests__/api'
import { jsonResponse, mockFetch, sentHeaders } from '@/__tests__/helpers'
import { readCache, writeCache } from '@/lib/cache'
import type { OutboxEntry } from '@/lib/db'
import { ApiError } from '@/lib/http'
import {
  acceptInvitation,
  cancelInvitation,
  declineInvitation,
  fetchMyInvitations,
  fetchTeamInvitations,
  forgetMyInvitation,
  invitationsWithPendingChanges,
  MY_INVITATIONS_KEY,
  rememberAcceptedInvitation,
  teamInvitationsKey,
  updateSavedInvitations,
  type MyInvitation,
  type TeamInvitation,
} from '../invitations'
import type { PublicUser } from '../profile'
import { updateSavedData } from '../saved'
import { dropPlayer, invitePlayer } from '../teams'

const dani: PublicUser = { id: 4, name: 'dani', first_name: 'Daniela', last_name: 'Soto' }
const daniInvited: TeamInvitation = { team_id: 7, user_id: 4, user: dani }
const betoInvited: TeamInvitation = { team_id: 7, user_id: 2, user: betoOnRex.user }

/** How the outbox stores a change. */
function queued(change: Pick<OutboxEntry, 'path'> & Partial<OutboxEntry>): OutboxEntry {
  return {
    method: 'POST',
    label: 'Cambio',
    id: 'x',
    idempotencyKey: 'k',
    createdAt: 1,
    attempts: 0,
    status: 'pending',
    ...change,
  }
}

/** How the API answers an invitation it sent. */
const sent = { success: true, message: 'Invitación enviada.', data: { id: 3, ...daniInvited } }

describe('a team’s invitations', () => {
  it('reads the ones that are not answered, as the signed-in captain', async () => {
    const fetchMock = mockFetch(() => jsonResponse(200, { success: true, data: [daniInvited] }))

    await expect(fetchTeamInvitations('1|abc', 7)).resolves.toEqual([daniInvited])

    expect(String(fetchMock.mock.calls[0]![0])).toMatch(/\/teams\/7\/invitations$/)
    expect(sentHeaders(fetchMock).Authorization).toBe('Bearer 1|abc')
  })

  it('describes taking one back for the outbox', () => {
    expect(cancelInvitation(7, daniInvited, 'Team Rex')).toEqual({
      method: 'DELETE',
      path: '/teams/7/invitations/4',
      label: 'Cancelar la invitación de Daniela Soto a Team Rex',
    })
    expect(cancelInvitation(7, betoInvited).label).toBe(
      'Cancelar la invitación de beto99 al equipo',
    )
  })

  it('shows them as they will be once queued changes are sent, in order', () => {
    expect(invitationsWithPendingChanges([betoInvited], [], 7)).toEqual([
      { invitation: betoInvited, pending: false },
    ])

    // Dani is invited and Beto's is taken back; other teams' don't count,
    // and neither does the captain adding herself, nor a player dropped.
    expect(
      invitationsWithPendingChanges(
        [betoInvited],
        [
          queued(invitePlayer(7, dani)),
          queued(cancelInvitation(7, betoInvited)),
          queued(invitePlayer(8, betoOnRex.user)),
          queued(cancelInvitation(8, daniInvited)),
          queued(invitePlayer(7, anaOnRex.user, 'Team Rex', true)),
          queued(dropPlayer(7, anaOnRex)),
        ],
        7,
      ),
    ).toEqual([{ invitation: daniInvited, pending: true }])

    // Invited then taken back: gone. Taken back then invited again: waiting to be sent.
    expect(
      invitationsWithPendingChanges(
        [betoInvited],
        [
          queued(invitePlayer(7, dani)),
          queued(cancelInvitation(7, daniInvited)),
          queued(cancelInvitation(7, betoInvited)),
          queued(invitePlayer(7, betoOnRex.user)),
        ],
        7,
      ),
    ).toEqual([{ invitation: betoInvited, pending: true }])

    // Inviting someone who is already invited changes nothing.
    expect(
      invitationsWithPendingChanges([betoInvited], [queued(invitePlayer(7, betoOnRex.user))], 7),
    ).toEqual([{ invitation: betoInvited, pending: false }])
  })

  it('saves an invitation once the API sends it, and forgets one it took back', async () => {
    const saved = await writeCache(teamInvitationsKey(7), [betoInvited])

    await updateSavedInvitations(queued(invitePlayer(7, dani)), sent)
    // Sent twice (a retry the API replayed): still listed once.
    await updateSavedInvitations(queued(invitePlayer(7, dani)), sent)
    await expect(readCache(teamInvitationsKey(7))).resolves.toEqual({
      key: 'team-invitations:7',
      data: [betoInvited, daniInvited],
      storedAt: saved.storedAt,
    })

    await updateSavedInvitations(queued(cancelInvitation(7, betoInvited)), { success: true })
    await expect(readCache(teamInvitationsKey(7))).resolves.toMatchObject({ data: [daniInvited] })
  })

  it('saves nothing for someone who already played, a captain adding themselves or other changes', async () => {
    await writeCache(teamInvitationsKey(7), [betoInvited])
    const none = { success: true, message: 'Ya juega en el equipo.', data: null }

    await updateSavedInvitations(queued(invitePlayer(7, dani)), none)
    await updateSavedInvitations(queued(invitePlayer(7, dani)), 'OK')
    await updateSavedInvitations(queued(invitePlayer(7, anaOnRex.user, 'Team Rex', true)), sent)
    await updateSavedInvitations(queued(dropPlayer(7, betoOnRex)), sent)
    await updateSavedInvitations(queued({ path: '/teams/7/invitations/2', method: 'PUT' }), sent)

    await expect(readCache(teamInvitationsKey(7))).resolves.toMatchObject({ data: [betoInvited] })
  })

  it('is part of what the app saves after each change it sends', async () => {
    await writeCache(teamInvitationsKey(7), [])

    await updateSavedData(queued(invitePlayer(7, dani)), sent)

    await expect(readCache(teamInvitationsKey(7))).resolves.toMatchObject({ data: [daniInvited] })
  })
})

describe('the invitations a player has to answer', () => {
  const fromRex: MyInvitation = {
    team_id: 7,
    team: { id: 7, team_name: 'Team Rex', sport: 1 },
    captain: anaOnRex.user,
  }
  const fromHalcones: MyInvitation = {
    team_id: 8,
    team: { id: 8, team_name: 'Halcones', sport: 2 },
    captain: null,
  }

  it('reads them as the signed-in user', async () => {
    const fetchMock = mockFetch(() => jsonResponse(200, { success: true, data: [fromRex] }))

    await expect(fetchMyInvitations('1|abc')).resolves.toEqual([fromRex])

    expect(String(fetchMock.mock.calls[0]![0])).toMatch(/\/user\/invitations$/)
    expect(sentHeaders(fetchMock).Authorization).toBe('Bearer 1|abc')
  })

  it('accepts one and returns its team', async () => {
    const fetchMock = mockFetch(() => jsonResponse(200, { success: true, data: teamRex }))

    await expect(acceptInvitation('1|abc', 7)).resolves.toEqual(teamRex)

    const [url, init] = fetchMock.mock.calls[0]!
    expect(String(url)).toMatch(/\/user\/invitations\/7$/)
    expect(init?.method).toBe('PUT')
    expect(sentHeaders(fetchMock).Authorization).toBe('Bearer 1|abc')
    // An answer is given once, with a connection: it is not a change that waits.
    expect(sentHeaders(fetchMock)['Idempotency-Key']).toBeUndefined()
  })

  it('turns one down', async () => {
    const fetchMock = mockFetch(() => jsonResponse(200, { success: true }))

    await declineInvitation('1|abc', 8)

    const [url, init] = fetchMock.mock.calls[0]!
    expect(String(url)).toMatch(/\/user\/invitations\/8$/)
    expect(init?.method).toBe('DELETE')
  })

  it('passes on what the API refuses', async () => {
    mockFetch(() => jsonResponse(404, { success: false, message: 'Ya no está disponible.' }))

    await expect(acceptInvitation('1|abc', 7)).rejects.toBeInstanceOf(ApiError)
  })

  it('forgets one that was answered or is gone', async () => {
    await writeCache(MY_INVITATIONS_KEY, [fromRex, fromHalcones])

    await forgetMyInvitation(7)
    await forgetMyInvitation(99)

    await expect(readCache(MY_INVITATIONS_KEY)).resolves.toMatchObject({ data: [fromHalcones] })
  })

  it('lists the team among the ones the user plays on once they accept', async () => {
    const aguilas = { ...teamRex, id: 9, team_name: 'Águilas' }
    const zorros = { ...teamRex, id: 10, team_name: 'Zorros' }
    await writeCache(MY_INVITATIONS_KEY, [fromRex, fromHalcones])
    await writeCache('player-teams', [aguilas, zorros])

    await rememberAcceptedInvitation(teamRex)
    // Accepted on two phones: still listed once.
    await rememberAcceptedInvitation(teamRex)

    await expect(readCache('player-teams')).resolves.toMatchObject({
      data: [aguilas, teamRex, zorros],
    })
    await expect(readCache(MY_INVITATIONS_KEY)).resolves.toMatchObject({ data: [fromHalcones] })
  })
})
