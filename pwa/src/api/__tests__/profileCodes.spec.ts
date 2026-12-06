import { describe, expect, it } from 'vitest'
import {
  BLOOD_TYPES,
  GENDERS,
  knownCode,
  MEXICAN_STATES,
  MEXICO,
  STATES_BY_NAME,
} from '../profileCodes'

// The API keeps the same codes (App\Enums): these pin them down.
describe('profile codes', () => {
  it('numbers blood types from A+ to O−', () => {
    expect(BLOOD_TYPES.map(({ value, label }) => `${value} ${label}`)).toEqual([
      '1 A+',
      '2 A−',
      '3 B+',
      '4 B−',
      '5 AB+',
      '6 AB−',
      '7 O+',
      '8 O−',
    ])
  })

  it('numbers genders', () => {
    expect(GENDERS).toEqual([
      { value: 1, label: 'Masculino' },
      { value: 2, label: 'Femenino' },
    ])
  })

  it('knows Mexico by its calling code', () => {
    expect(MEXICO).toBe(52)
  })

  it('numbers the 32 states by their INEGI code', () => {
    expect(MEXICAN_STATES.map(({ value }) => value)).toEqual(
      Array.from({ length: 32 }, (_, index) => index + 1),
    )
    expect(new Set(MEXICAN_STATES.map(({ label }) => label)).size).toBe(32)
    expect(MEXICAN_STATES.find(({ value }) => value === 9)?.label).toBe('Ciudad de México')
    expect(MEXICAN_STATES.find(({ value }) => value === 15)?.label).toBe('Estado de México')
    expect(MEXICAN_STATES.find(({ value }) => value === 19)?.label).toBe('Nuevo León')
  })

  it('offers the states in alphabetical order', () => {
    const names = STATES_BY_NAME.map(({ label }) => label)

    expect(names).toHaveLength(32)
    expect(names.slice(0, 9)).toEqual([
      'Aguascalientes',
      'Baja California',
      'Baja California Sur',
      'Campeche',
      'Chiapas',
      'Chihuahua',
      'Ciudad de México',
      'Coahuila',
      'Colima',
    ])
    expect(names.indexOf('Estado de México')).toBe(names.indexOf('Durango') + 1)
    expect(names.at(-1)).toBe('Zacatecas')
  })

  it.each([
    [7, 7],
    ['7', 7],
    [' 8 ', 8],
    [0, null],
    [9, null],
    ['O+', null],
    ['', null],
    [null, null],
    [undefined, null],
  ])('reads a saved blood type %j as %j', (saved, code) => {
    expect(knownCode(BLOOD_TYPES, saved)).toBe(code)
  })
})
