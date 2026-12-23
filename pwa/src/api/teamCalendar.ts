import { updateCache } from '@/lib/cache'
import { API_BASE_URL, request } from '@/lib/http'
import { teamCacheKey, type Team } from './teams'

/**
 * A team's calendar: its matches at an address a phone's calendar
 * subscribes to, so they show there and move there when they move. The
 * address ends in a token only the API makes, and whoever has it reads the
 * matches without an account. The captain turns it on and off.
 */
function calendarPath(teamId: number): string {
  return `/teams/${teamId}/calendar`
}

/**
 * Turns a team's calendar on, straight at the API: there is no address
 * until it makes one. Returns the team, which has its token. A calendar
 * that was on keeps the address it had.
 */
export async function turnCalendarOn(token: string, teamId: number): Promise<Team> {
  const response = await request<{ data: Team }>(calendarPath(teamId), { method: 'PUT', token })

  return response.data
}

/** Turns a team's calendar off, for everyone who added it. Returns the team, without a token. */
export async function turnCalendarOff(token: string, teamId: number): Promise<Team> {
  const response = await request<{ data: Team }>(calendarPath(teamId), { method: 'DELETE', token })

  return response.data
}

/** Make the saved team say what the API answered about its calendar, so the screen shows it. */
export async function rememberCalendar(team: Pick<Team, 'id' | 'calendar_token'>): Promise<void> {
  await updateCache<Team | null>(teamCacheKey(team.id), (saved) =>
    saved ? { ...saved, calendar_token: team.calendar_token ?? null } : saved,
  )
}

/** Where a calendar reads the team's matches: the whole address, as it is copied. */
export function calendarAddress(token: string, origin = window.location.origin): string {
  return new URL(`${API_BASE_URL}/public/teams/${token}/calendar.ics`, origin).href
}

/**
 * The same address as phones and computers take it to offer adding the
 * calendar: with `webcal:` in place of `https:`.
 */
export function subscribeAddress(address: string): string {
  return address.replace(/^https?:/, 'webcal:')
}

/**
 * Google Calendar's page for adding a calendar by its address, with this
 * one filled in. Google doesn't open `webcal:` links by itself, and its
 * app has no place to paste one.
 */
export function googleCalendarAddress(address: string): string {
  return `https://calendar.google.com/calendar/render?cid=${encodeURIComponent(subscribeAddress(address))}`
}
