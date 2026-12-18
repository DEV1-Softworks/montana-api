import { updateCache } from '@/lib/cache'
import type { OutboxEntry } from '@/lib/db'
import type { NewChange } from '@/lib/outbox'
import { isRecord } from '@/lib/records'
import { leagueTournamentsKey, type Tournament } from './leagues'
import { SOCCER } from './sports'

/**
 * What a league's responsible user fills in to create or change a
 * tournament. Only they may: the API refuses anyone else.
 */
export interface TournamentFields {
  tournament_name: string
  /** A code from sports. */
  sport: number
  description: string
  /** An `https://` link to the rules. */
  rules_url: string
  /** A calendar date, "2027-01-16". */
  start_date: string
  /** A code from tournamentFormats. */
  format: number
}

/** A plain copy of just the fields: IndexedDB can't store a reactive proxy. */
function plain(fields: TournamentFields): TournamentFields {
  return {
    tournament_name: fields.tournament_name,
    sport: fields.sport,
    description: fields.description,
    rules_url: fields.rules_url,
    start_date: fields.start_date,
    format: fields.format,
  }
}

/**
 * The change that creates a tournament in a league, for the outbox. The API
 * answers with the new tournament (see updateSavedTournaments).
 */
export function createTournament(leagueId: number, fields: TournamentFields): NewChange {
  return {
    method: 'POST',
    path: `/leagues/${leagueId}/tournaments`,
    body: plain(fields),
    label: `Crear el torneo ${fields.tournament_name}`,
  }
}

/**
 * The change that replaces a tournament's fields, for the outbox. Its
 * league stays with the change on the device: the address only names the
 * tournament, and its league is where it is saved.
 */
export function updateTournament(
  tournament: Pick<Tournament, 'id' | 'league_id'>,
  fields: TournamentFields,
): NewChange {
  return {
    method: 'PUT',
    path: `/tournaments/${tournament.id}`,
    body: plain(fields),
    details: { league_id: tournament.league_id },
    label: `Guardar el torneo ${fields.tournament_name}`,
  }
}

/** The change that deletes a tournament, for the outbox. */
export function deleteTournament(
  tournament: Pick<Tournament, 'id' | 'league_id' | 'tournament_name'>,
): NewChange {
  return {
    method: 'DELETE',
    path: `/tournaments/${tournament.id}`,
    details: { league_id: tournament.league_id },
    label: `Eliminar el torneo ${tournament.tournament_name}`,
  }
}

function isFields(value: unknown): value is TournamentFields {
  return (
    isRecord(value) &&
    typeof value.tournament_name === 'string' &&
    typeof value.sport === 'number' &&
    typeof value.description === 'string' &&
    typeof value.rules_url === 'string' &&
    typeof value.start_date === 'string' &&
    typeof value.format === 'number'
  )
}

type TournamentChange =
  | { kind: 'create'; leagueId: number; fields: TournamentFields }
  | { kind: 'update'; leagueId: number; tournamentId: number; fields: TournamentFields }
  | { kind: 'delete'; leagueId: number; tournamentId: number }

/** What an outbox change does to a league's tournaments, if it is about one. */
function tournamentChange(entry: OutboxEntry): TournamentChange | null {
  const created =
    entry.method === 'POST' ? /^\/leagues\/(\d+)\/tournaments$/.exec(entry.path) : null

  if (created) {
    return isFields(entry.body)
      ? { kind: 'create', leagueId: Number(created[1]), fields: plain(entry.body) }
      : null
  }

  const changed = /^\/tournaments\/(\d+)$/.exec(entry.path)
  const leagueId = isRecord(entry.details) ? entry.details.league_id : undefined

  if (!changed || typeof leagueId !== 'number') {
    return null
  }

  const tournamentId = Number(changed[1])

  if (entry.method === 'DELETE') {
    return { kind: 'delete', leagueId, tournamentId }
  }

  return entry.method === 'PUT' && isFields(entry.body)
    ? { kind: 'update', leagueId, tournamentId, fields: plain(entry.body) }
    : null
}

export interface ListedTournament extends Omit<Tournament, 'id' | 'league_id' | 'sport'> {
  sport: number
  /** Unique in a list: the tournament's id, or its queued change's while it has none. */
  key: string
  /** Missing until the API creates the tournament. */
  id?: number
  /** Created or changed on this device; the API doesn't have it yet. */
  pending: boolean
}

/**
 * A league's tournaments as they will be once the changes waiting in the
 * outbox are sent, applied in the order they were made: new ones join and
 * changed ones show their new fields (both marked pending), and deleted
 * ones leave. So a change shows at once, signal or not.
 */
export function tournamentsWithPendingChanges(
  saved: Tournament[],
  entries: OutboxEntry[],
  leagueId: number,
): ListedTournament[] {
  const listed = new Map<string, ListedTournament>(
    saved.map((tournament) => [
      String(tournament.id),
      {
        key: String(tournament.id),
        id: tournament.id,
        tournament_name: tournament.tournament_name,
        sport: tournament.sport ?? SOCCER,
        description: tournament.description,
        rules_url: tournament.rules_url,
        // Missing from copies saved before the API sent them.
        start_date: tournament.start_date ?? null,
        format: tournament.format ?? null,
        pending: false,
      },
    ]),
  )

  for (const entry of entries) {
    const change = tournamentChange(entry)

    if (change?.leagueId !== leagueId) {
      continue
    }

    if (change.kind === 'create') {
      listed.set(entry.id, { ...change.fields, key: entry.id, pending: true })
    } else if (change.kind === 'delete') {
      listed.delete(String(change.tournamentId))
    } else {
      const current = listed.get(String(change.tournamentId))

      if (current) {
        listed.set(current.key, { ...current, ...change.fields, pending: true })
      }
    }
  }

  return [...listed.values()]
}

function isTournament(value: unknown): value is Tournament {
  return (
    isFields(value) &&
    isRecord(value) &&
    typeof value.id === 'number' &&
    typeof value.league_id === 'number'
  )
}

/**
 * Make a league's saved tournaments match a change the API accepted (see
 * updateSavedData), so it keeps showing after the change leaves the outbox,
 * even without signal: a created tournament joins as the API answered it, a
 * changed one takes its new fields and a deleted one leaves. Other changes
 * are left alone, and so is a creation the API answered without the
 * tournament (an older API's): the list catches up on its next refresh.
 */
export async function updateSavedTournaments(entry: OutboxEntry, response: unknown): Promise<void> {
  const change = tournamentChange(entry)

  if (!change) {
    return
  }

  const key = leagueTournamentsKey(change.leagueId)

  if (change.kind === 'create') {
    const created = isRecord(response) ? response.data : undefined

    if (isTournament(created)) {
      await updateCache<Tournament[]>(key, (tournaments) =>
        tournaments.some((each) => each.id === created.id)
          ? tournaments
          : [...tournaments, created],
      )
    }
  } else if (change.kind === 'delete') {
    await updateCache<Tournament[]>(key, (tournaments) =>
      tournaments.filter((each) => each.id !== change.tournamentId),
    )
  } else {
    await updateCache<Tournament[]>(key, (tournaments) =>
      tournaments.map((each) =>
        each.id === change.tournamentId ? { ...each, ...change.fields } : each,
      ),
    )
  }
}
