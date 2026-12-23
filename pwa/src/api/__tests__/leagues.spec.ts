import { describe, expect, it } from 'vitest'
import { isProxy, reactive } from 'vue'
import { ligaNorte } from '@/__tests__/api'
import { readCache, writeCache } from '@/lib/cache'
import type { OutboxEntry } from '@/lib/db'
import type { NewChange } from '@/lib/outbox'
import {
  createLeague,
  deleteLeague,
  LEAGUES_KEY,
  leaguesWithPendingChanges,
  updateLeague,
  updateSavedLeagues,
  type League,
  type LeagueFields,
} from '../leagues'
import { updateSavedData } from '../saved'
import { createTournament } from '../tournaments'

const sur: LeagueFields = {
  league_name: 'Liga Sur',
  address: 'Calle 5, Saltillo',
  latitude: '25.4232',
  longitude: '-101.0053',
}

/** Liga Sur as the API answers once Ana (id 1) creates it. */
const surCreated: League = { ...sur, id: 4, responsible_user_id: 1 }

let queuedCount = 0

/** A change as the outbox keeps it while it waits to be sent. */
function queued(change: NewChange): OutboxEntry {
  queuedCount += 1

  return {
    ...change,
    id: `change-${queuedCount}`,
    idempotencyKey: `key-${queuedCount}`,
    createdAt: queuedCount,
    attempts: 0,
    status: 'pending',
  }
}

function created(league: unknown): unknown {
  return { success: true, message: 'Liga creada correctamente', data: league }
}

async function savedLeagues(): Promise<League[] | undefined> {
  return (await readCache<League[]>(LEAGUES_KEY))?.data
}

describe('league changes for the outbox', () => {
  it('creates, replaces and deletes a league', () => {
    expect(createLeague(sur)).toEqual({
      method: 'POST',
      path: '/leagues',
      body: sur,
      label: 'Crear la liga Liga Sur',
    })
    expect(updateLeague(3, sur)).toEqual({
      method: 'PUT',
      path: '/leagues/3',
      body: sur,
      label: 'Guardar la liga Liga Sur',
    })
    expect(deleteLeague(3, 'Liga Norte')).toEqual({
      method: 'DELETE',
      path: '/leagues/3',
      label: 'Eliminar la liga Liga Norte',
    })
  })

  it('keeps a plain copy of just the fields, which IndexedDB can store', () => {
    const form = reactive({ ...surCreated })

    for (const change of [createLeague(form), updateLeague(4, form)]) {
      expect(isProxy(change.body)).toBe(false)
      expect(change.body).toEqual(sur)
    }
  })
})

describe('a league’s time zone', () => {
  const inTijuana = { ...sur, timezone: 'America/Tijuana' }

  it('is sent with the league when it is known', () => {
    expect(createLeague(inTijuana).body).toEqual(inTijuana)
    expect(updateLeague(3, inTijuana).body).toEqual(inTijuana)
  })

  it('is left out when it isn’t, so the API keeps the one the league has', () => {
    expect(createLeague(sur).body).not.toHaveProperty('timezone')
    expect(updateLeague(3, { ...sur, timezone: undefined }).body).not.toHaveProperty('timezone')
  })

  it('shows on a league created or changed on this device, before it is sent', () => {
    expect(
      leaguesWithPendingChanges(
        [ligaNorte],
        [
          queued(updateLeague(3, { ...ligaNorte, timezone: 'America/Cancun' })),
          queued(createLeague(inTijuana)),
        ],
      ).map(({ league_name: name, timezone, pending }) => [name, timezone, pending]),
    ).toEqual([
      ['Liga Norte', 'America/Cancun', true],
      ['Liga Sur', 'America/Tijuana', true],
    ])
  })

  it('still reads a change queued before leagues had one', () => {
    // As an older version of the app left it in the outbox.
    expect(
      leaguesWithPendingChanges(
        [{ ...ligaNorte, timezone: 'America/Cancun' }],
        [queued(updateLeague(3, sur))],
      ),
    ).toMatchObject([{ league_name: 'Liga Sur', timezone: 'America/Cancun', pending: true }])
  })

  it('ignores a change whose time zone is not text', () => {
    const broken = { ...queued(updateLeague(3, sur)), body: { ...sur, timezone: 6 } }

    expect(leaguesWithPendingChanges([ligaNorte], [broken])).toMatchObject([
      { league_name: 'Liga Norte', pending: false },
    ])
  })

  it('is kept in the saved league once the API accepts the change', async () => {
    await writeCache(LEAGUES_KEY, [ligaNorte])

    await updateSavedLeagues(
      queued(updateLeague(3, { ...ligaNorte, timezone: 'America/Cancun' })),
      {
        success: true,
      },
    )
    await expect(savedLeagues()).resolves.toEqual([{ ...ligaNorte, timezone: 'America/Cancun' }])

    // A change that doesn't say leaves it as it was.
    await updateSavedLeagues(queued(updateLeague(3, { ...sur })), { success: true })
    await expect(savedLeagues()).resolves.toEqual([
      { ...ligaNorte, ...sur, timezone: 'America/Cancun' },
    ])
  })
})

describe('the leagues with the changes waiting to be sent', () => {
  const norteListed = { ...ligaNorte, key: '3', pending: false }

  it('lists the saved leagues as they are when nothing is waiting', () => {
    expect(leaguesWithPendingChanges([ligaNorte], [])).toEqual([norteListed])
  })

  it('adds the ones being created, without an id, after the saved ones', () => {
    const creation = queued(createLeague(sur))

    expect(leaguesWithPendingChanges([ligaNorte], [creation])).toEqual([
      norteListed,
      { ...sur, key: creation.id, pending: true },
    ])
  })

  it('shows a changed league with its new fields and the same responsible user', () => {
    expect(leaguesWithPendingChanges([ligaNorte], [queued(updateLeague(3, sur))])).toEqual([
      { ...ligaNorte, ...sur, key: '3', pending: true },
    ])
  })

  it('applies the changes in the order they were made', () => {
    const changes = [
      queued(updateLeague(3, sur)),
      queued(updateLeague(3, { ...sur, league_name: 'Liga Centro' })),
    ]

    expect(leaguesWithPendingChanges([ligaNorte], changes)).toEqual([
      expect.objectContaining({ league_name: 'Liga Centro' }),
    ])
    expect(
      leaguesWithPendingChanges(
        [ligaNorte, surCreated],
        [...changes, queued(deleteLeague(3, 'Liga Centro'))],
      ),
    ).toEqual([expect.objectContaining({ key: '4', pending: false })])
  })

  it('ignores leagues it does not have, changes it cannot read and other changes', () => {
    const others = [
      queued(updateLeague(99, sur)),
      queued(deleteLeague(99, 'Otra')),
      queued({ ...createLeague(sur), body: { league_name: 'Sin datos' } }),
      queued({ ...updateLeague(3, sur), body: null }),
      queued({ ...updateLeague(3, sur), method: 'POST' }),
      queued({ ...createLeague(sur), method: 'PUT' }),
      queued(
        createTournament(3, {
          tournament_name: 'Clausura',
          sport: 1,
          description: 'Liguilla.',
          rules_url: 'https://example.com',
          start_date: '2027-01-16',
          format: 1,
        }),
      ),
    ]

    expect(leaguesWithPendingChanges([ligaNorte], others)).toEqual([norteListed])
  })
})

describe('keeping the saved leagues up to date', () => {
  it('adds a new league as the API answers once it creates it', async () => {
    await writeCache(LEAGUES_KEY, [ligaNorte])
    const creation = queued(createLeague(sur))

    await updateSavedLeagues(creation, created(surCreated))
    // Told twice (a retry answered from the API's memory): still there once.
    await updateSavedLeagues(creation, created(surCreated))

    await expect(savedLeagues()).resolves.toEqual([ligaNorte, surCreated])
  })

  it('gives a changed league its new fields, and leaves the others alone', async () => {
    await writeCache(LEAGUES_KEY, [ligaNorte, surCreated])
    const centro = { ...sur, league_name: 'Liga Centro' }

    await updateSavedLeagues(queued(updateLeague(3, centro)), { success: true })

    await expect(savedLeagues()).resolves.toEqual([{ ...ligaNorte, ...centro }, surCreated])
  })

  it('takes a deleted league off', async () => {
    await writeCache(LEAGUES_KEY, [ligaNorte, surCreated])

    await updateSavedLeagues(queued(deleteLeague(3, 'Liga Norte')), { success: true })

    await expect(savedLeagues()).resolves.toEqual([surCreated])
  })

  it.each([
    ['nothing', undefined],
    ['no league', { success: true, message: 'Liga creada correctamente' }],
    ['something else', created({ id: 4, league_name: 'Liga Sur' })],
    ['a league of nobody', created({ ...sur, id: 4 })],
  ])('leaves the list alone when the API answers a creation with %s', async (_case, response) => {
    await writeCache(LEAGUES_KEY, [ligaNorte])

    await updateSavedLeagues(queued(createLeague(sur)), response)

    await expect(savedLeagues()).resolves.toEqual([ligaNorte])
  })

  it('does nothing for other changes, or when no leagues are saved on the device', async () => {
    await updateSavedLeagues(queued(createLeague(sur)), created(surCreated))
    await expect(savedLeagues()).resolves.toBeUndefined()

    await writeCache(LEAGUES_KEY, [ligaNorte])
    await updateSavedLeagues(
      queued({ method: 'POST', path: '/teams', body: {}, label: '' }),
      created(surCreated),
    )
    await expect(savedLeagues()).resolves.toEqual([ligaNorte])
  })

  it('is part of what the outbox does after every change it sends', async () => {
    await writeCache(LEAGUES_KEY, [ligaNorte])

    await updateSavedData(queued(createLeague(sur)), created(surCreated))

    await expect(savedLeagues()).resolves.toEqual([ligaNorte, surCreated])
  })
})
