import { describe, expect, it } from 'vitest'
import { isProxy, reactive } from 'vue'
import { aperturaWithoutLimit, torneoApertura } from '@/__tests__/api'
import { readCache, writeCache } from '@/lib/cache'
import type { OutboxEntry } from '@/lib/db'
import type { NewChange } from '@/lib/outbox'
import { leagueTournamentsKey, type Tournament } from '../leagues'
import { updateSavedData } from '../saved'
import {
  createTournament,
  deleteTournament,
  hideSuspendedPublicly,
  shareTournament,
  showSuspendedPublicly,
  stopSharingTournament,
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

/** What Apertura's public link ends in once it is shared. */
const TOKEN = 'k3x9v2m7q1w8e5r4t6y0u3i9o2p5a7s1'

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

  it('shares a tournament and turns its link off, keeping its league on the device', () => {
    expect(shareTournament(torneoApertura)).toEqual({
      method: 'PUT',
      path: '/tournaments/11/public-link',
      details: { league_id: 3 },
      label: 'Crear el enlace público de Apertura 2027',
    })
    expect(stopSharingTournament(torneoApertura)).toEqual({
      method: 'DELETE',
      path: '/tournaments/11/public-link',
      details: { league_id: 3 },
      label: 'Desactivar el enlace público de Apertura 2027',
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
        branch: 1,
        group_count: 1,
        description: 'Torneo de 8 jornadas.',
        rules_url: 'https://example.com/reglamento.pdf',
        start_date: '2027-01-16',
        format: 1,
        yellow_card_limit: 5,
        public_token: null,
        linkChange: null,
        public_suspensions: true,
        suspendedChange: false,
        pending: false,
      },
    ])
  })

  it('has the link of a shared tournament', () => {
    const shared = { ...torneoApertura, public_token: TOKEN }

    expect(tournamentsWithPendingChanges([shared], [], 3)).toEqual([
      expect.objectContaining({ public_token: TOKEN, linkChange: null, pending: false }),
    ])
  })

  it('marks a tournament being shared, which has no link until the API makes it', () => {
    const share = queued(shareTournament(torneoApertura))

    expect(tournamentsWithPendingChanges([torneoApertura], [share], 3)).toEqual([
      expect.objectContaining({ public_token: null, linkChange: 'on', pending: false }),
    ])
  })

  it('keeps the link of one shared again: the API would too', () => {
    const shared = { ...torneoApertura, public_token: TOKEN }
    const share = queued(shareTournament(torneoApertura))

    expect(tournamentsWithPendingChanges([shared], [share], 3)).toEqual([
      expect.objectContaining({ public_token: TOKEN, linkChange: null }),
    ])
  })

  it('takes the link off at once when it is turned off, and back on after', () => {
    const shared = { ...torneoApertura, public_token: TOKEN }
    const off = queued(stopSharingTournament(torneoApertura))
    const on = queued(shareTournament(torneoApertura))

    expect(tournamentsWithPendingChanges([shared], [off], 3)).toEqual([
      expect.objectContaining({ public_token: null, linkChange: 'off' }),
    ])
    // The old link is gone for good: the new one is the API's to make.
    expect(tournamentsWithPendingChanges([shared], [off, on], 3)).toEqual([
      expect.objectContaining({ public_token: null, linkChange: 'on' }),
    ])
  })

  it('keeps the link while other fields change', () => {
    const shared = { ...torneoApertura, public_token: TOKEN }
    const change = queued(updateTournament(torneoApertura, clausura))

    expect(tournamentsWithPendingChanges([shared], [change], 3)).toEqual([
      expect.objectContaining({ tournament_name: 'Clausura 2027', public_token: TOKEN }),
    ])
  })

  it('ignores link changes it cannot read', () => {
    const noLeague = queued({ method: 'PUT', path: '/tournaments/11/public-link', label: '' })
    const read = queued({ ...shareTournament(torneoApertura), method: 'POST' })
    const gone = queued(shareTournament({ ...torneoApertura, id: 99 }))

    expect(tournamentsWithPendingChanges([torneoApertura], [noLeague, read, gone], 3)).toEqual([
      expect.objectContaining({ id: 11, public_token: null, linkChange: null }),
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
      {
        ...clausura,
        // Neither was said: no branch, and one group.
        branch: null,
        group_count: 1,
        // American football has no cards, so nothing to count.
        yellow_card_limit: null,
        key: creation.id,
        public_token: null,
        linkChange: null,
        public_suspensions: true,
        suspendedChange: false,
        pending: true,
      },
    ])
  })

  it('shows a changed tournament with its new fields', () => {
    const change = queued(updateTournament(torneoApertura, clausura))

    expect(tournamentsWithPendingChanges([torneoApertura], [change], 3)).toEqual([
      {
        ...clausura,
        // Neither was said: it keeps its own.
        branch: 1,
        group_count: 1,
        // It had a limit as a soccer tournament: American football has none.
        yellow_card_limit: null,
        key: '11',
        id: 11,
        public_token: null,
        linkChange: null,
        public_suspensions: true,
        suspendedChange: false,
        pending: true,
      },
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
      { ...torneoApertura, ...clausura, yellow_card_limit: null },
      clausuraCreated,
    ])
  })

  it('takes a deleted tournament off', async () => {
    await writeCache(leagueTournamentsKey(3), [torneoApertura, clausuraCreated])

    await updateSavedTournaments(queued(deleteTournament(torneoApertura)), { success: true })

    await expect(savedTournaments(3)).resolves.toEqual([clausuraCreated])
  })

  it('gives a shared tournament the link the API made, and keeps its other fields', async () => {
    await writeCache(leagueTournamentsKey(3), [torneoApertura, clausuraCreated])

    await updateSavedTournaments(queued(shareTournament(torneoApertura)), {
      success: true,
      // The API's copy may be older or newer in the rest: only the link is taken.
      data: { ...torneoApertura, tournament_name: 'Otro', public_token: TOKEN },
    })

    await expect(savedTournaments(3)).resolves.toEqual([
      { ...torneoApertura, public_token: TOKEN },
      clausuraCreated,
    ])
  })

  it.each([
    ['nothing', undefined],
    ['no tournament', { success: true }],
    ['a tournament without a link', { success: true, data: { ...torneoApertura } }],
    ['a web page', '<!doctype html>'],
  ])('waits for the next refresh when the API answers a share with %s', async (_case, response) => {
    await writeCache(leagueTournamentsKey(3), [torneoApertura])

    await updateSavedTournaments(queued(shareTournament(torneoApertura)), response)

    await expect(savedTournaments(3)).resolves.toEqual([torneoApertura])
  })

  it('takes the link off a tournament once the API turned it off', async () => {
    await writeCache(leagueTournamentsKey(3), [
      { ...torneoApertura, public_token: TOKEN },
      { ...clausuraCreated, public_token: 'z'.repeat(32) },
    ])

    await updateSavedTournaments(queued(stopSharingTournament(torneoApertura)), { success: true })

    await expect(savedTournaments(3)).resolves.toEqual([
      { ...torneoApertura, public_token: null },
      { ...clausuraCreated, public_token: 'z'.repeat(32) },
    ])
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

describe('a tournament’s limit of yellow cards', () => {
  /** Apertura as its form sends it, with the limit its responsible user picked. */
  const withLimit = (limit: number | null | undefined): TournamentFields => ({
    tournament_name: torneoApertura.tournament_name,
    sport: 1,
    description: torneoApertura.description,
    rules_url: torneoApertura.rules_url,
    start_date: '2027-01-16',
    format: 1,
    ...(limit !== undefined && { yellow_card_limit: limit }),
  })

  it('is sent as picked: a number, or null for never', () => {
    expect(createTournament(3, withLimit(3)).body).toEqual(withLimit(3))
    expect(updateTournament(torneoApertura, withLimit(null)).body).toEqual(withLimit(null))
    expect(updateTournament(torneoApertura, withLimit(null)).body).toHaveProperty(
      'yellow_card_limit',
      null,
    )
  })

  it('is left out when the form did not ask for it', () => {
    expect(createTournament(3, clausura).body).not.toHaveProperty('yellow_card_limit')
    expect(updateTournament(torneoApertura, withLimit(undefined)).body).not.toHaveProperty(
      'yellow_card_limit',
    )
  })

  it('shows on a tournament waiting to be created', () => {
    const creation = queued(createTournament(3, withLimit(3)))

    expect(tournamentsWithPendingChanges([], [creation], 3)).toEqual([
      expect.objectContaining({ pending: true, sport: 1, yellow_card_limit: 3 }),
    ])
  })

  it('shows changed, and stays as it was when a change says nothing of it', () => {
    const picked = queued(updateTournament(torneoApertura, withLimit(null)))
    const silent = queued(updateTournament(torneoApertura, withLimit(undefined)))

    expect(tournamentsWithPendingChanges([torneoApertura], [picked], 3)).toEqual([
      expect.objectContaining({ pending: true, yellow_card_limit: null }),
    ])
    expect(tournamentsWithPendingChanges([torneoApertura], [silent], 3)).toEqual([
      expect.objectContaining({ pending: true, yellow_card_limit: 5 }),
    ])
  })

  it('is not known of a tournament saved before the API told it', () => {
    expect(tournamentsWithPendingChanges([aperturaWithoutLimit], [], 3)[0]).toHaveProperty(
      'yellow_card_limit',
      undefined,
    )
  })

  it('is none in American football, even if a change gives one', () => {
    const change = queued(updateTournament(torneoApertura, { ...clausura, yellow_card_limit: 4 }))
    const creation = queued(createTournament(3, { ...clausura, yellow_card_limit: 4 }))

    expect(
      tournamentsWithPendingChanges([torneoApertura], [change, creation], 3).map(
        (listed) => listed.yellow_card_limit,
      ),
    ).toEqual([null, null])
  })

  it('is kept with the saved tournament once the API takes the change', async () => {
    await writeCache(leagueTournamentsKey(3), [torneoApertura])

    await updateSavedTournaments(queued(updateTournament(torneoApertura, withLimit(3))), {
      success: true,
      message: 'Torneo actualizado correctamente.',
    })
    await expect(savedTournaments(3)).resolves.toEqual([
      { ...torneoApertura, yellow_card_limit: 3 },
    ])

    // A change that says nothing of it leaves the saved one alone.
    await updateSavedTournaments(
      queued(
        updateTournament(torneoApertura, { ...withLimit(undefined), tournament_name: 'Apertura' }),
      ),
      { success: true, message: 'Torneo actualizado correctamente.' },
    )
    await expect(savedTournaments(3)).resolves.toEqual([
      { ...torneoApertura, tournament_name: 'Apertura', yellow_card_limit: 3 },
    ])
  })

  it('makes a change that gives anything else as a limit not one of a tournament', () => {
    const odd = queued({
      ...updateTournament(torneoApertura, withLimit(3)),
      body: { ...withLimit(3), yellow_card_limit: 'cinco' },
    })

    expect(tournamentsWithPendingChanges([torneoApertura], [odd], 3)).toEqual([
      expect.objectContaining({ pending: false, yellow_card_limit: 5 }),
    ])
  })
})

describe('whether a tournament’s public link names the suspended players', () => {
  const hidden: Tournament = { ...torneoApertura, public_suspensions: false }

  it('is told at an address of its own, keeping its league on the device', () => {
    expect(showSuspendedPublicly(torneoApertura)).toEqual({
      method: 'PUT',
      path: '/tournaments/11/public-suspensions',
      details: { league_id: 3 },
      label: 'Mostrar a los suspendidos en el enlace público de Apertura 2027',
    })
    expect(hideSuspendedPublicly(torneoApertura)).toEqual({
      method: 'DELETE',
      path: '/tournaments/11/public-suspensions',
      details: { league_id: 3 },
      label: 'No mostrar a los suspendidos en el enlace público de Apertura 2027',
    })
  })

  it('is as the API says, and yes for one saved before the API told', () => {
    expect(tournamentsWithPendingChanges([hidden], [], 3)).toEqual([
      expect.objectContaining({ public_suspensions: false, suspendedChange: false }),
    ])
    expect(tournamentsWithPendingChanges([torneoApertura], [], 3)).toEqual([
      expect.objectContaining({ public_suspensions: true, suspendedChange: false }),
    ])
  })

  it('changes at once on this device, in the order it was said', () => {
    const hide = queued(hideSuspendedPublicly(torneoApertura))
    const show = queued(showSuspendedPublicly(torneoApertura))

    expect(tournamentsWithPendingChanges([torneoApertura], [hide], 3)).toEqual([
      expect.objectContaining({ public_suspensions: false, suspendedChange: true, pending: false }),
    ])
    expect(tournamentsWithPendingChanges([torneoApertura], [hide, show], 3)).toEqual([
      expect.objectContaining({ public_suspensions: true, suspendedChange: true }),
    ])
    expect(tournamentsWithPendingChanges([hidden], [show], 3)).toEqual([
      expect.objectContaining({ public_suspensions: true, suspendedChange: true }),
    ])
  })

  it('stays as it is while the link and the other fields change', () => {
    const shared = { ...hidden, public_token: TOKEN }
    const changes = [
      queued(updateTournament(torneoApertura, { ...clausura, sport: 1 })),
      queued(stopSharingTournament(torneoApertura)),
      queued(shareTournament(torneoApertura)),
    ]

    expect(tournamentsWithPendingChanges([shared], changes, 3)).toEqual([
      expect.objectContaining({
        tournament_name: 'Clausura 2027',
        public_suspensions: false,
        suspendedChange: false,
        linkChange: 'on',
      }),
    ])
    // And the link stays while this changes.
    expect(
      tournamentsWithPendingChanges([shared], [queued(showSuspendedPublicly(torneoApertura))], 3),
    ).toEqual([
      expect.objectContaining({ public_token: TOKEN, linkChange: null, public_suspensions: true }),
    ])
  })

  it('is yes in a tournament waiting to be created', () => {
    const create = queued(createTournament(3, { ...clausura, sport: 1 }))

    expect(tournamentsWithPendingChanges([], [create], 3)).toEqual([
      expect.objectContaining({ public_suspensions: true, suspendedChange: false }),
    ])
  })

  it('ignores the changes it cannot read, and the ones of other tournaments', () => {
    const noLeague = queued({
      method: 'DELETE',
      path: '/tournaments/11/public-suspensions',
      label: '',
    })
    const read = queued({ ...hideSuspendedPublicly(torneoApertura), method: 'POST' })
    const gone = queued(hideSuspendedPublicly({ ...torneoApertura, id: 99 }))
    const elsewhere = queued(hideSuspendedPublicly({ ...torneoApertura, league_id: 4 }))

    expect(
      tournamentsWithPendingChanges([torneoApertura], [noLeague, read, gone, elsewhere], 3),
    ).toEqual([
      expect.objectContaining({ id: 11, public_suspensions: true, suspendedChange: false }),
    ])
  })

  it('is kept with the saved tournament once the API takes the change', async () => {
    await writeCache(leagueTournamentsKey(3), [
      { ...torneoApertura, public_token: TOKEN },
      clausuraCreated,
    ])

    await updateSavedTournaments(queued(hideSuspendedPublicly(torneoApertura)), { success: true })

    await expect(savedTournaments(3)).resolves.toEqual([
      { ...torneoApertura, public_token: TOKEN, public_suspensions: false },
      clausuraCreated,
    ])

    await updateSavedData(queued(showSuspendedPublicly(torneoApertura)), { success: true })

    await expect(savedTournaments(3)).resolves.toEqual([
      { ...torneoApertura, public_token: TOKEN, public_suspensions: true },
      clausuraCreated,
    ])
  })
})
