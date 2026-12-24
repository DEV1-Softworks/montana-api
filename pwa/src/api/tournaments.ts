import { updateCache } from '@/lib/cache'
import type { OutboxEntry } from '@/lib/db'
import type { NewChange } from '@/lib/outbox'
import { isRecord } from '@/lib/records'
import { leagueTournamentsKey, type Tournament } from './leagues'
import { SOCCER, sportRules } from './sports'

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
  /**
   * A code from branches. Left out, the API keeps the one the tournament
   * has, or leaves a new one without.
   */
  branch?: number
  /**
   * How many groups it is played in (see groups). Left out, the API keeps
   * what the tournament has, or gives a new one a single group.
   */
  group_count?: number
  /**
   * How many yellow cards suspend a player, or null for none (see
   * suspensions). Only said for a sport with cards: left out, the API
   * keeps the one the tournament has, or gives a new one the usual.
   */
  yellow_card_limit?: number | null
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
    ...(fields.branch !== undefined && { branch: fields.branch }),
    ...(fields.group_count !== undefined && { group_count: fields.group_count }),
    ...(fields.yellow_card_limit !== undefined && { yellow_card_limit: fields.yellow_card_limit }),
  }
}

/**
 * A tournament's limit of yellow cards as the API will leave it after a
 * change: none in a sport without cards, whatever it had.
 */
function limitAfter<T extends { sport?: number; yellow_card_limit?: number | null }>(
  tournament: T,
): T {
  return sportRules(tournament.sport).hasCards
    ? tournament
    : { ...tournament, yellow_card_limit: null }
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

/** Where a tournament's public link is turned on and off. */
function publicLinkPath(tournamentId: number): string {
  return `/tournaments/${tournamentId}/public-link`
}

type SharedTournament = Pick<Tournament, 'id' | 'league_id' | 'tournament_name'>

/**
 * The change that shares a tournament, for the outbox: whoever has its
 * public link sees it without an account. Only the API makes the link, and
 * answers with the tournament that has it (see updateSavedTournaments).
 */
export function shareTournament(tournament: SharedTournament): NewChange {
  return {
    method: 'PUT',
    path: publicLinkPath(tournament.id),
    details: { league_id: tournament.league_id },
    label: `Crear el enlace público de ${tournament.tournament_name}`,
  }
}

/** The change that turns a tournament's public link off, for the outbox. */
export function stopSharingTournament(tournament: SharedTournament): NewChange {
  return {
    method: 'DELETE',
    path: publicLinkPath(tournament.id),
    details: { league_id: tournament.league_id },
    label: `Desactivar el enlace público de ${tournament.tournament_name}`,
  }
}

/** Where a tournament's public link is told whether to name the suspended players. */
function publicSuspensionsPath(tournamentId: number): string {
  return `/tournaments/${tournamentId}/public-suspensions`
}

/**
 * The change that has a tournament's public link name the players who are
 * suspended, for the outbox. It does until it is told not to, and only in
 * a sport with cards: the API refuses it in any other.
 */
export function showSuspendedPublicly(tournament: SharedTournament): NewChange {
  return {
    method: 'PUT',
    path: publicSuspensionsPath(tournament.id),
    details: { league_id: tournament.league_id },
    label: `Mostrar a los suspendidos en el enlace público de ${tournament.tournament_name}`,
  }
}

/** The change that keeps the suspended players off a tournament's public link, for the outbox. */
export function hideSuspendedPublicly(tournament: SharedTournament): NewChange {
  return {
    method: 'DELETE',
    path: publicSuspensionsPath(tournament.id),
    details: { league_id: tournament.league_id },
    label: `No mostrar a los suspendidos en el enlace público de ${tournament.tournament_name}`,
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
    typeof value.format === 'number' &&
    // Changes queued before there were branches or groups don't say.
    (value.branch === undefined || typeof value.branch === 'number') &&
    (value.group_count === undefined || typeof value.group_count === 'number') &&
    // Nor do the ones queued before there was a limit.
    (value.yellow_card_limit === undefined ||
      value.yellow_card_limit === null ||
      typeof value.yellow_card_limit === 'number')
  )
}

type TournamentChange =
  | { kind: 'create'; leagueId: number; fields: TournamentFields }
  | { kind: 'update'; leagueId: number; tournamentId: number; fields: TournamentFields }
  | { kind: 'delete'; leagueId: number; tournamentId: number }
  | { kind: 'share' | 'unshare'; leagueId: number; tournamentId: number }
  | { kind: 'suspended'; leagueId: number; tournamentId: number; shown: boolean }

/** What an outbox change does to a league's tournaments, if it is about one. */
function tournamentChange(entry: OutboxEntry): TournamentChange | null {
  const created =
    entry.method === 'POST' ? /^\/leagues\/(\d+)\/tournaments$/.exec(entry.path) : null

  if (created) {
    return isFields(entry.body)
      ? { kind: 'create', leagueId: Number(created[1]), fields: plain(entry.body) }
      : null
  }

  const leagueId = isRecord(entry.details) ? entry.details.league_id : undefined

  if (typeof leagueId !== 'number') {
    return null
  }

  const link = /^\/tournaments\/(\d+)\/public-link$/.exec(entry.path)

  if (link) {
    const tournamentId = Number(link[1])

    if (entry.method === 'PUT') {
      return { kind: 'share', leagueId, tournamentId }
    }

    return entry.method === 'DELETE' ? { kind: 'unshare', leagueId, tournamentId } : null
  }

  const suspended = /^\/tournaments\/(\d+)\/public-suspensions$/.exec(entry.path)

  if (suspended) {
    return entry.method === 'PUT' || entry.method === 'DELETE'
      ? {
          kind: 'suspended',
          leagueId,
          tournamentId: Number(suspended[1]),
          shown: entry.method === 'PUT',
        }
      : null
  }

  const changed = /^\/tournaments\/(\d+)$/.exec(entry.path)

  if (!changed) {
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

export interface ListedTournament extends Omit<
  Tournament,
  'id' | 'league_id' | 'sport' | 'branch' | 'group_count' | 'public_token' | 'public_suspensions'
> {
  sport: number
  /** Null while it has none. */
  branch: number | null
  group_count: number
  /** Null while it isn't shared, and from the moment its link is turned off on this device. */
  public_token: string | null
  /**
   * Its public link was turned on or off on this device, and the API doesn't
   * know yet. Only the API makes the link, so one turned on has none to show.
   */
  linkChange: 'on' | 'off' | null
  /** Whether its public link names the suspended players, as last said on this device. */
  public_suspensions: boolean
  /** That was changed on this device, and the API doesn't know yet. */
  suspendedChange: boolean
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
        // Missing from copies saved before the API sent them.
        branch: tournament.branch ?? null,
        group_count: tournament.group_count ?? 1,
        description: tournament.description,
        rules_url: tournament.rules_url,
        // Missing from copies saved before the API sent them.
        start_date: tournament.start_date ?? null,
        format: tournament.format ?? null,
        yellow_card_limit: tournament.yellow_card_limit,
        public_token: tournament.public_token ?? null,
        linkChange: null,
        // Missing from copies saved before there was a choice, when all did.
        public_suspensions: tournament.public_suspensions ?? true,
        suspendedChange: false,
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
      listed.set(entry.id, {
        branch: null,
        group_count: 1,
        ...limitAfter(change.fields),
        key: entry.id,
        public_token: null,
        linkChange: null,
        public_suspensions: true,
        suspendedChange: false,
        pending: true,
      })
    } else if (change.kind === 'delete') {
      listed.delete(String(change.tournamentId))
    } else {
      const current = listed.get(String(change.tournamentId))

      if (!current) {
        continue
      }

      if (change.kind === 'update') {
        listed.set(current.key, { ...limitAfter({ ...current, ...change.fields }), pending: true })
      } else if (change.kind === 'share') {
        // One that has a link keeps it: sharing again changes nothing.
        listed.set(current.key, {
          ...current,
          linkChange: current.public_token === null ? 'on' : current.linkChange,
        })
      } else if (change.kind === 'suspended') {
        listed.set(current.key, {
          ...current,
          public_suspensions: change.shown,
          suspendedChange: true,
        })
      } else {
        listed.set(current.key, { ...current, public_token: null, linkChange: 'off' })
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
 * changed one takes its new fields, a shared one the link the API made for
 * it, one told whether to name the suspended players remembers it, and a
 * deleted one leaves. Other changes are left alone, and so is a
 * creation the API answered without the tournament (an older API's): the
 * list catches up on its next refresh.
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
  } else if (change.kind === 'update') {
    await updateCache<Tournament[]>(key, (tournaments) =>
      tournaments.map((each) =>
        each.id === change.tournamentId ? limitAfter({ ...each, ...change.fields }) : each,
      ),
    )
  } else if (change.kind === 'suspended') {
    await updateCache<Tournament[]>(key, (tournaments) =>
      tournaments.map((each) =>
        each.id === change.tournamentId ? { ...each, public_suspensions: change.shown } : each,
      ),
    )
  } else {
    const shared = isRecord(response) && isRecord(response.data) ? response.data.public_token : null
    const token = change.kind === 'share' && typeof shared === 'string' ? shared : null

    // A share the API answered without the link waits for the next refresh.
    if (change.kind === 'unshare' || token !== null) {
      await updateCache<Tournament[]>(key, (tournaments) =>
        tournaments.map((each) =>
          each.id === change.tournamentId ? { ...each, public_token: token } : each,
        ),
      )
    }
  }
}
