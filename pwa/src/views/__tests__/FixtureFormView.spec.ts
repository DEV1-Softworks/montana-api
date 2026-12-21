import type { VueWrapper } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { ana, fakeApi, ligaNorte, ok, rexHalcones, torneoApertura } from '@/__tests__/api'
import { deferred, mountApp } from '@/__tests__/app'
import { failingFetch, jsonResponse } from '@/__tests__/helpers'
import type { Fixture } from '@/api/fixtures'
import { readCache, writeCache } from '@/lib/cache'
import { flush, pendingCount } from '@/lib/outbox'

const LIST = '/leagues/3/tournaments/11/fixtures'
const EDIT = `${LIST}/21/edit`
const ligaDeAna = { ...ligaNorte, responsible_user_id: ana.id }
const API_POSTPONEMENT = '/tournaments/11/fixtures/21/postponement'
const POSTPONED_AT = '2027-01-10T15:00:00.000000Z'
/** Team Rex vs. Halcones, waiting for a new day since it was postponed. */
const waiting: Fixture = { ...rexHalcones, match_time: '18:30', postponed_at: POSTPONED_AT }

type Answers = Parameters<typeof fakeApi>[0]

/** Team Rex vs. Halcones as Ana, responsible for the league, may change it. */
function apertura(answers: Answers = {}, initial: Fixture = rexHalcones) {
  let fixture = initial

  return fakeApi({
    '/leagues': () => ok([ligaDeAna]),
    '/leagues/3/tournaments': () => ok([torneoApertura]),
    '/tournaments/11/fixtures': () => ok([fixture]),
    '/tournaments/11/fixtures/21': (init) => {
      fixture = { ...fixture, ...JSON.parse(String(init.body)), postponed_at: null }

      return jsonResponse(200, { success: true })
    },
    [API_POSTPONEMENT]: () => {
      fixture = { ...fixture, postponed_at: POSTPONED_AT }

      return jsonResponse(200, { success: true, data: fixture })
    },
    ...answers,
  })
}

function saved(fetchMock: ReturnType<typeof fakeApi>) {
  return fetchMock.mock.calls
    .filter(([, init]) => init?.method === 'PUT')
    .map(([, init]) => JSON.parse(String(init?.body)) as unknown)
}

async function openForm(path = EDIT) {
  const app = await mountApp(path, { token: '1|abc' })
  await vi.waitFor(() => expect(app.wrapper.find('form').exists()).toBe(true))
  const [date, time, field] = app.wrapper.findAll('input')

  return { ...app, date: date!, time: time!, field: field! }
}

const submit = (wrapper: VueWrapper) => wrapper.get('form').trigger('submit')

/** The requests that postponed the match. */
function postponements(fetchMock: ReturnType<typeof fakeApi>) {
  return fetchMock.mock.calls
    .filter(([url]) => String(url).endsWith(API_POSTPONEMENT))
    .map(([, init]) => [init?.method, init?.body])
}

const postponeButton = (wrapper: VueWrapper) =>
  wrapper.findAll('button').find((button) => button.text() === 'Posponer partido')

describe('FixtureFormView', () => {
  it('is opened from the schedule, filled in', async () => {
    apertura({}, { ...rexHalcones, match_time: '18:30', field_name: 'Cancha 2' })
    const { wrapper, router } = await mountApp(LIST, { token: '1|abc' })
    const edit = () => wrapper.find('[aria-label="Editar Team Rex vs. Halcones"]')
    await vi.waitFor(() => expect(edit().exists()).toBe(true))

    await edit().trigger('click')

    await vi.waitFor(() => expect(wrapper.findAll('input')).toHaveLength(3))
    expect(router.currentRoute.value.fullPath).toBe(EDIT)
    expect(wrapper.findAll('input').map((input) => input.element.value)).toEqual([
      '2027-01-16',
      '18:30',
      'Cancha 2',
    ])
    expect(wrapper.get('h2').text()).toBe('Team Rex vs. Halcones')
    expect(wrapper.text()).toContain('Jornada 1')
  })

  it('warns that the teams are told of a change, unless the match was played', async () => {
    apertura()
    const first = await openForm()
    expect(first.wrapper.text()).toContain('sus equipos verán un aviso del cambio.')
    first.wrapper.unmount()

    apertura({}, { ...rexHalcones, home_score: 2, away_score: 1 })
    const { wrapper } = await openForm()
    expect(wrapper.text()).not.toContain('verán un aviso')
  })

  it('keeps what the API says of the move, for the schedule to show', async () => {
    const was = { match_date: '2099-01-16', match_time: '18:30', field_name: 'Cancha 2' }
    const initial = { ...rexHalcones, ...was }
    apertura(
      {
        '/tournaments/11/fixtures/21': (init) =>
          jsonResponse(200, {
            success: true,
            data: {
              ...initial,
              ...JSON.parse(String(init.body)),
              moved_at: '2098-12-21T15:00:00.000000Z',
              moved_from: was,
            },
          }),
        // The list itself is stale: only the answer to the change knows.
        '/tournaments/11/fixtures': () => ok([initial]),
      },
      initial,
    )
    const { wrapper, date } = await openForm()

    await date.setValue('2099-01-17')
    await submit(wrapper)

    await vi.waitFor(async () =>
      expect((await readCache<Fixture[]>('tournament-fixtures:11'))?.data[0]).toMatchObject({
        match_date: '2099-01-17',
        moved_from: was,
      }),
    )
  })

  it('saves the day, time and field, and shows them in the schedule', async () => {
    const fetchMock = apertura()
    const { wrapper, router, date, time, field } = await openForm()

    await date.setValue('2027-01-17')
    await time.setValue('18:30')
    await field.setValue('  Cancha 2 ')
    await submit(wrapper)

    await vi.waitFor(() =>
      expect(wrapper.text()).toContain('domingo, 17 de enero · 18:30 · Cancha 2'),
    )
    expect(router.currentRoute.value.fullPath).toBe(LIST)
    await vi.waitFor(() =>
      expect(saved(fetchMock)).toEqual([
        { match_date: '2027-01-17', match_time: '18:30', field_name: 'Cancha 2' },
      ]),
    )
  })

  it('clears the time and field left empty', async () => {
    const fetchMock = apertura({}, { ...rexHalcones, match_time: '18:30', field_name: 'Cancha 2' })
    const { wrapper, time, field } = await openForm()

    await time.setValue('')
    await field.setValue('')
    await submit(wrapper)

    await vi.waitFor(() =>
      expect(saved(fetchMock)).toEqual([
        { match_date: '2027-01-16', match_time: null, field_name: null },
      ]),
    )
  })

  it('works without signal, and sends the change once it returns', async () => {
    apertura()
    const { wrapper, time } = await openForm()
    failingFetch()

    await time.setValue('18:30')
    await submit(wrapper)

    await vi.waitFor(() => expect(wrapper.text()).toContain('sábado, 16 de enero · 18:30'))
    expect(wrapper.text()).toContain('Por enviar')
    expect(pendingCount.value).toBe(1)

    const fetchMock = apertura()
    await flush()

    expect(saved(fetchMock)).toHaveLength(1)
    await vi.waitFor(() => expect(wrapper.text()).not.toContain('Por enviar'))
    expect(wrapper.text()).toContain('sábado, 16 de enero · 18:30')
  })

  it('takes the change back and explains why when the API refuses', async () => {
    apertura({
      '/tournaments/11/fixtures/21': () =>
        jsonResponse(404, { success: false, message: 'Partido no encontrado.' }),
    })
    const { wrapper, time } = await openForm()

    await time.setValue('18:30')
    await submit(wrapper)

    await vi.waitFor(() =>
      expect(wrapper.text()).toContain(
        'No se pudo guardar «Guardar el partido Team Rex vs. Halcones»: Partido no encontrado.',
      ),
    )
    expect(wrapper.text()).not.toContain('18:30')
  })

  it('sends nothing when nothing changed', async () => {
    const fetchMock = apertura()
    const { wrapper, router } = await openForm()

    await submit(wrapper)

    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe(LIST))
    expect(saved(fetchMock)).toEqual([])
    expect(pendingCount.value).toBe(0)
  })

  it('checks the day and field before saving', async () => {
    const fetchMock = apertura()
    const { wrapper, date, field } = await openForm()

    await date.setValue('')
    await field.setValue('a'.repeat(256))
    await submit(wrapper)

    expect(wrapper.text()).toContain('Elige el día del partido.')
    expect(wrapper.text()).toContain('La cancha puede tener hasta 255 caracteres.')
    expect(saved(fetchMock)).toEqual([])
  })

  it('never replaces what the user typed with what arrives later', async () => {
    const late = deferred<Response>()
    await writeCache('tournament-fixtures:11', [rexHalcones])
    apertura({ '/tournaments/11/fixtures': () => late.promise })
    const { time, field } = await openForm()

    await time.setValue('18:30')
    late.resolve(ok([{ ...rexHalcones, match_time: '10:00', field_name: 'Cancha 5' }]))
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(time.element.value).toBe('18:30')
    expect(field.element.value).toBe('')
  })

  it.each<[string, Answers, string]>([
    [
      'anyone but the responsible user',
      { '/leagues': () => ok([ligaNorte]) },
      'Solo el responsable de la liga puede modificar los partidos de sus torneos.',
    ],
    [
      'a match that is gone',
      { '/tournaments/11/fixtures': () => ok([]) },
      'No encontramos este partido.',
    ],
    ['a league that is gone', { '/leagues': () => ok([]) }, 'No encontramos este partido.'],
    [
      'fixtures that cannot be loaded',
      { '/tournaments/11/fixtures': () => jsonResponse(500, {}) },
      'Montana tiene un problema temporal.',
    ],
  ])('has no form for %s', async (_case, answers, message) => {
    apertura(answers)
    const { wrapper } = await mountApp(EDIT, { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.text()).toContain(message))
    expect(wrapper.find('form').exists()).toBe(false)
  })
})

describe('FixtureFormView, postponing', () => {
  it('postpones the match, which the schedule then shows waiting for a day', async () => {
    const fetchMock = apertura({}, { ...rexHalcones, match_time: '18:30' })
    const { wrapper, router } = await openForm()
    expect(wrapper.get('[aria-labelledby="postpone-title"]').text()).toContain(
      'sus equipos verán el aviso',
    )

    await postponeButton(wrapper)!.trigger('click')

    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe(LIST))
    await vi.waitFor(() => expect(wrapper.text()).toContain('Por reprogramar'))
    expect(wrapper.get('.moved-note').text()).toBe('Pospuesto. Antes: sábado, 16 de enero · 18:30')
    await vi.waitFor(() => expect(postponements(fetchMock)).toEqual([['PUT', null]]))
    await vi.waitFor(() => expect(wrapper.text()).not.toContain('Por enviar'))
    // What the API said is kept, for when there is no signal.
    expect((await readCache<Fixture[]>('tournament-fixtures:11'))?.data[0]?.postponed_at).toBe(
      POSTPONED_AT,
    )
  })

  it('leaves a postponed match to be given a day, not a result', async () => {
    apertura({}, waiting)
    const { wrapper } = await mountApp(LIST, { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.text()).toContain('Por reprogramar'))
    expect(wrapper.find('[aria-label="Reprogramar Team Rex vs. Halcones"]').text()).toBe(
      'Reprogramar',
    )
    expect(wrapper.find('[aria-label="Editar Team Rex vs. Halcones"]').exists()).toBe(false)
    expect(wrapper.find('[aria-label="Resultado de Team Rex vs. Halcones"]').exists()).toBe(false)
  })

  it('works without signal, and sends the postponement once it returns', async () => {
    apertura()
    const { wrapper } = await openForm()
    failingFetch()

    await postponeButton(wrapper)!.trigger('click')

    await vi.waitFor(() => expect(wrapper.text()).toContain('Por reprogramar'))
    expect(wrapper.text()).toContain('Por enviar')
    expect(pendingCount.value).toBe(1)

    const fetchMock = apertura()
    await flush()

    expect(postponements(fetchMock)).toHaveLength(1)
    await vi.waitFor(() => expect(wrapper.text()).not.toContain('Por enviar'))
    expect(wrapper.text()).toContain('Por reprogramar')
  })

  it('takes the postponement back and explains why when the API refuses', async () => {
    apertura({
      [API_POSTPONEMENT]: () =>
        jsonResponse(409, {
          success: false,
          message: 'El partido ya tiene resultado. Quítalo para poder posponerlo.',
        }),
    })
    const { wrapper } = await openForm()

    await postponeButton(wrapper)!.trigger('click')

    await vi.waitFor(() =>
      expect(wrapper.text()).toContain(
        'No se pudo guardar «Posponer el partido Team Rex vs. Halcones»: El partido ya tiene resultado. Quítalo para poder posponerlo.',
      ),
    )
    expect(wrapper.text()).not.toContain('Por reprogramar')
  })

  it('postpones once, however many times the button is pressed', async () => {
    const fetchMock = apertura()
    const { wrapper, router } = await openForm()
    const button = postponeButton(wrapper)!

    await Promise.all([button.trigger('click'), button.trigger('click')])

    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe(LIST))
    await vi.waitFor(() => expect(wrapper.text()).not.toContain('Por enviar'))
    expect(postponements(fetchMock)).toHaveLength(1)
  })

  it.each<[string, Fixture]>([
    ['was played', { ...rexHalcones, home_score: 2, away_score: 1 }],
    ['is already postponed', waiting],
  ])('does not offer to postpone a match that %s', async (_case, fixture) => {
    apertura({}, fixture)
    const { wrapper } = await openForm()

    expect(postponeButton(wrapper)).toBeUndefined()
    expect(wrapper.find('[aria-labelledby="postpone-title"]').exists()).toBe(false)
  })
})

describe('FixtureFormView, a postponed match', () => {
  it('asks for its new day', async () => {
    apertura({}, waiting)
    const { wrapper } = await openForm()

    expect(wrapper.get('h1').text()).toBe('Reprogramar partido')
    expect(wrapper.get('.alert').text()).toContain('Este partido está pospuesto.')
    expect(wrapper.get('button[type="submit"]').text()).toBe('Reprogramar partido')
    // The day it had is there to start from.
    expect(wrapper.findAll('input').map((input) => input.element.value)).toEqual([
      '2027-01-16',
      '18:30',
      '',
    ])
  })

  it('goes back to the schedule on its new day', async () => {
    const fetchMock = apertura({}, waiting)
    const { wrapper, router, date } = await openForm()

    await date.setValue('2027-01-30')
    await submit(wrapper)

    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe(LIST))
    await vi.waitFor(() => expect(wrapper.text()).toContain('sábado, 30 de enero · 18:30'))
    expect(wrapper.text()).not.toContain('Por reprogramar')
    await vi.waitFor(() =>
      expect(saved(fetchMock)).toEqual([
        { match_date: '2027-01-30', match_time: '18:30', field_name: null },
      ]),
    )
    expect(wrapper.find('[aria-label="Editar Team Rex vs. Halcones"]').exists()).toBe(true)
  })

  it('is played when it was going to be when its day is saved as it is', async () => {
    const fetchMock = apertura({}, waiting)
    const { wrapper, router } = await openForm()

    await submit(wrapper)

    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe(LIST))
    await vi.waitFor(() =>
      expect(saved(fetchMock)).toEqual([
        { match_date: '2027-01-16', match_time: '18:30', field_name: null },
      ]),
    )
    await vi.waitFor(() => expect(wrapper.text()).not.toContain('Por reprogramar'))
    expect(wrapper.text()).toContain('sábado, 16 de enero · 18:30')
  })

  it('can be postponed and given a day before either is sent', async () => {
    apertura()
    const first = await openForm()
    failingFetch()
    await postponeButton(first.wrapper)!.trigger('click')
    await vi.waitFor(() => expect(first.wrapper.text()).toContain('Por reprogramar'))

    await first.router.push(EDIT)
    await vi.waitFor(() => expect(first.wrapper.find('form').exists()).toBe(true))
    expect(first.wrapper.get('h1').text()).toBe('Reprogramar partido')
    await first.wrapper.findAll('input')[0]!.setValue('2027-01-30')
    await submit(first.wrapper)

    await vi.waitFor(() => expect(first.wrapper.text()).toContain('sábado, 30 de enero'))
    expect(first.wrapper.text()).not.toContain('Por reprogramar')
    expect(pendingCount.value).toBe(2)

    const fetchMock = apertura()
    await flush()

    expect(postponements(fetchMock)).toHaveLength(1)
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(2)
    await vi.waitFor(() => expect(first.wrapper.text()).not.toContain('Por enviar'))
    expect(first.wrapper.text()).toContain('sábado, 30 de enero')
  })
})
