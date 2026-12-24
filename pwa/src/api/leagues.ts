import { updateCache } from '@/lib/cache'
import type { OutboxEntry } from '@/lib/db'
import { request } from '@/lib/http'
import type { NewChange } from '@/lib/outbox'
import { isRecord } from '@/lib/records'

export const CREATE_LEAGUE_PATH = '/leagues'

/**
 * What someone fills in to create or change a league. Whoever creates it is
 * responsible for it, and only they may change or delete it.
 */
export interface LeagueFields {
  league_name: string
  address: string
  latitude: string
  longitude: string
  /**
   * The time zone its matches' times are in: a value from timezones.
   * Missing from leagues saved, and from changes made, before the API had
   * it: those are in the usual one (see DEFAULT_TIMEZONE).
   */
  timezone?: string
}

export interface League extends LeagueFields {
  id: number
  /** The only user who may change the league and its tournaments. */
  responsible_user_id: number
}

export interface Tournament {
  id: number
  league_id: number
  tournament_name: string
  /** A code from sports. Missing from copies saved before the API sent it, when all were soccer. */
  sport?: number
  /**
   * A code from branches, or null in a tournament that never said its own:
   * the ones made before there were branches. Missing from copies saved
   * before the API sent it.
   */
  branch?: number | null
  description: string
  rules_url: string
  /** A calendar date, "2027-01-16". Null in tournaments made before it was asked for. */
  start_date: string | null
  /** A code from tournamentFormats. Null in tournaments made before it was asked for. */
  format: number | null
  /**
   * How many groups its teams are shared out in (see groups): one when
   * every team plays every other. Missing from copies saved before the
   * API sent it, when all had one.
   */
  group_count?: number
  /**
   * What its public link ends in (see publicTournament), or null while it
   * isn't shared. Missing from copies saved before tournaments could be.
   */
  public_token?: string | null
  /**
   * How many yellow cards suspend a player for a match (see suspensions),
   * or null when they never do, which is all a sport without cards has.
   * Missing from copies saved before the API told.
   */
  yellow_card_limit?: number | null
  /**
   * Whether its public link names the players who are suspended. It does
   * unless its league's responsible user says otherwise, so a copy saved
   * before the API told is one that does.
   */
  public_suspensions?: boolean
}

/** Where the leagues are saved on the device. */
export const LEAGUES_KEY = 'leagues'

export async function fetchLeagues(token: string): Promise<League[]> {
  const response = await request<{ data: League[] }>('/leagues', { token })

  return response.data
}

/** Where a league's tournaments are saved on the device (see LeagueView). */
export function leagueTournamentsKey(leagueId: number): string {
  return `league-tournaments:${leagueId}`
}

export async function fetchLeagueTournaments(
  token: string,
  leagueId: number,
): Promise<Tournament[]> {
  const response = await request<{ data: Tournament[] }>(`/leagues/${leagueId}/tournaments`, {
    token,
  })

  return response.data
}

/** A plain copy of just the fields: IndexedDB can't store a reactive proxy. */
function plain(fields: LeagueFields): LeagueFields {
  return {
    league_name: fields.league_name,
    address: fields.address,
    latitude: fields.latitude,
    longitude: fields.longitude,
    // Left out when it isn't known, so the API keeps the one the league has.
    ...(fields.timezone === undefined ? {} : { timezone: fields.timezone }),
  }
}

/**
 * The change that creates a league the signed-in user is responsible for,
 * for the outbox. The API answers with the new league (see
 * updateSavedLeagues).
 */
export function createLeague(fields: LeagueFields): NewChange {
  return {
    method: 'POST',
    path: CREATE_LEAGUE_PATH,
    body: plain(fields),
    label: `Crear la liga ${fields.league_name}`,
  }
}

/** The change that replaces a league's fields, for the outbox. */
export function updateLeague(leagueId: number, fields: LeagueFields): NewChange {
  return {
    method: 'PUT',
    path: `/leagues/${leagueId}`,
    body: plain(fields),
    label: `Guardar la liga ${fields.league_name}`,
  }
}

/** The change that deletes a league, for the outbox. */
export function deleteLeague(leagueId: number, leagueName: string): NewChange {
  return {
    method: 'DELETE',
    path: `/leagues/${leagueId}`,
    label: `Eliminar la liga ${leagueName}`,
  }
}

function isFields(value: unknown): value is LeagueFields {
  return (
    isRecord(value) &&
    typeof value.league_name === 'string' &&
    typeof value.address === 'string' &&
    typeof value.latitude === 'string' &&
    typeof value.longitude === 'string' &&
    (value.timezone === undefined || typeof value.timezone === 'string')
  )
}

type LeagueChange =
  | { kind: 'create'; fields: LeagueFields }
  | { kind: 'update'; leagueId: number; fields: LeagueFields }
  | { kind: 'delete'; leagueId: number }

/** What an outbox change does to the leagues, if it is about one. */
function leagueChange(entry: OutboxEntry): LeagueChange | null {
  if (entry.method === 'POST' && entry.path === CREATE_LEAGUE_PATH) {
    return isFields(entry.body) ? { kind: 'create', fields: plain(entry.body) } : null
  }

  const changed = /^\/leagues\/(\d+)$/.exec(entry.path)

  if (!changed) {
    return null
  }

  const leagueId = Number(changed[1])

  if (entry.method === 'DELETE') {
    return { kind: 'delete', leagueId }
  }

  return entry.method === 'PUT' && isFields(entry.body)
    ? { kind: 'update', leagueId, fields: plain(entry.body) }
    : null
}

export interface ListedLeague extends LeagueFields {
  /** Unique in a list: the league's id, or its queued change's while it has none. */
  key: string
  /** Missing until the API creates the league. */
  id?: number
  /** Missing until the API creates the league. */
  responsible_user_id?: number
  /** Created or changed on this device; the API doesn't have it yet. */
  pending: boolean
}

/**
 * The leagues as they will be once the changes waiting in the outbox are
 * sent, applied in the order they were made: new ones join and changed ones
 * show their new fields (both marked pending), and deleted ones leave. So a
 * change shows at once, signal or not.
 */
export function leaguesWithPendingChanges(saved: League[], entries: OutboxEntry[]): ListedLeague[] {
  const listed = new Map<string, ListedLeague>(
    saved.map((league) => [
      String(league.id),
      {
        ...plain(league),
        key: String(league.id),
        id: league.id,
        responsible_user_id: league.responsible_user_id,
        pending: false,
      },
    ]),
  )

  for (const entry of entries) {
    const change = leagueChange(entry)

    if (change?.kind === 'create') {
      listed.set(entry.id, { ...change.fields, key: entry.id, pending: true })
    } else if (change?.kind === 'delete') {
      listed.delete(String(change.leagueId))
    } else if (change) {
      const current = listed.get(String(change.leagueId))

      if (current) {
        listed.set(current.key, { ...current, ...change.fields, pending: true })
      }
    }
  }

  return [...listed.values()]
}

function isLeague(value: unknown): value is League {
  return (
    isFields(value) &&
    isRecord(value) &&
    typeof value.id === 'number' &&
    typeof value.responsible_user_id === 'number'
  )
}

/**
 * Make the saved leagues match a change the API accepted (see
 * updateSavedData), so it keeps showing after the change leaves the outbox,
 * even without signal: a created league joins as the API answered it, a
 * changed one takes its new fields and a deleted one leaves. Other changes
 * are left alone, and so is a creation the API answered without the league
 * (an older API's): the list catches up on its next refresh.
 */
export async function updateSavedLeagues(entry: OutboxEntry, response: unknown): Promise<void> {
  const change = leagueChange(entry)

  if (change?.kind === 'create') {
    const created = isRecord(response) ? response.data : undefined

    if (isLeague(created)) {
      await updateCache<League[]>(LEAGUES_KEY, (leagues) =>
        leagues.some((each) => each.id === created.id) ? leagues : [...leagues, created],
      )
    }
  } else if (change?.kind === 'delete') {
    await updateCache<League[]>(LEAGUES_KEY, (leagues) =>
      leagues.filter((each) => each.id !== change.leagueId),
    )
  } else if (change) {
    await updateCache<League[]>(LEAGUES_KEY, (leagues) =>
      leagues.map((each) => (each.id === change.leagueId ? { ...each, ...change.fields } : each)),
    )
  }
}
