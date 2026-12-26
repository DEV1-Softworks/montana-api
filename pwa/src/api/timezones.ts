import { calendarDate } from '@/lib/format'

/**
 * The time zones a league can play in. A match's time is the one on the
 * clock at its field, and its league's time zone says which clock that is:
 * a team's calendar needs it to show the match at the right hour on every
 * phone. The values match the API's App\Enums\LeagueTimezone and the
 * README: never rename them, because saved leagues keep theirs.
 *
 * Montana is only offered in Mexico for now, so these are Mexico's: its
 * four zones, and the two along the northern border that change their
 * clocks with the United States.
 */
export interface TimezoneOption {
  value: string
  /** Its name and where it is kept, for a list to pick from. */
  label: string
  /** Its name alone: "Centro". */
  name: string
}

export const CENTRAL_TIMEZONE = 'America/Mexico_City'

/** The one a league has until it says otherwise: where most leagues are. */
export const DEFAULT_TIMEZONE = CENTRAL_TIMEZONE

export const TIMEZONES: readonly TimezoneOption[] = [
  {
    value: CENTRAL_TIMEZONE,
    name: 'Centro',
    label: 'Centro: Ciudad de México, Guadalajara, Monterrey',
  },
  { value: 'America/Cancun', name: 'Sureste', label: 'Sureste: Quintana Roo' },
  {
    value: 'America/Mazatlan',
    name: 'Pacífico',
    label: 'Pacífico: Sonora, Sinaloa, Nayarit, Baja California Sur',
  },
  { value: 'America/Tijuana', name: 'Noroeste', label: 'Noroeste: Baja California' },
  {
    value: 'America/Matamoros',
    name: 'Frontera noreste',
    label: 'Frontera noreste: Nuevo Laredo, Reynosa, Matamoros',
  },
  {
    value: 'America/Ciudad_Juarez',
    name: 'Ciudad Juárez',
    label: 'Ciudad Juárez y municipios vecinos',
  },
]

/**
 * A time zone's name; null for one this version doesn't know. A league
 * saved before the API sent it has none: all were in the centre's then.
 */
export function timezoneName(value: string | undefined): string | null {
  return TIMEZONES.find((each) => each.value === (value ?? DEFAULT_TIMEZONE))?.name ?? null
}

/**
 * The day it is at a league's fields, "2027-01-16", whatever day it is on
 * this phone: a match's day passes when it does there. A league saved
 * before the API sent its time zone is in the centre's, like all then.
 */
export function leagueDay(timezone: string | undefined, now: Date = new Date()): string {
  return calendarDate(now, timezone ?? DEFAULT_TIMEZONE)
}

/**
 * The other names phones give the same clocks, each with the one offered
 * here: a phone in Hermosillo says so, not Mazatlán.
 */
const SAME_CLOCK: Readonly<Record<string, string>> = {
  'America/Monterrey': CENTRAL_TIMEZONE,
  'America/Merida': CENTRAL_TIMEZONE,
  'America/Bahia_Banderas': CENTRAL_TIMEZONE,
  'America/Chihuahua': CENTRAL_TIMEZONE,
  'America/Hermosillo': 'America/Mazatlan',
  'America/Ensenada': 'America/Tijuana',
  'America/Santa_Isabel': 'America/Tijuana',
  'America/Ojinaga': 'America/Matamoros',
}

/**
 * The time zone to start a new league with: the one this device is in,
 * when it is one of these, since most people create the league where it
 * plays. Otherwise the usual one.
 */
export function deviceTimezone(): string {
  let device: string | undefined

  try {
    device = new Intl.DateTimeFormat().resolvedOptions().timeZone
  } catch {
    // A browser that can't tell where it is.
  }

  const offered = SAME_CLOCK[device ?? ''] ?? device

  return TIMEZONES.some((each) => each.value === offered) ? (offered as string) : DEFAULT_TIMEZONE
}
