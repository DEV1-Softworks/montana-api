import { describe, expect, it } from 'vitest'
import { isProxy, reactive } from 'vue'
import { torneoApertura } from '@/__tests__/api'
import { readCache, writeCache } from '@/lib/cache'
import type { OutboxEntry } from '@/lib/db'
import type { NewChange } from '@/lib/outbox'
import { leagueTournamentsKey, type Tournament } from '../leagues'
import { updateSavedData } from '../saved'
import {
  createTournament,
  deleteTournament,
  tournamentsWithPendingChanges,
  updateSavedTournaments,
  updateTournament,
  type TournamentFields,
} from '../tournaments'

const clausura: TournamentFields = {
  tournament_name: 'Clausura 2027',
  sport: 2,
  description: 'Liguilla a ida y vuelta.',
  rules_url: 'https://example.com/clausura.pdf',
  start_date: '2027-07-31',
  format: 2,
}

/** Clausura as the API answers once it creates it in Liga Norte (id 3). */
const clausuraCreated: Tournament = { ...clausura, id: 12, league_id: 3 }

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

function created(tournament: unknown): unknown {
  return { success: true, message: 'Torneo creado correctamente.', data: tournament }
}

async function savedTournaments(leagueId: number): Promise<Tournament[] | undefined> {
  return (await readCache<Tournament[]>(leagueTournamentsKey(leagueId)))?.data
}

describe('tournament changes for the outbox', () => {
  it('creates a tournament in the league of the address', () => {
    expect(createTournament(3, clausura)).toEqual({
      method: 'POST',
      path: '/leagues/3/tournaments',
      body: clausura,
      label: 'Crear el torneo Clausura 2027',
    })
  })

  it('replaces a tournament, keeping its league on the device', () => {
    expect(updateTournament(torneoApertura, clausura)).toEqual({
      method: 'PUT',
      path: '/tournaments/11',
      body: clausura,
      details: { league_id: 3 },
      label: 'Guardar el torneo Clausura 2027',
    })
  })

  it('deletes a tournament, with nothing to send but its address', () => {
    expect(deleteTournament(torneoApertura)).toEqual({
      method: 'DELETE',
      path: '/tournaments/11',
      details: { league_id: 3 },
      label: 'Eliminar el torneo Apertura 2027',
    })
  })

  it('keeps a plain copy of just the fields, which IndexedDB can store', () => {
    const form = reactive({ ...clausura, id: 99, league_id: 4 })

    for (const change of [createTournament(3, form), updateTournament(torneoApertura, form)]) {
      expect(isProxy(change.body)).toBe(false)
      expect(change.body).toEqual(clausura)
    }
  })
})

describe('a league’s tournaments with the changes waiting to be sent', () => {
  it('lists the saved tournaments as they are when nothing is waiting', () => {
    expect(tournamentsWithPendingChanges([torneoApertura], [], 3)).toEqual([
      {
        key: '11',
        id: 11,
        tournament_name: 'Apertura 2027',
        sport: 1,
        description: 'Torneo de 8 jornadas.',
        rules_url: 'https://example.com/reglamento.pdf',
        start_date: '2027-01-16',
        format: 1,
        pending: false,
      },
    ])
  })

  it('takes copies saved before tournaments had a start date and a format', () => {
    const older = { ...torneoApertura, start_date: undefined, format: undefined }

    expect(tournamentsWithPendingChanges([older as unknown as Tournament], [], 3)).toEqual([
      expect.objectContaining({ id: 11, start_date: null, format: null }),
    ])
  })

  it('adds the ones being created, without an id, after the saved ones', () => {
    const creation = queued(createTournament(3, clausura))

    expect(tournamentsWithPendingChanges([torneoApertura], [creation], 3)).toEqual([
      expect.objectContaining({ key: '11', pending: false }),
      { ...clausura, key: creation.id, pending: true },
    ])
  })

  it('shows a changed tournament with its new fields', () => {
    const change = queued(updateTournament(torneoApertura, clausura))

    expect(tournamentsWithPendingChanges([torneoApertura], [change], 3)).toEqual([
      { ...clausura, key: '11', id: 11, pending: true },
    ])
  })

  it('leaves out a tournament being deleted', () => {
    const deletion = queued(deleteTournament(torneoApertura))

    expect(tournamentsWithPendingChanges([torneoApertura], [deletion], 3)).toEqual([])
  })

  it('applies the changes in the order they were made', () => {
    const renamed = { ...clausura, tournament_name: 'Clausura 2028' }
    const changes = [
      queued(updateTournament(torneoApertura, clausura)),
      queued(updateTournament(torneoApertura, renamed)),
      queued(createTournament(3, clausura)),
    ]

    expect(
      tournamentsWithPendingChanges([torneoApertura], changes, 3).map(
        (listed) => listed.tournament_name,
      ),
    ).toEqual(['Clausura 2028', 'Clausura 2027'])

    // Changed and then deleted: gone, whatever was changed first.
    expect(
      tournamentsWithPendingChanges(
        [torneoApertura],
        [changes[0]!, queued(deleteTournament(torneoApertura))],
        3,
      ),
    ).toEqual([])
  })

  it('ignores changes to other leagues, and to tournaments it does not have', () => {
    const elsewhere = [
      queued(createTournament(4, clausura)),
      queued(updateTournament({ id: 11, league_id: 4 }, clausura)),
      queued(deleteTournament({ ...torneoApertura, league_id: 4 })),
      queued(updateTournament({ id: 99, league_id: 3 }, clausura)),
    ]

    expect(tournamentsWithPendingChanges([torneoApertura], elsewhere, 3)).toEqual([
      expect.objectContaining({ key: '11', tournament_name: 'Apertura 2027', pending: false }),
    ])
  })

  it('ignores queued changes it cannot read, and ones about something else', () => {
    const unreadable = [
      // Fields missing or of the wrong kind.
      queued({ ...createTournament(3, clausura), body: { tournament_name: 'Sin datos' } }),
      queued({ ...updateTournament(torneoApertura, clausura), body: null }),
      // Its league was not kept with the change.
      queued({ ...updateTournament(torneoApertura, clausura), details: undefined }),
      queued({ ...deleteTournament(torneoApertura), details: { league_id: '3' } }),
      // Other changes, even to addresses that look alike.
      queued({ method: 'POST', path: '/tournaments/11', details: { league_id: 3 }, label: '' }),
      queued({ method: 'PUT', path: '/leagues/3/tournaments', body: clausura, label: '' }),
      queued({ method: 'POST', path: '/teams', body: { team_name: 'Halcones' }, label: '' }),
    ]

    expect(tournamentsWithPendingChanges([torneoApertura], unreadable, 3)).toEqual([
      expect.objectContaining({ key: '11', tournament_name: 'Apertura 2027', pending: false }),
    ])
  })
})

describe('keeping the saved tournaments up to date', () => {
  it('adds a new tournament as the API answers once it creates it', async () => {
    await writeCache(leagueTournamentsKey(3), [torneoApertura])
    const creation = queued(createTournament(3, clausura))

    await updateSavedTournaments(creation, created(clausuraCreated))
    // Told twice (a retry answered from the API's memory): still there once.
    await updateSavedTournaments(creation, created(clausuraCreated))

    await expect(savedTournaments(3)).resolves.toEqual([torneoApertura, clausuraCreated])
  })

  it('gives a changed tournament its new fields, and leaves the others alone', async () => {
    await writeCache(leagueTournamentsKey(3), [torneoApertura, clausuraCreated])

    await updateSavedTournaments(queued(updateTournament(torneoApertura, clausura)), {
      success: true,
      message: 'Torneo actualizado correctamente.',
    })

    await expect(savedTournaments(3)).resolves.toEqual([
      { ...torneoApertura, ...clausura },
      clausuraCreated,
    ])
  })

  it('takes a deleted tournament off', async () => {
    await writeCache(leagueTournamentsKey(3), [torneoApertura, clausuraCreated])

    await updateSavedTournaments(queued(deleteTournament(torneoApertura)), { success: true })

    await expect(savedTournaments(3)).resolves.toEqual([clausuraCreated])
  })

  it('keeps when the list was fetched', async () => {
    const { storedAt } = await writeCache(leagueTournamentsKey(3), [torneoApertura])

    await updateSavedTournaments(queued(deleteTournament(torneoApertura)), { success: true })

    await expect(readCache(leagueTournamentsKey(3))).resolves.toMatchObject({ storedAt, data: [] })
  })

  it('only touches the league the change is about', async () => {
    await writeCache(leagueTournamentsKey(3), [torneoApertura])
    await writeCache(leagueTournamentsKey(4), [])

    await updateSavedTournaments(
      queued(createTournament(4, clausura)),
      created({ ...clausuraCreated, league_id: 4 }),
    )

    await expect(savedTournaments(3)).resolves.toEqual([torneoApertura])
    await expect(savedTournaments(4)).resolves.toEqual([{ ...clausuraCreated, league_id: 4 }])
  })

  it.each([
    ['nothing', undefined],
    ['no tournament', { success: true, message: 'Torneo creado correctamente.' }],
    ['something else', created({ id: 12, tournament_name: 'Clausura 2027' })],
    ['a web page', '<!doctype html>'],
  ])('leaves the list alone when the API answers a creation with %s', async (_case, response) => {
    await writeCache(leagueTournamentsKey(3), [torneoApertura])

    await updateSavedTournaments(queued(createTournament(3, clausura)), response)

    await expect(savedTournaments(3)).resolves.toEqual([torneoApertura])
  })

  it('does nothing for other changes, or when the league is not saved on the device', async () => {
    await writeCache(leagueTournamentsKey(3), [torneoApertura])

    await updateSavedTournaments(
      queued({ method: 'POST', path: '/teams', body: { team_name: 'Halcones' }, label: '' }),
      created(clausuraCreated),
    )
    await updateSavedTournaments(
      queued(createTournament(4, clausura)),
      created({ ...clausuraCreated, league_id: 4 }),
    )

    await expect(savedTournaments(3)).resolves.toEqual([torneoApertura])
    await expect(savedTournaments(4)).resolves.toBeUndefined()
  })

  it('is part of what the outbox does after every change it sends', async () => {
    await writeCache(leagueTournamentsKey(3), [torneoApertura])

    await updateSavedData(queued(createTournament(3, clausura)), created(clausuraCreated))

    await expect(savedTournaments(3)).resolves.toEqual([torneoApertura, clausuraCreated])
  })
})
