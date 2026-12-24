import { readCache, removeCache, updateCache, writeCache } from '@/lib/cache'
import type { OutboxEntry } from '@/lib/db'
import { ApiError, request } from '@/lib/http'
import type { NewChange } from '@/lib/outbox'
import { isRecord } from '@/lib/records'
import { CURRENT_USER_KEY, type CurrentUser, type PlayerNames, type PublicUser } from './profile'

export const CREATE_TEAM_PATH = '/teams'
export const DROP_PLAYER_PATH = '/teams/members/drop'

export interface Team {
  id: number
  team_name: string
  /** A code from sports. Missing from copies saved before the API sent it, when all were soccer. */
  sport?: number
  /**
   * A code from branches, or null in a team that never said its own: the
   * ones made before there were branches. Missing from copies saved before
   * the API sent it.
   */
  branch?: number | null
  /**
   * The group it is in, from 1, in the tournament whose list of teams it
   * came in (see tournamentTeams). Null while it has none; missing
   * anywhere else.
   */
  group_number?: number | null
  team_logo: string | null
  /** "2023-08-19" or "2023-08-19 00:00:00", depending on the database. */
  foundation_date: string
  brochure: string | null
  /**
   * What the address of its calendar ends in (see teamCalendar), or null
   * while the calendar is off. Only its captain and its players are told:
   * missing for anyone else, in lists of teams, and in copies saved before
   * teams had a calendar.
   */
  calendar_token?: string | null
}

/**
 * A player on a team, known by their user id: a user plays on a team at
 * most once. The API shares only their names with teammates.
 */
export interface TeamMember {
  team_id: number
  user_id: number
  user: PublicUser
}

/** Where the teams the user captains are saved on the device. */
export const MY_TEAMS_KEY = 'teams'

/** The teams the signed-in user captains. */
export async function fetchMyTeams(token: string): Promise<Team[]> {
  const response = await request<{ data: Team[] }>('/teams', { token })

  return response.data
}

/** Where the teams the user plays on are saved on the device. */
export const PLAYER_TEAMS_KEY = 'player-teams'

/** The teams the signed-in user plays on, by name. */
export async function fetchPlayerTeams(token: string): Promise<Team[]> {
  const response = await request<{ data: Team[] }>('/user/teams', { token })

  return response.data
}

/** Where a team is saved on the device (see TeamView). */
export function teamCacheKey(teamId: number): string {
  return `team:${teamId}`
}

/** One team, or null when it doesn't exist (or was deleted). */
export async function fetchTeam(token: string, teamId: number): Promise<Team | null> {
  try {
    const response = await request<{ data: Team }>(`/teams/${teamId}`, { token })

    return response.data
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      return null
    }

    throw error
  }
}

/**
 * The team's players. Only its captain and its own players may see them:
 * anyone else gets a 403 with the API's explanation.
 */
export async function fetchTeamMembers(token: string, teamId: number): Promise<TeamMember[]> {
  const response = await request<{ members: TeamMember[] }>(`/teams/${teamId}/members`, {
    token,
  })

  return response.members
}

/**
 * Hands a team over to one of its players, who captains it from then on;
 * the API answers with the team. Only its captain may. It goes straight to
 * the API and needs a connection: only the new captain could undo it, so it
 * is never left waiting to happen later.
 */
export async function handOverTeam(token: string, teamId: number, userId: number): Promise<Team> {
  const response = await request<{ data: Team }>(`/teams/${teamId}/captain`, {
    method: 'PUT',
    token,
    body: { user_id: userId },
  })

  return response.data
}

/**
 * Take a team the user handed over off the saved list of the ones they
 * captain, so this device stops treating them as its captain at once. If
 * they play on it, it stays among the teams they play on. If they don't, its
 * saved players go too: only its captain and its players get to see them.
 */
export async function forgetHandedOverTeam(teamId: number): Promise<void> {
  await updateCache<Team[]>(MY_TEAMS_KEY, (teams) => teams.filter((team) => team.id !== teamId))

  const userId = await signedInUserId()
  const players = (await readCache<TeamMember[]>(rosterCacheKey(teamId)))?.data ?? []

  if (!players.some((player) => player.user_id === userId)) {
    await removeCache(rosterCacheKey(teamId))
  }
}

/** "Ana López" from the profile, or the account name when there is no profile. */
export function playerName(member: { user: PlayerNames }): string {
  const fullName = [member.user.first_name, member.user.last_name]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(' ')

  return fullName || member.user.name
}

/** The saved roster of a team (see TeamView). */
export function rosterCacheKey(teamId: number): string {
  return `team-members:${teamId}`
}

/** Where a team's captain invites players, and reads who hasn't answered. */
export function invitationsPath(teamId: number): string {
  return `/teams/${teamId}/invitations`
}

/**
 * The change that invites someone found by email (see lookUpUser) to play
 * on a team, for the outbox: they join once they accept. Their names stay
 * with the change on the device, so the team can show them before it is
 * sent. Only the captain may send it.
 *
 * A captain who invites themselves (`self`) joins at once: the API takes
 * their asking as their answer.
 */
export function invitePlayer(
  teamId: number,
  user: PublicUser,
  teamName?: string,
  self = false,
): NewChange {
  const player = playerName({ user })
  // A plain copy of just the names: IndexedDB can't store a reactive proxy,
  // and nothing else about the player needs keeping.
  const { id, name, first_name: firstName, last_name: lastName } = user
  return {
    method: 'POST',
    path: invitationsPath(teamId),
    body: { user_id: id },
    details: { user: { id, name, first_name: firstName, last_name: lastName }, self },
    label: self
      ? `Jugar en ${teamName ?? 'el equipo'}`
      : `Invitar a ${player} ${teamName ? `a ${teamName}` : 'al equipo'}`,
  }
}

/**
 * The change that drops a player from a team, for the outbox. Only the
 * captain may send it; the API refuses anyone else.
 */
export function dropPlayer(teamId: number, member: TeamMember, teamName?: string): NewChange {
  const player = playerName(member)

  return {
    method: 'POST',
    path: DROP_PLAYER_PATH,
    body: { team_id: teamId, user_id: member.user_id },
    label: teamName ? `Quitar a ${player} de ${teamName}` : `Quitar a ${player} del equipo`,
  }
}

/**
 * The change that takes the signed-in user off a team, for the outbox. It
 * is the same request as dropping a player, with their own id: the API
 * lets any player leave.
 */
export function leaveTeam(teamId: number, userId: number, teamName?: string): NewChange {
  return {
    method: 'POST',
    path: DROP_PLAYER_PATH,
    body: { team_id: teamId, user_id: userId },
    label: teamName ? `Salir de ${teamName}` : 'Salir del equipo',
  }
}

/** What a captain fills in to create or change a team. */
export interface TeamFields {
  team_name: string
  /** A code from sports. */
  sport: number
  /** A code from branches. Left out, the API keeps the one the team has, or leaves a new one without. */
  branch?: number
  /** A calendar date, "2026-12-05". */
  foundation_date: string
}

/** A plain copy of just the fields: IndexedDB can't store a reactive proxy. */
function plain(team: TeamFields): TeamFields {
  return {
    team_name: team.team_name,
    sport: team.sport,
    ...(team.branch !== undefined && { branch: team.branch }),
    foundation_date: team.foundation_date,
  }
}

/**
 * The change that creates a team captained by the signed-in user, for the
 * outbox. The API answers with the new team (see rememberCreatedTeam).
 */
export function createTeam(team: TeamFields): NewChange {
  return {
    method: 'POST',
    path: CREATE_TEAM_PATH,
    body: plain(team),
    label: `Crear el equipo ${team.team_name}`,
  }
}

/**
 * The change that replaces a team's name, sport, branch and foundation date, for
 * the outbox. Only the captain may send it. The API keeps what it isn't sent,
 * such as the logo.
 */
export function updateTeam(teamId: number, team: TeamFields): NewChange {
  return {
    method: 'PUT',
    path: `/teams/${teamId}`,
    body: plain(team),
    label: `Guardar el equipo ${team.team_name}`,
  }
}

/** The change that deletes a team, for the outbox. Only the captain may send it. */
export function deleteTeam(teamId: number, teamName: string): NewChange {
  return {
    method: 'DELETE',
    path: `/teams/${teamId}`,
    label: `Eliminar el equipo ${teamName}`,
  }
}

/** The team fields an outbox change sends, if it sends them. */
function teamFields(entry: OutboxEntry): TeamFields | null {
  const body = entry.body

  return isRecord(body) &&
    typeof body.team_name === 'string' &&
    typeof body.sport === 'number' &&
    typeof body.foundation_date === 'string'
    ? plain({
        team_name: body.team_name,
        sport: body.sport,
        // Changes queued before there were branches don't say.
        ...(typeof body.branch === 'number' && { branch: body.branch }),
        foundation_date: body.foundation_date,
      })
    : null
}

export interface TeamBeingCreated extends TeamFields {
  /** The queued change's id: the team has none until the API creates it. */
  key: string
}

function isCreateTeam(entry: OutboxEntry): boolean {
  return entry.method === 'POST' && entry.path === CREATE_TEAM_PATH
}

/** The teams these outbox changes create, in the order they were made. */
export function teamsBeingCreated(entries: OutboxEntry[]): TeamBeingCreated[] {
  return entries.flatMap((entry) => {
    const fields = isCreateTeam(entry) ? teamFields(entry) : null

    return fields ? [{ key: entry.id, ...fields }] : []
  })
}

/** What an outbox change does to a team that exists: new fields, or null to delete it. */
function teamChange(entry: OutboxEntry): { teamId: number; fields: TeamFields | null } | null {
  const path = /^\/teams\/(\d+)$/.exec(entry.path)

  if (!path) {
    return null
  }

  const teamId = Number(path[1])

  if (entry.method === 'DELETE') {
    return { teamId, fields: null }
  }

  const fields = entry.method === 'PUT' ? teamFields(entry) : null

  return fields && { teamId, fields }
}

export interface ListedTeam extends Team {
  /** Changed on this device; the API doesn't have the change yet. */
  pending: boolean
}

/**
 * These teams as they will be once the changes waiting in the outbox are
 * sent, applied in the order they were made: changed ones show their new
 * fields (marked pending) and deleted ones leave. So a change shows at
 * once, signal or not.
 */
export function teamsWithPendingChanges(teams: Team[], entries: OutboxEntry[]): ListedTeam[] {
  const listed = new Map<number, ListedTeam>(
    teams.map((team) => [team.id, { ...team, pending: false }]),
  )

  for (const entry of entries) {
    const change = teamChange(entry)
    const current = change && listed.get(change.teamId)

    if (current && change.fields) {
      listed.set(current.id, { ...current, ...change.fields, pending: true })
    } else if (current) {
      listed.delete(current.id)
    }
  }

  return [...listed.values()]
}

interface MemberBody {
  team_id: number
  user_id: number
}

/** The team and user an outbox change to `path` is about, if it is one. */
function memberBody(entry: OutboxEntry, path: string): MemberBody | null {
  if (entry.path !== path || typeof entry.body !== 'object' || entry.body === null) {
    return null
  }

  const { team_id: teamId, user_id: userId } = entry.body as Partial<MemberBody>

  return typeof teamId === 'number' && typeof userId === 'number'
    ? { team_id: teamId, user_id: userId }
    : null
}

function isPublicUser(value: unknown): value is PublicUser {
  if (typeof value !== 'object' || value === null) {
    return false
  }

  const user = value as Partial<Record<keyof PublicUser, unknown>>
  const isName = (part: unknown) => part === null || typeof part === 'string'

  return (
    typeof user.id === 'number' &&
    typeof user.name === 'string' &&
    isName(user.first_name) &&
    isName(user.last_name)
  )
}

export interface InvitedPlayer extends TeamMember {
  /** The captain inviting themselves: they join without an invitation. */
  self: boolean
}

/** The player an outbox change invites to a team, if it is one. */
export function invitedPlayer(entry: OutboxEntry): InvitedPlayer | null {
  const path = /^\/teams\/(\d+)\/invitations$/.exec(entry.path)

  if (!path || entry.method !== 'POST' || !isRecord(entry.body) || !isRecord(entry.details)) {
    return null
  }

  const { user, self } = entry.details

  return isPublicUser(user) && user.id === entry.body.user_id
    ? { team_id: Number(path[1]), user_id: user.id, user, self: self === true }
    : null
}

/** The captain an outbox change puts on their own team, if it is one. */
function addedPlayer(entry: OutboxEntry): TeamMember | null {
  const invited = invitedPlayer(entry)

  return invited?.self
    ? { team_id: invited.team_id, user_id: invited.user_id, user: invited.user }
    : null
}

/** The players these outbox changes drop from the team (by user id). */
export function droppedPlayers(entries: OutboxEntry[], teamId: number): Set<number> {
  const players = new Set<number>()

  for (const entry of entries) {
    const body = memberBody(entry, DROP_PLAYER_PATH)

    if (body?.team_id === teamId) {
      players.add(body.user_id)
    }
  }

  return players
}

export interface RosterPlayer {
  member: TeamMember
  /** Added on this device; the API doesn't have it yet. */
  pending: boolean
}

/**
 * The team's players as they will be once the changes waiting in the
 * outbox are sent, applied in the order they were made: a captain adding
 * themselves joins (marked pending) and dropped players leave. So a change
 * shows at once, signal or not. Anyone else who is invited only joins once
 * they accept (see invitationsWithPendingChanges).
 */
export function rosterWithPendingChanges(
  roster: TeamMember[],
  entries: OutboxEntry[],
  teamId: number,
): RosterPlayer[] {
  const players = new Map<number, RosterPlayer>(
    roster.map((member) => [member.user_id, { member, pending: false }]),
  )

  for (const entry of entries) {
    const dropped = memberBody(entry, DROP_PLAYER_PATH)
    const added = addedPlayer(entry)

    if (dropped?.team_id === teamId) {
      players.delete(dropped.user_id)
    } else if (added?.team_id === teamId && !players.has(added.user_id)) {
      players.set(added.user_id, { member: added, pending: true })
    }
  }

  return [...players.values()]
}

async function signedInUserId(): Promise<number | undefined> {
  return (await readCache<CurrentUser>(CURRENT_USER_KEY))?.data.id
}

/**
 * Once the API has dropped a player, take them off the saved roster too, so
 * the team shows without them even before its next refresh, or without
 * signal. When the player was the signed-in user (they left), the team also
 * leaves their saved list of teams. Other changes are left alone.
 */
export async function forgetDroppedPlayer(entry: OutboxEntry): Promise<void> {
  const body = memberBody(entry, DROP_PLAYER_PATH)

  if (!body) {
    return
  }

  await updateCache<TeamMember[]>(rosterCacheKey(body.team_id), (players) =>
    players.filter((player) => player.user_id !== body.user_id),
  )

  if ((await signedInUserId()) === body.user_id) {
    await updateCache<Team[]>(PLAYER_TEAMS_KEY, (teams) =>
      teams.filter((team) => team.id !== body.team_id),
    )
  }
}

const collator = new Intl.Collator('es-MX', { sensitivity: 'base' })

/** Teams in the order GET /user/teams lists them. */
export function byName(teams: Team[]): Team[] {
  return [...teams].sort((a, b) => collator.compare(a.team_name, b.team_name))
}

/**
 * Once the API has put a captain on their own team, put them on the saved
 * roster too, so the team keeps showing them after the change leaves the
 * outbox, even without signal, and the team joins their saved list of the
 * ones they play on. Other changes are left alone.
 */
export async function rememberAddedPlayer(entry: OutboxEntry): Promise<void> {
  const player = addedPlayer(entry)

  if (!player) {
    return
  }

  await updateCache<TeamMember[]>(rosterCacheKey(player.team_id), (players) =>
    players.some((each) => each.user_id === player.user_id) ? players : [...players, player],
  )

  const team = (await readCache<Team | null>(teamCacheKey(player.team_id)))?.data

  if (team && (await signedInUserId()) === player.user_id) {
    await updateCache<Team[]>(PLAYER_TEAMS_KEY, (teams) =>
      teams.some((each) => each.id === team.id) ? teams : byName([...teams, team]),
    )
  }
}

function isTeam(value: unknown): value is Team {
  return (
    isRecord(value) &&
    typeof value.id === 'number' &&
    typeof value.team_name === 'string' &&
    typeof value.foundation_date === 'string'
  )
}

/**
 * Once the API has created a team, add it to the user's saved teams, so it
 * shows (and opens) at once, even without signal. Its page starts saved
 * too: the team as the API sent it, with no players yet. Other changes are
 * left alone, and so is an answer without the team (an older API's): the
 * list catches up on its next refresh.
 */
export async function rememberCreatedTeam(entry: OutboxEntry, response: unknown): Promise<void> {
  const team = isRecord(response) ? response.data : undefined

  if (!isCreateTeam(entry) || !isTeam(team)) {
    return
  }

  await updateCache<Team[]>(MY_TEAMS_KEY, (teams) =>
    teams.some((each) => each.id === team.id) ? teams : [...teams, team],
  )
  await writeCache(teamCacheKey(team.id), team)
  await writeCache<TeamMember[]>(rosterCacheKey(team.id), [])
}

/**
 * Once the API has changed or deleted a team, do the same everywhere it is
 * saved: the teams the user captains, the ones they play on (a captain may
 * also play) and its own page. A deleted team's players are forgotten too.
 * Other changes are left alone.
 */
export async function updateSavedTeam(entry: OutboxEntry): Promise<void> {
  const change = teamChange(entry)

  if (!change) {
    return
  }

  const { teamId, fields } = change

  if (!fields) {
    const without = (teams: Team[]) => teams.filter((team) => team.id !== teamId)

    await updateCache<Team[]>(MY_TEAMS_KEY, without)
    await updateCache<Team[]>(PLAYER_TEAMS_KEY, without)
    await updateCache<Team | null>(teamCacheKey(teamId), () => null)
    await updateCache<TeamMember[]>(rosterCacheKey(teamId), () => [])

    return
  }

  const changed = (teams: Team[]) =>
    teams.map((team) => (team.id === teamId ? { ...team, ...fields } : team))

  await updateCache<Team[]>(MY_TEAMS_KEY, changed)
  await updateCache<Team[]>(PLAYER_TEAMS_KEY, (teams) => byName(changed(teams)))
  await updateCache<Team | null>(teamCacheKey(teamId), (team) => team && { ...team, ...fields })
}

/** Make the saved teams match a change the API accepted (see updateSavedData). */
export async function updateSavedTeams(entry: OutboxEntry, response: unknown): Promise<void> {
  await rememberCreatedTeam(entry, response)
  await updateSavedTeam(entry)
  await forgetDroppedPlayer(entry)
  await rememberAddedPlayer(entry)
}
