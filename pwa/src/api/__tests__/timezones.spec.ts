import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_TIMEZONE, deviceTimezone, timezoneName, TIMEZONES } from '../timezones'

/** Has the device say it is in a time zone, or fail to say. */
function deviceIn(timeZone: string | Error) {
  vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockImplementation(() => {
    if (timeZone instanceof Error) {
      throw timeZone
    }

    return { timeZone } as Intl.ResolvedDateTimeFormatOptions
  })
}

describe('time zones', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  // The API's App\\Enums\\LeagueTimezone and the README have the same values.
  it('keep their values', () => {
    expect(TIMEZONES.map(({ value, name }) => [value, name])).toEqual([
      ['America/Mexico_City', 'Centro'],
      ['America/Cancun', 'Sureste'],
      ['America/Mazatlan', 'Pacífico'],
      ['America/Tijuana', 'Noroeste'],
      ['America/Matamoros', 'Frontera noreste'],
      ['America/Ciudad_Juarez', 'Ciudad Juárez'],
    ])
    expect(DEFAULT_TIMEZONE).toBe('America/Mexico_City')
  })

  it('are listed by name and by where each is kept, the name first', () => {
    for (const { name, label } of TIMEZONES) {
      expect(label.startsWith(name)).toBe(true)
    }

    expect(new Set(TIMEZONES.map(({ label }) => label)).size).toBe(TIMEZONES.length)
  })

  it('are real: this device knows each of them', () => {
    for (const { value } of TIMEZONES) {
      expect(() => new Intl.DateTimeFormat('es-MX', { timeZone: value })).not.toThrow()
    }
  })

  it('are named, the centre’s when the API did not say yet', () => {
    expect(timezoneName('America/Tijuana')).toBe('Noroeste')
    expect(timezoneName(undefined)).toBe('Centro')
    expect(timezoneName('America/Bogota')).toBeNull()
  })

  it('start a new league where the device is, when that is one of them', () => {
    deviceIn('America/Tijuana')
    expect(deviceTimezone()).toBe('America/Tijuana')

    deviceIn('America/Cancun')
    expect(deviceTimezone()).toBe('America/Cancun')
  })

  it.each([
    ['America/Monterrey', 'America/Mexico_City'],
    ['America/Merida', 'America/Mexico_City'],
    ['America/Bahia_Banderas', 'America/Mexico_City'],
    ['America/Chihuahua', 'America/Mexico_City'],
    ['America/Hermosillo', 'America/Mazatlan'],
    ['America/Ensenada', 'America/Tijuana'],
    ['America/Santa_Isabel', 'America/Tijuana'],
    ['America/Ojinaga', 'America/Matamoros'],
  ])('take a device in %s as one in %s, which has the same clock', (device, offered) => {
    deviceIn(device)

    expect(deviceTimezone()).toBe(offered)
  })

  it('start in the centre’s for a device anywhere else, or one that can’t tell', () => {
    deviceIn('Europe/Madrid')
    expect(deviceTimezone()).toBe('America/Mexico_City')

    deviceIn('UTC')
    expect(deviceTimezone()).toBe('America/Mexico_City')

    deviceIn(new RangeError('No time zone'))
    expect(deviceTimezone()).toBe('America/Mexico_City')
  })
})
