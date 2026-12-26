import { readCache, writeCache } from '@/lib/cache'
import { request } from '@/lib/http'
import { moveOf, type Move } from './fixtures'
import { dayAtField, type TeamFixture } from './teamFixtures'

/** Where the moved matches of the user's teams are saved on the device. */
export const MOVED_FIXTURES_KEY = 'moved-fixtures'

/**
 * The matches still to be played that were moved or postponed, of the
 * teams the signed-in user captains or plays on, the latest change first.
 */
export async function fetchMovedFixtures(token: string): Promise<TeamFixture[]> {
  const response = await request<{ data: TeamFixture[] }>('/user/moved-fixtures', { token })

  return response.data
}

/**
 * Where the moves the user has seen are kept. On the device only: it goes
 * with the rest of the account's data when someone else signs in.
 */
export const SEEN_MOVES_KEY = 'seen-moves'

/**
 * A move of a match, or its postponement: moving it again is news again,
 * and so are postponing it and giving it a day after that.
 */
export function moveKey(fixture: Pick<TeamFixture, 'id' | 'moved_at' | 'postponed_at'>): string {
  return `${fixture.id}:${fixture.postponed_at ? `p${fixture.postponed_at}` : (fixture.moved_at ?? '')}`
}

export interface MoveNotice {
  key: string
  fixture: TeamFixture
  move: Move
}

/**
 * What the user has to be told: the moves and postponements they haven't
 * seen, of matches that are still to be played. The API leaves out the
 * ones whose day passed, and so does this: a copy saved on the device
 * yesterday still has them.
 */
export function moveNotices(
  fixtures: TeamFixture[],
  seen: string[],
  now: Date = new Date(),
): MoveNotice[] {
  return fixtures.flatMap((fixture) => {
    const move = moveOf(fixture, dayAtField(fixture, now))
    const key = moveKey(fixture)

    return move && !seen.includes(key) ? [{ key, fixture, move }] : []
  })
}

export async function readSeenMoves(): Promise<string[]> {
  return (await readCache<string[]>(SEEN_MOVES_KEY))?.data ?? []
}

/**
 * Remembers that the user saw a move, and returns all they have seen. The
 * ones no longer listed are forgotten: their matches were played, or moved
 * again.
 */
export async function markMoveSeen(key: string, listed: TeamFixture[]): Promise<string[]> {
  const current = new Set(listed.map(moveKey))
  const seen = [...new Set([...(await readSeenMoves()), key])].filter((each) => current.has(each))

  await writeCache(SEEN_MOVES_KEY, seen)

  return seen
}
