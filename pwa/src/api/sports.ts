import type { CodeOption } from './profileCodes'

/**
 * The sports a team can play and a tournament can be of. The codes match
 * the API's App\Enums\Sport and the README: never renumber them, because
 * saved teams and tournaments keep theirs.
 */
export const SOCCER = 1
export const AMERICAN_FOOTBALL = 2

export const SPORTS: readonly CodeOption[] = [
  { value: SOCCER, label: 'Fútbol soccer' },
  { value: AMERICAN_FOOTBALL, label: 'Fútbol americano' },
]

/**
 * What a sport code means; null for one this version doesn't know. Teams
 * and tournaments saved before the API sent it have none: soccer was the
 * only sport then.
 */
export function sportName(code: number | undefined): string | null {
  return SPORTS.find(({ value }) => value === (code ?? SOCCER))?.label ?? null
}

/** What differs between sports. The API decides it: this is how the app words it. */
export interface SportRules {
  /** What a team scores, in a sentence: "goles". */
  scoreName: string
  /** What a win is worth in the standings. A draw is always worth 1. */
  pointsForWin: number
  /** The score a team wins by when its rival doesn't show up, to none. */
  noShowScore: number
  /** Whether a playoff match that ends in a draw goes to penalties; if not, it is played until someone wins. */
  hasPenalties: boolean
  /** What its knockout rounds are called, in a sentence. A feminine noun: "la liguilla". */
  playoffsName: string
  /** The standings' column for what a team scored less what it let in. */
  difference: {
    /** Its heading: "DG". */
    short: string
    /** What it is called, in a sentence: "diferencia de goles". */
    name: string
    /** What the heading stands for, in a sentence, for whoever doesn't know it. */
    meaning: string
  }
}

const SOCCER_RULES: SportRules = {
  scoreName: 'goles',
  pointsForWin: 3,
  noShowScore: 3,
  hasPenalties: true,
  playoffsName: 'liguilla',
  difference: { short: 'DG', name: 'diferencia de goles', meaning: 'diferencia de goles' },
}

const AMERICAN_FOOTBALL_RULES: SportRules = {
  scoreName: 'puntos',
  pointsForWin: 2,
  noShowScore: 1,
  hasPenalties: false,
  playoffsName: 'postemporada',
  // American football tables call it the average, though it is a difference.
  difference: {
    short: 'AVG',
    name: 'average',
    meaning: 'average, los puntos a favor menos los puntos en contra',
  },
}

/** A sport's rules. One this version doesn't know, or none, goes by soccer's. */
export function sportRules(code: number | undefined): SportRules {
  return code === AMERICAN_FOOTBALL ? AMERICAN_FOOTBALL_RULES : SOCCER_RULES
}
