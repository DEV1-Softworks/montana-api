const dateFormat = new Intl.DateTimeFormat('es-MX', { dateStyle: 'long', timeZone: 'UTC' })
const dayFormat = new Intl.DateTimeFormat('es-MX', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC',
})
const dateTimeFormat = new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeStyle: 'short' })

/**
 * A calendar date from the API ("2023-08-19" or "2023-08-19 00:00:00"),
 * read as UTC so it never shifts a day with the phone's time zone. Null
 * when unreadable.
 */
function readDate(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value)

  if (!match) {
    return null
  }

  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const date = new Date(Date.UTC(year, month - 1, day))

  // Date.UTC rolls "2023-02-30" over into March: refuse dates that don't exist.
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return null
  }

  return date
}

/** A calendar date from the API as "19 de agosto de 2023". Null when unreadable. */
export function formatDate(value: string): string | null {
  const date = readDate(value)

  return date && dateFormat.format(date)
}

/** A calendar date from the API as "sábado, 16 de enero". Null when unreadable. */
export function formatDay(value: string): string | null {
  const date = readDate(value)

  return date && dayFormat.format(date)
}

/** A date field's value that is a real day, "2026-12-05": not empty, not "2026-02-30". */
export function isCalendarDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && formatDate(value) !== null
}

/** What tells the day in each time zone asked for; null for one the phone doesn't know. */
const zoneFormats = new Map<string, Intl.DateTimeFormat | null>()

function zoneFormat(timeZone: string): Intl.DateTimeFormat | null {
  if (!zoneFormats.has(timeZone)) {
    let format: Intl.DateTimeFormat | null = null

    try {
      format = new Intl.DateTimeFormat('en-US', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      })
    } catch {
      // A phone too old to know the time zone by that name.
    }

    zoneFormats.set(timeZone, format)
  }

  return zoneFormats.get(timeZone) ?? null
}

/**
 * The calendar day of a moment, "2026-12-05", as date fields use: the one
 * it is in a time zone ("America/Tijuana"), or in the phone's when none is
 * given, or the phone doesn't know the one that is.
 */
export function calendarDate(moment: Date = new Date(), timeZone?: string): string {
  const pad = (part: number) => String(part).padStart(2, '0')
  const format = timeZone === undefined ? null : zoneFormat(timeZone)

  if (format) {
    const parts = format.formatToParts(moment)
    const part = (type: string) => parts.find((each) => each.type === type)?.value

    return `${part('year')}-${part('month')}-${part('day')}`
  }

  return `${moment.getFullYear()}-${pad(moment.getMonth() + 1)}-${pad(moment.getDate())}`
}

/**
 * The ten digits of a Mexican phone number as people write it: "55 1234
 * 5678", "(55) 1234-5678" or "+52 55 1234 5678" all give "5512345678".
 * Null when it isn't ten digits.
 */
export function mexicanPhone(text: string): string | null {
  const digits = text.replace(/[\s().-]/g, '').replace(/^\+52/, '')

  return /^\d{10}$/.test(digits) ? digits : null
}

/** A moment (ms since the epoch) in the phone's time zone, e.g. "4 dic 2026, 10:32". */
export function formatDateTime(ms: number): string {
  return dateTimeFormat.format(new Date(ms))
}

/**
 * A link from the API that is safe to put in an href: only http(s). Data
 * entered by users must never become a `javascript:` link.
 */
export function safeExternalUrl(value: string): string | null {
  try {
    const url = new URL(value)

    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null
  } catch {
    return null
  }
}

/**
 * Whether what someone typed is a link the API takes where it asks for an
 * `https://` one, such as a tournament's rules.
 */
export function isHttpsUrl(value: string): boolean {
  if (!/^https:\/\/\S+$/i.test(value)) {
    return false
  }

  try {
    return new URL(value).protocol === 'https:'
  } catch {
    return false
  }
}

/** A link that opens the phone's maps app at these coordinates, or null if they are not valid. */
export function mapUrl(latitude: string, longitude: string): string | null {
  const lat = latitude.trim() === '' ? NaN : Number(latitude)
  const lng = longitude.trim() === '' ? NaN : Number(longitude)

  if (!(Math.abs(lat) <= 90) || !(Math.abs(lng) <= 180)) {
    return null
  }

  return `https://www.google.com/maps/search/?api=1&query=${lat}%2C${lng}`
}

/**
 * The coordinates in a text as maps apps copy them: "19.4326, -99.1332",
 * with or without the comma or parentheses around. Latitude goes first, as
 * in every maps app. Null when they aren't a place on Earth.
 */
export function parseCoordinates(text: string): { latitude: string; longitude: string } | null {
  const match = /^\(?\s*([-+]?\d+(?:\.\d+)?)(?:\s*,\s*|\s+)([-+]?\d+(?:\.\d+)?)\s*\)?$/.exec(
    text.trim(),
  )

  if (!match) {
    return null
  }

  const [latitude, longitude] = [Number(match[1]), Number(match[2])]

  return Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180
    ? { latitude: String(latitude), longitude: String(longitude) }
    : null
}
