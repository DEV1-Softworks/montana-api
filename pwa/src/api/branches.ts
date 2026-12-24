import type { CodeOption } from './profileCodes'
import { FLAG_FOOTBALL } from './sports'

/**
 * The branches a team can play in and a tournament can be of: who its
 * players are. The codes match the API's App\Enums\Branch and the README:
 * never renumber them, because saved teams and tournaments keep theirs.
 */
export const MALE = 1
export const FEMALE = 2
/** Men and women on one team. */
export const MIXED = 3

export const BRANCHES: readonly CodeOption[] = [
  { value: MALE, label: 'Varonil' },
  { value: FEMALE, label: 'Femenil' },
  { value: MIXED, label: 'Mixta' },
]

/**
 * The branches a sport has, as the API decides: only flag football is
 * played by men and women on one team. Without a sport, the ones all have.
 */
export function branchesOf(sport: number | null | undefined): readonly CodeOption[] {
  return sport === FLAG_FOOTBALL ? BRANCHES : BRANCHES.filter(({ value }) => value !== MIXED)
}

/**
 * What a branch code means, as a line of its own: "Rama varonil". Null for
 * none, which is all the teams and tournaments made before there were
 * branches have, and for one this version doesn't know.
 */
export function branchName(code: number | null | undefined): string | null {
  const branch = BRANCHES.find(({ value }) => value === code)

  return branch ? `Rama ${branch.label.toLowerCase()}` : null
}
