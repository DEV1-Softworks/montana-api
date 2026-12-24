import { describe, expect, it } from 'vitest'
import { AMERICAN_FOOTBALL, FLAG_FOOTBALL, SOCCER, sportName, sportRules, SPORTS } from '../sports'

describe('sports', () => {
  // The API's App\\Enums\\Sport and the README have the same codes.
  it('keep their codes', () => {
    expect(SPORTS).toEqual([
      { value: 1, label: 'Fútbol soccer' },
      { value: 2, label: 'Fútbol americano' },
      { value: 3, label: 'Flag football' },
    ])
    expect([SOCCER, AMERICAN_FOOTBALL, FLAG_FOOTBALL]).toEqual([1, 2, 3])
  })

  it('are named, soccer when the API did not say yet', () => {
    expect(sportName(1)).toBe('Fútbol soccer')
    expect(sportName(2)).toBe('Fútbol americano')
    expect(sportName(3)).toBe('Flag football')
    expect(sportName(undefined)).toBe('Fútbol soccer')
    expect(sportName(9)).toBeNull()
  })

  it('have their own rules', () => {
    expect(sportRules(SOCCER)).toEqual({
      scoreName: 'goles',
      pointsForWin: 3,
      noShowScore: 3,
      hasPenalties: true,
      playoffsName: 'liguilla',
      scoreSingular: 'gol',
      scorersName: 'goleadores',
      hasCards: true,
      matchStatsName: 'Goles y tarjetas',
      tournamentStatsName: 'Goleadores y tarjetas',
      difference: { short: 'DG', name: 'diferencia de goles', meaning: 'diferencia de goles' },
    })
    expect(sportRules(AMERICAN_FOOTBALL)).toEqual({
      scoreName: 'puntos',
      pointsForWin: 2,
      noShowScore: 1,
      hasPenalties: false,
      playoffsName: 'postemporada',
      scoreSingular: 'punto',
      scorersName: 'anotadores',
      hasCards: false,
      matchStatsName: 'Puntos por jugador',
      tournamentStatsName: 'Anotadores',
      difference: {
        short: 'AVG',
        name: 'average',
        meaning: 'average, los puntos a favor menos los puntos en contra',
      },
    })
  })

  it('count flag football as American football', () => {
    expect(sportRules(FLAG_FOOTBALL)).toBe(sportRules(AMERICAN_FOOTBALL))
  })

  it('go by soccer’s when the sport is unknown', () => {
    expect(sportRules(undefined)).toBe(sportRules(SOCCER))
    expect(sportRules(9)).toBe(sportRules(SOCCER))
  })
})
