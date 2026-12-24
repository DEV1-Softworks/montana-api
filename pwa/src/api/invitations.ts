import { updateCache } from '@/lib/cache'
import type { OutboxEntry } from '@/lib/db'
import { READ_TIMEOUT_MS, request } from '@/lib/http'
import type { NewChange } from '@/lib/outbox'
import { isRecord } from '@/lib/records'
import type { PublicUser } from './profile'
import {
  byName,
  invitationsPath,
  invitedPlayer,
  PLAYER_TEAMS_KEY,
  playerName,
  type Team,
} from './teams'

/**
 * A captain's invitation to play on their team, waiting for the player's
 * answer: nobody joins a team without accepting. There is one at most for
 * each player on each team, so it is known by the two of them.
 */
export interface TeamInvitation {
  team_id: number
  user_id: number
  /** Names only, as teammates see each other. */
  user: PublicUser
}

/** The saved invitations of a team that haven't been answered (see TeamView). */
export function teamInvitationsKey(teamId: number): string {
  return `team-invitations:${teamId}`
}

/** The team's invitations still waiting for an answer. Only its captain may ask. */
export async function fetchTeamInvitations(
  token: string,
  teamId: number,
): Promise<TeamInvitation[]> {
  const response = await request<{ data: TeamInvitation[] }>(invitationsPath(teamId), {
    token,
    timeoutMs: READ_TIMEOUT_MS,
  })

  return response.data
}

/**
 * The change that takes an invitation back, for the outbox. Only the
 * captain may send it. One that was already answered is not an error for
 * the API: there is just nothing left to take back.
 */
export function cancelInvitation(
  teamId: number,
  invitation: Pick<TeamInvitation, 'user_id' | 'user'>,
  teamName?: string,
): NewChange {
  const player = playerName(invitation)

  return {
    method: 'DELETE',
    path: `${invitationsPath(teamId)}/${invitation.user_id}`,
    label: `Cancelar la invitación de ${player} ${teamName ? `a ${teamName}` : 'al equipo'}`,
  }
}

/** The invitation an outbox change takes back, if it is one. */
function cancelledInvitation(entry: OutboxEntry): { team_id: number; user_id: number } | null {
  const path = /^\/teams\/(\d+)\/invitations\/(\d+)$/.exec(entry.path)

  return path && entry.method === 'DELETE'
    ? { team_id: Number(path[1]), user_id: Number(path[2]) }
    : null
}

export interface ListedInvitation {
  invitation: TeamInvitation
  /** Made on this device; the API doesn't have it yet. */
  pending: boolean
}

/**
 * The team's unanswered invitations as they will be once the changes
 * waiting in the outbox are sent, applied in the order they were made:
 * new ones join (marked pending) and the ones taken back leave. So a
 * change shows at once, signal or not.
 */
export function invitationsWithPendingChanges(
  saved: TeamInvitation[],
  entries: OutboxEntry[],
  teamId: number,
): ListedInvitation[] {
  const listed = new Map<number, ListedInvitation>(
    saved.map((invitation) => [invitation.user_id, { invitation, pending: false }]),
  )

  for (const entry of entries) {
    const cancelled = cancelledInvitation(entry)
    const invited = invitedPlayer(entry)

    if (cancelled?.team_id === teamId) {
      listed.delete(cancelled.user_id)
    } else if (invited?.team_id === teamId && !invited.self && !listed.has(invited.user_id)) {
      const { team_id, user_id, user } = invited

      listed.set(user_id, { invitation: { team_id, user_id, user }, pending: true })
    }
  }

  return [...listed.values()]
}

/** Whether the API answered an invitation with one that waits for an answer. */
function wasInvited(response: unknown): boolean {
  return isRecord(response) && isRecord(response.data)
}

/**
 * Make the saved invitations of a team match a change the API accepted
 * (see updateSavedData): one it sent joins them, so the team keeps showing
 * it after the change leaves the outbox, even without signal, and one it
 * took back leaves. Someone who already played on the team got no
 * invitation, so nothing is saved for them.
 */
export async function updateSavedInvitations(entry: OutboxEntry, response: unknown): Promise<void> {
  const cancelled = cancelledInvitation(entry)

  if (cancelled) {
    await updateCache<TeamInvitation[]>(teamInvitationsKey(cancelled.team_id), (invitations) =>
      invitations.filter((invitation) => invitation.user_id !== cancelled.user_id),
    )

    return
  }

  const invited = invitedPlayer(entry)

  if (invited && !invited.self && wasInvited(response)) {
    const { team_id, user_id, user } = invited

    await updateCache<TeamInvitation[]>(teamInvitationsKey(team_id), (invitations) =>
      invitations.some((invitation) => invitation.user_id === user_id)
        ? invitations
        : [...invitations, { team_id, user_id, user }],
    )
  }
}

// --- The invitations the signed-in user has to answer ---

/** An invitation as the invited player sees it: which team, and who captains it. */
export interface MyInvitation {
  team_id: number
  team: Pick<Team, 'id' | 'team_name' | 'sport' | 'branch'>
  /** Null when the API can't say who captains the team. */
  captain: PublicUser | null
}

/** Where the invitations the user has to answer are saved on the device. */
export const MY_INVITATIONS_KEY = 'my-invitations'

/** The invitations the signed-in user has to answer, the newest first. */
export async function fetchMyInvitations(token: string): Promise<MyInvitation[]> {
  const response = await request<{ data: MyInvitation[] }>('/user/invitations', {
    token,
    timeoutMs: READ_TIMEOUT_MS,
  })

  return response.data
}

/**
 * Accepts a team's invitation: the user plays on it from then on. It goes
 * straight to the API and needs a connection, since the captain may have
 * taken the invitation back. Returns the team.
 */
export async function acceptInvitation(token: string, teamId: number): Promise<Team> {
  const response = await request<{ data: Team }>(`/user/invitations/${teamId}`, {
    method: 'PUT',
    token,
  })

  return response.data
}

/** Turns a team's invitation down. The captain is not told. */
export async function declineInvitation(token: string, teamId: number): Promise<void> {
  await request(`/user/invitations/${teamId}`, { method: 'DELETE', token })
}

/** Take an answered invitation, or one that is gone, off the saved ones. */
export async function forgetMyInvitation(teamId: number): Promise<void> {
  await updateCache<MyInvitation[]>(MY_INVITATIONS_KEY, (invitations) =>
    invitations.filter((invitation) => invitation.team_id !== teamId),
  )
}

/**
 * Once the API has put the user on a team they accepted, the team joins
 * their saved list of the ones they play on, so it shows at once, and its
 * invitation leaves the saved ones.
 */
export async function rememberAcceptedInvitation(team: Team): Promise<void> {
  await forgetMyInvitation(team.id)
  await updateCache<Team[]>(PLAYER_TEAMS_KEY, (teams) =>
    teams.some((each) => each.id === team.id) ? teams : byName([...teams, team]),
  )
}
