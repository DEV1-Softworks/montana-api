import { describe, expect, it } from 'vitest'
import {
  calendarDate,
  formatDate,
  formatDateTime,
  formatDay,
  isCalendarDate,
  isHttpsUrl,
  mapUrl,
  mexicanPhone,
  parseCoordinates,
  safeExternalUrl,
} from '../format'

describe('formatDate', () => {
  it.each(['2023-08-19', '2023-08-19 00:00:00', '2023-08-19T23:59:59Z'])(
    'reads %s as the calendar day it names',
    (value) => {
      expect(formatDate(value)).toBe('19 de agosto de 2023')
    },
  )

  it.each(['', 'ayer', '19/08/2023', '2023-02-30', '2023-13-01'])(
    'gives nothing for %j',
    (value) => {
      expect(formatDate(value)).toBeNull()
    },
  )
})

describe('formatDay', () => {
  it('gives the day of the week too', () => {
    expect(formatDay('2027-01-16')).toBe('sábado, 16 de enero')
    expect(formatDay('2027-02-30')).toBeNull()
  })
})

describe('calendarDate', () => {
  it("gives the day in the phone's time zone, as date fields use", () => {
    expect(calendarDate(new Date(2026, 11, 5, 23, 59))).toBe('2026-12-05')
    expect(calendarDate(new Date(2027, 0, 9, 0, 0))).toBe('2027-01-09')
  })

  it('is today by default', () => {
    expect(calendarDate()).toBe(calendarDate(new Date()))
  })
})

describe('formatDateTime', () => {
  it('names the day and the time', () => {
    const text = formatDateTime(new Date(2026, 11, 4, 10, 32).getTime())

    expect(text).toContain('2026')
    expect(text).toContain('10:32')
  })
})

describe('safeExternalUrl', () => {
  it.each(['https://example.com/reglamento.pdf', 'http://example.com/'])('allows %s', (url) => {
    expect(safeExternalUrl(url)).toBe(url)
  })

  it.each([
    'javascript:alert(1)',
    ' javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    '/reglamento.pdf',
    '',
  ])('refuses %j', (url) => {
    expect(safeExternalUrl(url)).toBeNull()
  })
})

describe('isHttpsUrl', () => {
  it.each([
    'https://example.com/reglamento.pdf',
    'HTTPS://example.com',
    'https://example.com:8443/a?b=c#d',
  ])('takes %s', (url) => {
    expect(isHttpsUrl(url)).toBe(true)
  })

  it.each([
    'http://example.com/reglamento.pdf',
    'example.com/reglamento.pdf',
    'https:example.com',
    'https://',
    'https://exa mple.com',
    'https://[',
    ' https://example.com',
    'javascript:alert(1)',
    '',
  ])('refuses %j', (url) => {
    expect(isHttpsUrl(url)).toBe(false)
  })
})

describe('mapUrl', () => {
  it('opens the coordinates in a maps search', () => {
    expect(mapUrl('25.6866', ' -100.3161 ')).toBe(
      'https://www.google.com/maps/search/?api=1&query=25.6866%2C-100.3161',
    )
    expect(mapUrl('0', '0')).toBe('https://www.google.com/maps/search/?api=1&query=0%2C0')
  })

  it.each([
    ['', ''],
    ['25.6866', ''],
    ['norte', '-100.3161'],
    ['91', '0'],
    ['0', '-181'],
    ['Infinity', '0'],
  ])('gives nothing for %j, %j', (latitude, longitude) => {
    expect(mapUrl(latitude, longitude)).toBeNull()
  })
})

describe('isCalendarDate', () => {
  it('takes a day that exists, as date fields give it', () => {
    expect(isCalendarDate('2024-02-29')).toBe(true)
  })

  it.each(['', '2023-02-29', '2023-13-01', '2023-08-19 00:00:00', '19/08/2023'])(
    'refuses %j',
    (value) => {
      expect(isCalendarDate(value)).toBe(false)
    },
  )
})

describe('mexicanPhone', () => {
  it.each(['5512345678', '55 1234 5678', '(55) 1234-5678', '55.1234.5678', '+52 55 1234 5678'])(
    'reads %j as ten digits',
    (text) => {
      expect(mexicanPhone(text)).toBe('5512345678')
    },
  )

  it.each(['', '55 1234 567', '55 1234 56789', '+1 555 123 4567', '55-1234-567a', '+5255123456'])(
    'refuses %j',
    (text) => {
      expect(mexicanPhone(text)).toBeNull()
    },
  )
})

describe('parseCoordinates', () => {
  it.each([
    '19.4326, -99.1332',
    '19.4326,-99.1332',
    '19.4326 -99.1332',
    ' (19.4326, -99.1332) ',
    '+19.43260, -99.13320',
  ])('reads %j as maps apps copy it', (text) => {
    expect(parseCoordinates(text)).toEqual({ latitude: '19.4326', longitude: '-99.1332' })
  })

  it('takes whole degrees, up to the edges', () => {
    expect(parseCoordinates('-90, 180')).toEqual({ latitude: '-90', longitude: '180' })
  })

  it.each([
    '',
    '19.4326',
    '19.4326, ',
    '19.4326, -99.1332, 5',
    '19,4326, -99,1332',
    'norte, sur',
    '90.1, 0',
    '0, -180.1',
    '-99.1332, 19.4326',
  ])('refuses %j', (text) => {
    expect(parseCoordinates(text)).toBeNull()
  })
})
