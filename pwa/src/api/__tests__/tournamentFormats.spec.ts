import { describe, expect, it } from 'vitest'
import { formatName, TOURNAMENT_FORMATS } from '../tournamentFormats'

// The API keeps the same codes (App\Enums\TournamentFormat): these pin them down.
describe('tournament formats', () => {
  it('numbers them', () => {
    expect(TOURNAMENT_FORMATS).toEqual([
      { value: 1, label: 'Todos contra todos, una vuelta' },
      { value: 2, label: 'Todos contra todos, ida y vuelta' },
    ])
  })

  it.each([
    [2, 'Todos contra todos, ida y vuelta'],
    [3, null],
    [null, null],
    [undefined, null],
  ])('names the format %j as %j', (code, name) => {
    expect(formatName(code)).toBe(name)
  })
})
