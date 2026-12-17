import { updateCache } from '@/lib/cache'
import type { OutboxEntry } from '@/lib/db'
import { request } from '@/lib/http'
import type { NewChange } from '@/lib/outbox'
import { isRecord } from '@/lib/records'

/** When and where a match is played: all that can change in it. */
export interface FixtureFields {
  /** A calendar date, "2027-01-16". */
  match_date: string
  /** The time on the clock at the field, "18:30". Null until it is known. */
  match_time: string | null
  /** Null until it is known. */
  field_name: string | null
}

/** How a match ended. All null until it has a result. */
export interface FixtureResult {
  home_score: number | null
  away_score: number | null
  /** The team that lost by not showing up, if one did. */
  no_show_team_id: number | null
}

const NO_RESULT: FixtureResult = { home_score: null, away_score: null, no_show_team_id: null }

/** The goals a team wins by when its rival doesn't show up, to none. The API decides it. */
export const NO_SHOW_SCORE = 3

/** What the responsible user tells of a match: its score, or who didn't show up. */
export type NewResult = { home_score: number; away_score: number } | { no_show_team_id: number }

export interface FixtureTeam {
  id: number
  team_name: string
}

/** A match in a tournament's schedule. */
export interface Fixture extends FixtureFields, FixtureResult {
  id: number
  tournament_id: number
  round: number
  home_team: FixtureTeam
  away_team: FixtureTeam
}

/** Where a tournament's fixtures are saved on the device. */
export function fixturesKey(tournamentId: number): string {
  return `tournament-fixtures:${tournamentId}`
}

/** Every match in a tournament, round by round. Anyone signed in may see them. */
export async function fetchFixtures(token: string, tournamentId: number): Promise<Fixture[]> {
  const response = await request<{ data: Fixture[] }>(`/tournaments/${tournamentId}/fixtures`, {
    token,
  })

  return response.data
}

interface NamedTournament {
  id: number
  tournament_name: string
}

/**
 * The change that makes a tournament's schedule, for the outbox. The API
 * draws it and answers with it (see updateSavedFixtures). Like the other
 * changes here, only the league's responsible user may send it.
 */
export function generateFixtures(tournament: NamedTournament): NewChange {
  return {
    method: 'POST',
    path: `/tournaments/${tournament.id}/fixtures`,
    label: `Crear los partidos del torneo ${tournament.tournament_name}`,
  }
}

/** The change that deletes a tournament's whole schedule, for the outbox. */
export function deleteFixtures(tournament: NamedTournament): NewChange {
  return {
    method: 'DELETE',
    path: `/tournaments/${tournament.id}/fixtures`,
    label: `Eliminar los partidos del torneo ${tournament.tournament_name}`,
  }
}

/** "Team Rex vs. Halcones", the home team first. */
export function fixtureName(fixture: Pick<Fixture, 'home_team' | 'away_team'>): string {
  return `${fixture.home_team.team_name} vs. ${fixture.away_team.team_name}`
}

/** A plain copy of just the fields: IndexedDB can't store a reactive proxy. */
function plain(fields: FixtureFields): FixtureFields {
  return {
    match_date: fields.match_date,
    match_time: fields.match_time,
    field_name: fields.field_name,
  }
}

/** The change that sets when and where a match is played, for the outbox. */
export function updateFixture(fixture: Fixture, fields: FixtureFields): NewChange {
  return {
    method: 'PUT',
    path: `/tournaments/${fixture.tournament_id}/fixtures/${fixture.id}`,
    body: plain(fields),
    label: `Guardar el partido ${fixtureName(fixture)}`,
  }
}

function resultPath(fixture: Fixture): string {
  return `/tournaments/${fixture.tournament_id}/fixtures/${fixture.id}/result`
}

/** The change that records or corrects how a match ended, for the outbox. */
export function recordResult(fixture: Fixture, result: NewResult): NewChange {
  return {
    method: 'PUT',
    path: resultPath(fixture),
    body: { ...result },
    label: `Guardar el resultado de ${fixtureName(fixture)}`,
  }
}

/** The change that leaves a match without a result again, for the outbox. */
export function clearResult(fixture: Fixture): NewChange {
  return {
    method: 'DELETE',
    path: resultPath(fixture),
    label: `Quitar el resultado de ${fixtureName(fixture)}`,
  }
}

export function hasResult(fixture: FixtureResult): boolean {
  return fixture.home_score !== null && fixture.away_score !== null
}

/** "Team Rex 2 – 1 Halcones", or "Team Rex vs. Halcones" until there is a result. */
export function fixtureTitle(fixture: Fixture): string {
  return hasResult(fixture)
    ? `${fixture.home_team.team_name} ${fixture.home_score} – ${fixture.away_score} ${fixture.away_team.team_name}`
    : fixtureName(fixture)
}

/** The team that didn't show up to a match, if one didn't. */
export function missingTeam(fixture: Fixture): FixtureTeam | undefined {
  return [fixture.home_team, fixture.away_team].find(({ id }) => id === fixture.no_show_team_id)
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string'
}

function isFields(value: unknown): value is FixtureFields {
  return (
    isRecord(value) &&
    typeof value.match_date === 'string' &&
    isNullableString(value.match_time) &&
    isNullableString(value.field_name)
  )
}

/** What a result sent to the API leaves in a match, or null when it can't be read. */
function readResult(value: unknown): ((fixture: Fixture) => FixtureResult) | null {
  if (!isRecord(value)) {
    return null
  }

  const { home_score: home, away_score: away, no_show_team_id: missing } = value

  if (typeof missing === 'number') {
    return (fixture) => ({
      home_score: fixture.home_team.id === missing ? 0 : NO_SHOW_SCORE,
      away_score: fixture.home_team.id === missing ? NO_SHOW_SCORE : 0,
      no_show_team_id: missing,
    })
  }

  return typeof home === 'number' && typeof away === 'number'
    ? () => ({ home_score: home, away_score: away, no_show_team_id: null })
    : null
}

type FixtureChange =
  | { kind: 'generate'; tournamentId: number }
  | { kind: 'delete'; tournamentId: number }
  | {
      kind: 'update'
      tournamentId: number
      fixtureId: number
      /** What is new in the match. */
      changed: (fixture: Fixture) => Partial<Fixture>
    }

/** What an outbox change does to a tournament's fixtures, if it is about them. */
function fixtureChange(entry: OutboxEntry): FixtureChange | null {
  const path = /^\/tournaments\/(\d+)\/fixtures(?:\/(\d+)(\/result)?)?$/.exec(entry.path)

  if (!path) {
    return null
  }

  const tournamentId = Number(path[1])

  if (path[2] !== undefined) {
    const { method, body } = entry
    let changed: ((fixture: Fixture) => Partial<Fixture>) | null = null

    if (path[3] === undefined) {
      changed = method === 'PUT' && isFields(body) ? () => plain(body) : null
    } else {
      changed = method === 'DELETE' ? () => NO_RESULT : readResult(body)
    }

    return changed && { kind: 'update', tournamentId, fixtureId: Number(path[2]), changed }
  }

  return { kind: entry.method === 'DELETE' ? 'delete' : 'generate', tournamentId }
}

/** Round by round, each in the order it is played; unknown times come last in their day. */
function inOrder<T extends Fixture>(fixtures: T[]): T[] {
  const moment = (fixture: Fixture) => `${fixture.match_date} ${fixture.match_time ?? '~'}`

  return [...fixtures].sort((a, b) => {
    if (a.round !== b.round) {
      return a.round - b.round
    }

    const [first, second] = [moment(a), moment(b)]

    return first === second ? a.id - b.id : first < second ? -1 : 1
  })
}

export interface ListedFixture extends Fixture {
  /** Changed on this device; the API doesn't have it yet. */
  pending: boolean
}

export interface Schedule {
  fixtures: ListedFixture[]
  /** Asked for on this device. Only the API can draw it, so there is nothing to show yet. */
  generating: boolean
}

/**
 * A tournament's schedule as it will be once the changes waiting in the
 * outbox are sent, applied in the order they were made. So a change shows
 * at once, signal or not.
 */
export function scheduleWithPendingChanges(
  saved: Fixture[],
  entries: OutboxEntry[],
  tournamentId: number,
): Schedule {
  let fixtures: ListedFixture[] = saved.map((fixture) => ({
    // Missing from copies saved before the API sent it.
    ...NO_RESULT,
    ...fixture,
    pending: false,
  }))
  let generating = false

  for (const entry of entries) {
    const change = fixtureChange(entry)

    if (change?.tournamentId !== tournamentId) {
      continue
    }

    if (change.kind === 'delete') {
      fixtures = []
      generating = false
    } else if (change.kind === 'generate') {
      // A tournament that has a schedule keeps it.
      generating = fixtures.length === 0
    } else {
      fixtures = fixtures.map((fixture) =>
        fixture.id === change.fixtureId
          ? { ...fixture, ...change.changed(fixture), pending: true }
          : fixture,
      )
    }
  }

  return { fixtures: inOrder(fixtures), generating }
}

/**
 * Whether the tournament's teams, start date and format have to stay as
 * they are: its schedule is made from them.
 */
export function hasSchedule({ fixtures, generating }: Schedule): boolean {
  return generating || fixtures.length > 0
}

/** Whether any match has a result: from then on the schedule can't be deleted. */
export function hasResults({ fixtures }: Schedule): boolean {
  return fixtures.some(hasResult)
}

/** How many results of a tournament are waiting to be sent: its standings don't count them yet. */
export function pendingResults(entries: OutboxEntry[], tournamentId: number): number {
  const path = new RegExp(`^/tournaments/${tournamentId}/fixtures/\\d+/result$`)

  return entries.filter((entry) => path.test(entry.path)).length
}

export interface Round {
  number: number
  fixtures: ListedFixture[]
  /** The teams that don't play in it: one, when they are an odd number. */
  resting: FixtureTeam[]
}

/** A schedule's matches by round, with the teams that rest in each. */
export function rounds(fixtures: ListedFixture[]): Round[] {
  // Every team plays every other, so all of them are somewhere in it.
  const teams = new Map(
    fixtures.flatMap(({ home_team: home, away_team: away }) => [
      [home.id, home],
      [away.id, away],
    ]),
  )
  const byNumber = new Map<number, ListedFixture[]>()

  for (const fixture of fixtures) {
    byNumber.set(fixture.round, [...(byNumber.get(fixture.round) ?? []), fixture])
  }

  return [...byNumber].map(([number, played]) => {
    const playing = new Set(played.flatMap((each) => [each.home_team.id, each.away_team.id]))

    return {
      number,
      fixtures: played,
      resting: [...teams.values()].filter(({ id }) => !playing.has(id)),
    }
  })
}

function isFixtures(value: unknown): value is Fixture[] {
  return (
    Array.isArray(value) &&
    value.every((each) => isRecord(each) && typeof each.id === 'number' && isFields(each))
  )
}

/**
 * Make a tournament's saved fixtures match a change the API accepted (see
 * updateSavedData), so it keeps showing after the change leaves the outbox,
 * even without signal. Other changes are left alone.
 */
export async function updateSavedFixtures(entry: OutboxEntry, response: unknown): Promise<void> {
  const change = fixtureChange(entry)

  if (!change) {
    return
  }

  await updateCache<Fixture[]>(fixturesKey(change.tournamentId), (fixtures) => {
    if (change.kind === 'delete') {
      return []
    }

    if (change.kind === 'generate') {
      const drawn = isRecord(response) ? response.data : undefined

      return isFixtures(drawn) ? drawn : fixtures
    }

    return inOrder(
      fixtures.map((fixture) =>
        fixture.id === change.fixtureId ? { ...fixture, ...change.changed(fixture) } : fixture,
      ),
    )
  })
}
