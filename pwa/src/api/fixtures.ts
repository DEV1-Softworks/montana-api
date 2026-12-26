import { updateCache } from '@/lib/cache'
import { formatDay } from '@/lib/format'
import type { OutboxEntry } from '@/lib/db'
import { request } from '@/lib/http'
import type { NewChange } from '@/lib/outbox'
import { isRecord } from '@/lib/records'
import { groupLabel } from './groups'
import { sportRules } from './sports'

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
  /** Only when a playoff match ended in a draw. */
  home_penalties: number | null
  away_penalties: number | null
  /** The team that lost by not showing up, if one did. */
  no_show_team_id: number | null
}

const NO_RESULT: FixtureResult = {
  home_score: null,
  away_score: null,
  home_penalties: null,
  away_penalties: null,
  no_show_team_id: null,
}

/** What the responsible user tells of a match: its score, or who didn't show up. */
export type NewResult =
  | {
      home_score: number
      away_score: number
      home_penalties?: number
      away_penalties?: number
    }
  | { no_show_team_id: number }

/** The stage of the rounds where every team plays every other. The ones after it are the playoffs. */
const REGULAR_STAGE = 1
const SEMIFINALS_STAGE = 4
const FINAL_STAGE = 5
/** Between the teams that lost the semifinals, when the tournament has it. */
const THIRD_PLACE_STAGE = 6

/** The playoff stages, as the API numbers them. */
const STAGE_NAMES = new Map([
  [2, 'Octavos de final'],
  [3, 'Cuartos de final'],
  [SEMIFINALS_STAGE, 'Semifinales'],
  [FINAL_STAGE, 'Final'],
  [THIRD_PLACE_STAGE, 'Tercer lugar'],
])

/** A match of a tie that is played twice, as the API numbers it; 0 when the tie is one match. */
const FIRST_LEG = 1
const SECOND_LEG = 2

export interface FixtureTeam {
  id: number
  team_name: string
}

/** A match in a tournament's schedule. */
export interface Fixture extends FixtureFields, FixtureResult {
  id: number
  tournament_id: number
  round: number
  /**
   * The group it is of, in the regular rounds of a tournament with more
   * than one (see groups). Null in any other, and in the playoffs; missing
   * in copies saved before the API sent it.
   */
  group_number?: number | null
  stage: number
  /** Its place in its playoff stage, from 1: the winners of 1 and 2 play match 1 of the next one. */
  bracket_position: number | null
  /**
   * Which match of its playoff tie it is: 1, the first leg, or 2, the
   * second, at the better team's home. 0 when the tie is one match, and
   * in the regular rounds.
   */
  leg: number
  home_team: FixtureTeam
  away_team: FixtureTeam
  /** Whether anything was noted of its players (see playerStats). Missing in copies saved before the API sent it. */
  has_stats?: boolean
  /**
   * When it was last moved, as the API tells time ("2027-01-10T15:00:00.000000Z"),
   * or null when it is where it always was. Only the API decides what counts
   * as a move. Missing in copies saved before it told.
   */
  moved_at?: string | null
  /** The day, time and field it had until then. */
  moved_from?: FixtureFields | null
  /**
   * When it was postponed, as the API tells time, or null when it wasn't.
   * A postponed match is waiting for a new day: it keeps the one it had,
   * which is no longer when it is played (see whenAndWhere).
   */
  postponed_at?: string | null
}

/** Fills in what is missing from fixtures saved before the API sent it. */
function complete(
  fixture: Omit<Fixture, 'stage' | 'bracket_position' | 'leg'> & Partial<Fixture>,
): Fixture {
  return { ...NO_RESULT, stage: REGULAR_STAGE, bracket_position: null, leg: 0, ...fixture }
}

export function isPlayoff(fixture: Pick<Fixture, 'stage'>): boolean {
  return fixture.stage !== REGULAR_STAGE
}

/** "Jornada 3", or "Semifinales" in the playoffs. */
export function roundName(fixture: Pick<Fixture, 'round' | 'stage'>): string {
  return STAGE_NAMES.get(fixture.stage) ?? `Jornada ${fixture.round}`
}

/** "Ida" or "Vuelta" for a match of a tie that is played twice; null for any other. */
export function legName(fixture: Partial<Pick<Fixture, 'leg'>>): string | null {
  return fixture.leg === FIRST_LEG ? 'Ida' : fixture.leg === SECOND_LEG ? 'Vuelta' : null
}

/**
 * A match's round, and which of its tie's matches it is, "Semifinales,
 * ida", or which group it is of, "Jornada 3 · Grupo A".
 */
export function matchName(fixture: Pick<Fixture, 'round' | 'stage'> & Partial<Fixture>): string {
  const leg = legName(fixture)
  const group = groupLabel(fixture)
  const round = leg ? `${roundName(fixture)}, ${leg.toLowerCase()}` : roundName(fixture)

  return group ? `${round} · ${group}` : round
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
  /** A code from sports: it names the playoffs. */
  sport?: number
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

/** How a tournament's playoffs are played, as whoever makes them chooses. */
export interface PlayoffsPlan {
  /** How many of the first teams in the standings go on: 2, 4, 8 or 16. */
  teams: number
  /** The matches in each tie before the final: 1, or 2 for a first and a second leg. */
  legs: number
  /** The matches in the final. */
  finalLegs: number
  /** Whether the teams that lose the semifinals play for third place. */
  thirdPlace: boolean
}

/**
 * The change that makes a tournament's playoffs between the first teams
 * in its standings, for the outbox. The API picks them and answers with
 * the whole schedule.
 */
export function createPlayoffs(tournament: NamedTournament, plan: PlayoffsPlan): NewChange {
  return {
    method: 'POST',
    path: `/tournaments/${tournament.id}/playoffs`,
    body: {
      teams: plan.teams,
      legs: plan.legs,
      final_legs: plan.finalLegs,
      third_place: plan.thirdPlace,
    },
    label: `Crear la ${sportRules(tournament.sport).playoffsName} del torneo ${tournament.tournament_name}`,
  }
}

/** The change that deletes a tournament's playoffs, for the outbox. */
export function deletePlayoffs(tournament: NamedTournament): NewChange {
  return {
    method: 'DELETE',
    path: `/tournaments/${tournament.id}/playoffs`,
    label: `Eliminar la ${sportRules(tournament.sport).playoffsName} del torneo ${tournament.tournament_name}`,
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

/**
 * The change that leaves a match waiting for a new day, for the outbox.
 * Saving its day again (see updateFixture) is what ends it.
 */
export function postponeFixture(fixture: Fixture): NewChange {
  return {
    method: 'PUT',
    path: `/tournaments/${fixture.tournament_id}/fixtures/${fixture.id}/postponement`,
    label: `Posponer el partido ${fixtureName(fixture)}`,
  }
}

function resultPath(fixture: Fixture): string {
  return `/tournaments/${fixture.tournament_id}/fixtures/${fixture.id}/result`
}

/** Marks a playoff result, which the standings don't count (see pendingResults). */
function playoffMark(fixture: Fixture): { playoff?: true } {
  return isPlayoff(fixture) ? { playoff: true } : {}
}

/** A change's details, when there are any to keep. */
function withDetails(details: Record<string, unknown>): Pick<NewChange, 'details'> {
  return Object.keys(details).length > 0 ? { details } : {}
}

/**
 * The change that records or corrects how a match ended, for the outbox.
 * The score a team that didn't show up loses by is up to the tournament's
 * sport, and the API sets it. It is kept with the change, to show the
 * match as it will be before it is sent.
 */
export function recordResult(
  fixture: Fixture,
  result: NewResult,
  sport: number | undefined,
): NewChange {
  return {
    method: 'PUT',
    path: resultPath(fixture),
    body: { ...result },
    label: `Guardar el resultado de ${fixtureName(fixture)}`,
    ...withDetails({
      ...playoffMark(fixture),
      ...('no_show_team_id' in result && { no_show_score: sportRules(sport).noShowScore }),
    }),
  }
}

/** The change that leaves a match without a result again, for the outbox. */
export function clearResult(fixture: Fixture): NewChange {
  return {
    method: 'DELETE',
    path: resultPath(fixture),
    label: `Quitar el resultado de ${fixtureName(fixture)}`,
    ...withDetails(playoffMark(fixture)),
  }
}

export function hasResult(fixture: FixtureResult): boolean {
  return fixture.home_score !== null && fixture.away_score !== null
}

/**
 * "Team Rex 2 – 1 Halcones", or "Team Rex vs. Halcones" until there is a
 * result. Penalties go next to the score: "Team Rex 1 (4) – (3) 1 Halcones".
 */
export function fixtureTitle(fixture: Fixture): string {
  if (!hasResult(fixture)) {
    return fixtureName(fixture)
  }

  const score =
    fixture.home_penalties === null
      ? `${fixture.home_score} – ${fixture.away_score}`
      : `${fixture.home_score} (${fixture.home_penalties}) – (${fixture.away_penalties}) ${fixture.away_score}`

  return `${fixture.home_team.team_name} ${score} ${fixture.away_team.team_name}`
}

/**
 * The team that won a match, on penalties if it came to that. None without
 * a result, or after a draw. A tie that is played twice is won over both
 * matches (see tieOutcome).
 */
export function winnerOf(fixture: Fixture): FixtureTeam | undefined {
  const { home_score: home, away_score: away, home_penalties, away_penalties } = fixture
  const lead = (home ?? 0) - (away ?? 0) || (home_penalties ?? 0) - (away_penalties ?? 0)

  return lead === 0 ? undefined : lead > 0 ? fixture.home_team : fixture.away_team
}

/** The matches of the playoff tie a match belongs to, in the order they are played. */
export function tieOf<T extends Fixture>(fixture: Fixture, fixtures: T[]): T[] {
  return fixtures
    .filter(
      (candidate) =>
        isPlayoff(fixture) &&
        candidate.stage === fixture.stage &&
        candidate.bracket_position === fixture.bracket_position,
    )
    .sort((a, b) => a.leg - b.leg)
}

/** The first leg of the tie a match is the second leg of; none for any other match. */
export function firstLegOf<T extends Fixture>(fixture: Fixture, fixtures: T[]): T | undefined {
  return fixture.leg === SECOND_LEG
    ? tieOf(fixture, fixtures).find((leg) => leg.leg === FIRST_LEG)
    : undefined
}

/** Whether a match has to leave a winner: the only match of a playoff tie, or its second. */
export function decidesTie(fixture: Fixture): boolean {
  return isPlayoff(fixture) && fixture.leg !== FIRST_LEG
}

/** How a playoff tie stands once every match of it has a result. */
export interface TieOutcome {
  /** What each team scored over its matches, as they played the last one. */
  home: number
  away: number
  /** None when nothing tells them apart, which the API doesn't let happen. */
  winner: FixtureTeam | undefined
  loser: FixtureTeam | undefined
  /** The penalties of the last match decided it. */
  onPenalties: boolean
}

/**
 * Who won a playoff tie, as the API decides it: the team that scored more
 * over its matches; when they are level, the one that won the penalties
 * of the last match; and when there were none, because a team didn't show
 * up to it, the one that did. Null until every match has a result.
 */
export function tieOutcome(legs: Fixture[]): TieOutcome | null {
  const last = legs.at(-1)

  if (!last || !legs.every(hasResult)) {
    return null
  }

  const scoredBy = (team: FixtureTeam) =>
    legs.reduce(
      (sum, leg) => sum + ((leg.home_team.id === team.id ? leg.home_score : leg.away_score) ?? 0),
      0,
    )
  const [home, away] = [scoredBy(last.home_team), scoredBy(last.away_team)]
  const penalties = (last.home_penalties ?? 0) - (last.away_penalties ?? 0)
  const showedUp =
    Number(last.no_show_team_id === last.away_team.id) -
    Number(last.no_show_team_id === last.home_team.id)
  const lead = home - away || penalties || showedUp
  const [winner, loser] =
    lead === 0
      ? [undefined, undefined]
      : lead > 0
        ? [last.home_team, last.away_team]
        : [last.away_team, last.home_team]

  return { home, away, winner, loser, onPenalties: home === away && penalties !== 0 }
}

/**
 * How a tie that is played twice ended, to show under its second leg:
 * "Global: 3 – 2. Gana Team Rex.", in the order that match lists its
 * teams. Null for any other match, and until both have a result.
 */
export function aggregateSummary(fixture: Fixture, fixtures: Fixture[]): string | null {
  const outcome = fixture.leg === SECOND_LEG ? tieOutcome(tieOf(fixture, fixtures)) : null

  if (!outcome) {
    return null
  }

  const score = `Global: ${outcome.home} – ${outcome.away}`

  return outcome.winner
    ? `${score}. Gana ${outcome.winner.team_name}${outcome.onPenalties ? ' en penales' : ''}.`
    : `${score}.`
}

/** Whether a match is waiting for a new day. */
export function isPostponed(fixture: Pick<Fixture, 'postponed_at'>): boolean {
  return Boolean(fixture.postponed_at)
}

/**
 * When and where a match is played, as far as it is known: "sábado, 16 de
 * enero · 18:30 · Cancha 2". A postponed match has no day to go by: "Por
 * reprogramar".
 */
export function whenAndWhere(fixture: FixtureFields & Pick<Fixture, 'postponed_at'>): string {
  if (isPostponed(fixture)) {
    return 'Por reprogramar'
  }

  return [formatDay(fixture.match_date), fixture.match_time, fixture.field_name]
    .filter(Boolean)
    .join(' · ')
}

/** What its teams are told of a match that moved, or was postponed. */
export interface Move {
  /** What changed: "Cambió de día y hora", or "Pospuesto". */
  summary: string
  /** When and where it was going to be played: "sábado, 16 de enero · 18:30 · Cancha 2". */
  before: string
}

/** "día", "día y hora" or "día, hora y cancha". */
function listed(parts: string[]): string {
  return parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} y ${parts.at(-1)}`
}

/**
 * What to tell of a match that moved, or null when there is nothing to: it
 * never moved, it was played, or its day passed. A time or field it got
 * after moving, having none before, is not part of what changed.
 *
 * A postponed match is told of until it is played, whenever its day was:
 * what it had is where it was going to be played.
 *
 * Today is the day at the field, which its league's time zone tells (see
 * leagueDay): the phone looking may be somewhere it is already tomorrow.
 */
export function moveOf(fixture: Fixture, today: string): Move | null {
  if (hasResult(fixture)) {
    return null
  }

  if (isPostponed(fixture)) {
    return { summary: 'Pospuesto', before: whenAndWhere(plain(fixture)) }
  }

  const from = fixture.moved_from

  if (!fixture.moved_at || !from || fixture.match_date < today) {
    return null
  }

  const parts = [
    from.match_date !== fixture.match_date && 'día',
    from.match_time !== null && from.match_time !== fixture.match_time && 'hora',
    from.field_name !== null && from.field_name !== fixture.field_name && 'cancha',
  ].filter((part) => part !== false)

  return parts.length === 0
    ? null
    : { summary: `Cambió de ${listed(parts)}`, before: whenAndWhere(from) }
}

/** The same in one line: "Cambió de día. Antes: sábado, 16 de enero · 18:30", or "Pospuesto. Antes: …". */
export function moveNotice(fixture: Fixture, today: string): string | null {
  const move = moveOf(fixture, today)

  return move && `${move.summary}. Antes: ${move.before}`
}

/** Who won the tournament, once its final has a result: both, when it is played twice. */
export function champion(fixtures: Fixture[]): FixtureTeam | undefined {
  const final = fixtures
    .filter(({ stage }) => stage === FINAL_STAGE)
    .sort((a, b) => complete(a).leg - complete(b).leg)

  return tieOutcome(final)?.winner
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
function readResult(
  value: unknown,
  details: unknown,
): ((fixture: Fixture) => FixtureResult) | null {
  if (!isRecord(value)) {
    return null
  }

  // Changes queued before there were other sports are soccer's.
  const kept = isRecord(details) ? details.no_show_score : undefined
  const noShowScore = typeof kept === 'number' ? kept : sportRules(undefined).noShowScore

  const { home_score: home, away_score: away, no_show_team_id: missing } = value
  const { home_penalties, away_penalties } = value

  if (typeof missing === 'number') {
    return (fixture) => ({
      ...NO_RESULT,
      home_score: fixture.home_team.id === missing ? 0 : noShowScore,
      away_score: fixture.home_team.id === missing ? noShowScore : 0,
      no_show_team_id: missing,
    })
  }

  return typeof home === 'number' && typeof away === 'number'
    ? () => ({
        ...NO_RESULT,
        home_score: home,
        away_score: away,
        home_penalties: typeof home_penalties === 'number' ? home_penalties : null,
        away_penalties: typeof away_penalties === 'number' ? away_penalties : null,
      })
    : null
}

/** What a match that isn't postponed has. */
const ON: Pick<Fixture, 'postponed_at'> = { postponed_at: null }

type FixtureChange =
  | { kind: 'generate'; tournamentId: number }
  | { kind: 'delete'; tournamentId: number }
  | { kind: 'create-playoffs'; tournamentId: number }
  | { kind: 'delete-playoffs'; tournamentId: number }
  | {
      kind: 'update'
      tournamentId: number
      fixtureId: number
      /** What is new in the match. */
      changed: (fixture: Fixture) => Partial<Fixture>
    }

/** What an outbox change does to a tournament's fixtures, if it is about them. */
function fixtureChange(entry: OutboxEntry): FixtureChange | null {
  const playoffs = /^\/tournaments\/(\d+)\/playoffs$/.exec(entry.path)

  if (playoffs) {
    return {
      kind: entry.method === 'DELETE' ? 'delete-playoffs' : 'create-playoffs',
      tournamentId: Number(playoffs[1]),
    }
  }

  const path = /^\/tournaments\/(\d+)\/fixtures(?:\/(\d+)(\/result|\/postponement)?)?$/.exec(
    entry.path,
  )

  if (!path) {
    return null
  }

  const tournamentId = Number(path[1])

  if (path[2] !== undefined) {
    const { method, body } = entry
    let changed: ((fixture: Fixture) => Partial<Fixture>) | null = null

    if (path[3] === undefined) {
      // A match that is given its day is no longer postponed.
      changed = method === 'PUT' && isFields(body) ? () => ({ ...plain(body), ...ON }) : null
    } else if (path[3] === '/postponement') {
      // Since the change was made, until the API says when it got it.
      const at = new Date(entry.createdAt).toISOString()

      changed = method === 'PUT' ? () => ({ postponed_at: at }) : null
    } else {
      changed = method === 'DELETE' ? () => NO_RESULT : readResult(body, entry.details)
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
  /** The playoffs were asked for on this device. Only the API knows who is in them. */
  creatingPlayoffs: boolean
}

/** Whether a match is one that the winner of a playoff tie goes on to. */
function followsWinner(tie: Fixture, candidate: Fixture): boolean {
  return (
    isPlayoff(tie) &&
    tie.stage < FINAL_STAGE &&
    tie.bracket_position !== null &&
    candidate.stage === tie.stage + 1 &&
    candidate.bracket_position === Math.ceil(tie.bracket_position / 2)
  )
}

/** Whether a match is the one for third place that the loser of a semifinal goes on to. */
function followsLoser(tie: Fixture, candidate: Fixture): boolean {
  return tie.stage === SEMIFINALS_STAGE && candidate.stage === THIRD_PLACE_STAGE
}

function plays(fixture: Fixture, team: FixtureTeam | undefined): boolean {
  return fixture.home_team.id === team?.id || fixture.away_team.id === team?.id
}

/**
 * Leaves out the playoff matches that came from a result that changed,
 * when their teams are no longer the right ones. The API makes them
 * again: until then nobody can record a result for teams that won't play
 * them.
 */
function withoutOutdated(fixtures: ListedFixture[], changedId: number): ListedFixture[] {
  const changed = fixtures.find(({ id }) => id === changedId)

  if (!changed || !isPlayoff(changed)) {
    return fixtures
  }

  const outcome = tieOutcome(tieOf(changed, fixtures))

  return fixtures.filter(
    (fixture) =>
      (!followsWinner(changed, fixture) || plays(fixture, outcome?.winner)) &&
      (!followsLoser(changed, fixture) || plays(fixture, outcome?.loser)),
  )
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
    ...complete(fixture),
    pending: false,
  }))
  let generating = false
  let creatingPlayoffs = false

  for (const entry of entries) {
    const change = fixtureChange(entry)

    if (change?.tournamentId !== tournamentId) {
      continue
    }

    if (change.kind === 'delete') {
      fixtures = []
      generating = false
      creatingPlayoffs = false
    } else if (change.kind === 'generate') {
      // A tournament that has a schedule keeps it.
      generating = fixtures.length === 0
    } else if (change.kind === 'create-playoffs') {
      // As with the schedule, the ones it has stay.
      creatingPlayoffs = !fixtures.some(isPlayoff)
    } else if (change.kind === 'delete-playoffs') {
      fixtures = fixtures.filter((fixture) => !isPlayoff(fixture))
      creatingPlayoffs = false
    } else {
      fixtures = withoutOutdated(
        fixtures.map((fixture) =>
          fixture.id === change.fixtureId
            ? { ...fixture, ...change.changed(fixture), pending: true }
            : fixture,
        ),
        change.fixtureId,
      )
    }
  }

  return { fixtures: inOrder(fixtures), generating, creatingPlayoffs }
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

/** Whether it has playoffs, or is about to: its regular results have to stay as they are. */
export function hasPlayoffs({ fixtures, creatingPlayoffs }: Schedule): boolean {
  return creatingPlayoffs || fixtures.some(isPlayoff)
}

/** Whether every regular match has a result, which the playoffs are made from. */
export function regularRoundsAreOver({ fixtures }: Schedule): boolean {
  const regular = fixtures.filter((fixture) => !isPlayoff(fixture))

  return regular.length > 0 && regular.every(hasResult)
}

/**
 * Why a match's result can't change, or null when it can. The API refuses
 * it too. The playoffs are called what the tournament's sport calls them.
 */
export function resultLock(
  fixture: Fixture,
  schedule: Schedule,
  sport: number | undefined,
): string | null {
  const { playoffsName } = sportRules(sport)

  // The day it keeps is not when it will be played.
  if (isPostponed(fixture) && !hasResult(fixture)) {
    return 'El partido está pospuesto. Reprográmalo antes de registrar su resultado.'
  }

  if (!isPlayoff(fixture)) {
    return hasPlayoffs(schedule)
      ? `El torneo ya tiene ${playoffsName}. Elimínala para poder cambiar los resultados de las jornadas.`
      : null
  }

  // A tie of two matches is decided over both: the second needs the
  // first one's result, and holds it once it has its own.
  if (fixture.leg === FIRST_LEG) {
    return tieOf(fixture, schedule.fixtures).some((leg) => leg.leg === SECOND_LEG && hasResult(leg))
      ? 'El partido de vuelta ya tiene resultado. Quítalo para poder cambiar el de ida.'
      : null
  }

  const firstLeg = firstLegOf(fixture, schedule.fixtures)

  if (firstLeg && !hasResult(firstLeg)) {
    return 'Registra primero el resultado del partido de ida.'
  }

  const played = schedule.fixtures.filter(hasResult)

  if (played.some((later) => followsWinner(fixture, later))) {
    return `El siguiente partido de la ${playoffsName} ya tiene resultado. Quítalo para poder cambiar este.`
  }

  return played.some((later) => followsLoser(fixture, later))
    ? 'El partido por el tercer lugar ya tiene resultado. Quítalo para poder cambiar este.'
    : null
}

/** How many teams can go on to the playoffs: 2, 4, 8 or 16, as far as there are that many. */
export function playoffSizes({ fixtures }: Schedule): { teams: number; from: string }[] {
  const playing = teamsIn(fixtures).size

  return [...STAGE_NAMES]
    .filter(([stage]) => stage <= FINAL_STAGE)
    .map(([stage, from]) => ({ teams: 2 ** (FINAL_STAGE + 1 - stage), from }))
    .filter(({ teams }) => teams <= playing)
    .reverse()
}

/**
 * How many results of a tournament are waiting to be sent: its standings
 * don't count them yet. They never count the playoffs.
 */
export function pendingResults(entries: OutboxEntry[], tournamentId: number): number {
  const path = new RegExp(`^/tournaments/${tournamentId}/fixtures/\\d+/result$`)

  return entries.filter(
    (entry) => path.test(entry.path) && !(isRecord(entry.details) && entry.details.playoff),
  ).length
}

/**
 * How many changes to any tournament's matches are waiting to be sent. A
 * team's own list of matches comes from the API, so it doesn't show them
 * until then.
 */
export function pendingFixtureChanges(entries: OutboxEntry[]): number {
  return entries.filter((entry) => fixtureChange(entry) !== null).length
}

/** The teams that play in a schedule, by their id. */
export function teamsIn(fixtures: Fixture[]): Map<number, FixtureTeam> {
  return new Map(
    fixtures.flatMap(({ home_team: home, away_team: away }) => [
      [home.id, home],
      [away.id, away],
    ]),
  )
}

/** A match's group as a key: 0 for the ones of none. */
function groupKey(fixture: Pick<Fixture, 'group_number'>): number {
  return fixture.group_number ?? 0
}

export interface Round {
  number: number
  /** "Jornada 3" or "Semifinales". */
  name: string
  fixtures: ListedFixture[]
  /**
   * The teams that don't play in it: one, when they are an odd number. In
   * the playoffs nobody rests: the ones that don't play are out.
   */
  resting: FixtureTeam[]
}

/**
 * A schedule's matches by round, with the teams that rest in each. The
 * playoffs go first: once there are any, they are what is being played.
 */
export function rounds(fixtures: ListedFixture[]): Round[] {
  // Every team plays every other of its group, so all of a group's are
  // somewhere in its matches. A tournament of one group is that group.
  const groups = new Map<number, Map<number, FixtureTeam>>()
  const byNumber = new Map<number, ListedFixture[]>()

  for (const fixture of fixtures) {
    byNumber.set(fixture.round, [...(byNumber.get(fixture.round) ?? []), fixture])

    if (!isPlayoff(fixture)) {
      const group = groups.get(groupKey(fixture)) ?? new Map<number, FixtureTeam>()
      group
        .set(fixture.home_team.id, fixture.home_team)
        .set(fixture.away_team.id, fixture.away_team)
      groups.set(groupKey(fixture), group)
    }
  }

  const all = [...byNumber].map(([number, played]) => {
    const first = played[0]!
    const playing = new Set(played.flatMap((each) => [each.home_team.id, each.away_team.id]))
    // A group with fewer teams runs out of rounds before the others: by
    // then none of its teams is resting, they are done.
    const groupsPlaying = [...new Set(played.map(groupKey))].sort((a, b) => a - b)

    return {
      number,
      name: roundName(first),
      fixtures: played,
      resting: isPlayoff(first)
        ? []
        : groupsPlaying.flatMap((group) =>
            [...(groups.get(group)?.values() ?? [])].filter(({ id }) => !playing.has(id)),
          ),
    }
  })
  const isFirst = (round: Round) => round.fixtures.some(isPlayoff)

  return [...all.filter(isFirst), ...all.filter((round) => !isFirst(round))]
}

/** What the API decides of a match when it changes: whether it moved, and whether it is postponed. */
type Told = Pick<Fixture, 'moved_at' | 'moved_from' | 'postponed_at'>

/**
 * Whether a match moved or is postponed, as the API answers when its day,
 * time or field change, or when it is postponed: only it decides. Nothing
 * when the answer doesn't say.
 */
function readTold(response: unknown, fixtureId: number): Told {
  const data = isRecord(response) && isRecord(response.data) ? response.data : null

  if (data?.id !== fixtureId) {
    return {}
  }

  const { moved_at: at, moved_from: from, postponed_at: postponed } = data
  const told: Told = isNullableString(postponed) ? { postponed_at: postponed } : {}

  if (typeof at === 'string' && isFields(from)) {
    return { ...told, moved_at: at, moved_from: plain(from) }
  }

  return at === null ? { ...told, moved_at: null, moved_from: null } : told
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

    const answered = isRecord(response) && isFixtures(response.data) ? response.data : undefined
    const regular = () => fixtures.filter((fixture) => !isPlayoff(complete(fixture)))

    if (change.kind === 'delete-playoffs') {
      return regular()
    }

    if (change.kind === 'generate' || change.kind === 'create-playoffs') {
      return answered ?? fixtures
    }

    // A playoff result can make, change or undo the next match: the API
    // answers with all the playoff matches.
    if (answered) {
      return inOrder([...regular(), ...answered])
    }

    const told = readTold(response, change.fixtureId)

    return inOrder(
      fixtures.map((fixture) =>
        fixture.id === change.fixtureId
          ? { ...fixture, ...change.changed(fixture), ...told }
          : fixture,
      ),
    )
  })
}
