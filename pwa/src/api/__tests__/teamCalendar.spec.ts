import { describe, expect, it } from 'vitest'
import { teamRex } from '@/__tests__/api'
import { jsonResponse, mockFetch, sentHeaders } from '@/__tests__/helpers'
import { readCache, writeCache } from '@/lib/cache'
import { ApiError } from '@/lib/http'
import {
  calendarAddress,
  googleCalendarAddress,
  rememberCalendar,
  subscribeAddress,
  turnCalendarOff,
  turnCalendarOn,
} from '../teamCalendar'
import { teamCacheKey, type Team } from '../teams'

const TOKEN = 'abcdefghijklmnopqrstuvwxyz012345'

describe('a team’s calendar', () => {
  it('is turned on at the API, which answers the team with its token', async () => {
    const fetchMock = mockFetch(() =>
      jsonResponse(200, {
        success: true,
        message: 'Calendario activado correctamente.',
        data: { ...teamRex, calendar_token: TOKEN },
      }),
    )

    await expect(turnCalendarOn('1|abc', 7)).resolves.toEqual({ ...teamRex, calendar_token: TOKEN })

    const [url, init] = fetchMock.mock.calls[0]!
    expect(String(url)).toMatch(/\/teams\/7\/calendar$/)
    expect(init?.method).toBe('PUT')
    // Nothing to say but which team: the address is the API's to make.
    expect(init?.body ?? null).toBeNull()
    expect(sentHeaders(fetchMock).Authorization).toBe('Bearer 1|abc')
  })

  it('is turned off at the API, which answers the team without one', async () => {
    const fetchMock = mockFetch(() =>
      jsonResponse(200, { success: true, data: { ...teamRex, calendar_token: null } }),
    )

    await expect(turnCalendarOff('1|abc', 7)).resolves.toEqual({ ...teamRex, calendar_token: null })

    const [url, init] = fetchMock.mock.calls[0]!
    expect(String(url)).toMatch(/\/teams\/7\/calendar$/)
    expect(init?.method).toBe('DELETE')
  })

  it('tells when the API refuses', async () => {
    mockFetch(() => jsonResponse(403, { success: false, message: 'Solo el capitán.' }))

    await expect(turnCalendarOn('1|abc', 7)).rejects.toBeInstanceOf(ApiError)
    await expect(turnCalendarOff('1|abc', 7)).rejects.toMatchObject({ status: 403 })
  })

  it('remembers what the API answered in the saved team, and keeps the rest of it', async () => {
    const renamed = { ...teamRex, team_name: 'Rex FC' }
    await writeCache<Team | null>(teamCacheKey(7), renamed)

    await rememberCalendar({ id: 7, calendar_token: TOKEN })
    await expect(readCache(teamCacheKey(7))).resolves.toMatchObject({
      data: { ...renamed, calendar_token: TOKEN },
    })

    // An answer without one is a calendar that is off.
    await rememberCalendar({ id: 7 })
    await expect(readCache(teamCacheKey(7))).resolves.toMatchObject({
      data: { ...renamed, calendar_token: null },
    })
  })

  it('leaves alone a team that isn’t saved, or that is known to be gone', async () => {
    await rememberCalendar({ id: 7, calendar_token: TOKEN })
    await expect(readCache(teamCacheKey(7))).resolves.toBeUndefined()

    await writeCache<Team | null>(teamCacheKey(7), null)
    await rememberCalendar({ id: 7, calendar_token: TOKEN })
    await expect(readCache(teamCacheKey(7))).resolves.toMatchObject({ data: null })
  })

  it('has its address at the API, on the site the app is open at', () => {
    expect(calendarAddress(TOKEN, 'https://montana.example')).toBe(
      `https://montana.example/api/v1/public/teams/${TOKEN}/calendar.ics`,
    )
    expect(calendarAddress(TOKEN)).toBe(
      `${window.location.origin}/api/v1/public/teams/${TOKEN}/calendar.ics`,
    )
  })

  it('is offered to calendars as a webcal address, whatever the site is served over', () => {
    expect(
      subscribeAddress(`https://montana.example/api/v1/public/teams/${TOKEN}/calendar.ics`),
    ).toBe(`webcal://montana.example/api/v1/public/teams/${TOKEN}/calendar.ics`)
    expect(subscribeAddress('http://localhost:8000/a.ics')).toBe('webcal://localhost:8000/a.ics')
  })

  it('is handed to Google Calendar as one piece of its own address', () => {
    const address = googleCalendarAddress(
      'https://montana.example/api/v1/public/teams/abc/calendar.ics',
    )
    const url = new URL(address)

    expect(url.origin + url.pathname).toBe('https://calendar.google.com/calendar/render')
    expect([...url.searchParams]).toEqual([
      ['cid', 'webcal://montana.example/api/v1/public/teams/abc/calendar.ics'],
    ])
    expect(address).toContain('cid=webcal%3A%2F%2Fmontana.example%2F')
  })
})
