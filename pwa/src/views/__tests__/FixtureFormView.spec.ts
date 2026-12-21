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

type Answers = Parameters<typeof fakeApi>[0]

/** Team Rex vs. Halcones as Ana, responsible for the league, may change it. */
function apertura(answers: Answers = {}, initial: Fixture = rexHalcones) {
  let fixture = initial

  return fakeApi({
    '/leagues': () => ok([ligaDeAna]),
    '/leagues/3/tournaments': () => ok([torneoApertura]),
    '/tournaments/11/fixtures': () => ok([fixture]),
    '/tournaments/11/fixtures/21': (init) => {
      fixture = { ...fixture, ...JSON.parse(String(init.body)) }

      return jsonResponse(200, { success: true })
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
