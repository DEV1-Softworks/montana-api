import type { CodeOption } from './profileCodes'

/**
 * How a tournament can be played. The codes match the API's
 * App\Enums\TournamentFormat and the README: never renumber them, because
 * saved tournaments keep theirs.
 */
export const TOURNAMENT_FORMATS: readonly CodeOption[] = [
  { value: 1, label: 'Todos contra todos, una vuelta' },
  { value: 2, label: 'Todos contra todos, ida y vuelta' },
]

/** What a format code means; null for none, or one this version doesn't know. */
export function formatName(code: number | null | undefined): string | null {
  return TOURNAMENT_FORMATS.find(({ value }) => value === code)?.label ?? null
}
