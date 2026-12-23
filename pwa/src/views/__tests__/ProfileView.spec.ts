import type { VueWrapper } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { ana, fakeApi, ok } from '@/__tests__/api'
import { deferred, mountApp } from '@/__tests__/app'
import { failingFetch, jsonResponse, settle } from '@/__tests__/helpers'
import { saveProfile, type CurrentUser, type ProfileFields } from '@/api/profile'
import { readCache, writeCache } from '@/lib/cache'
import { resetConnectivity } from '@/lib/connectivity'
import { enqueue, flush, pendingCount } from '@/lib/outbox'

/** What Ana fills in, as she types it. */
const typed = {
  Nombre: '  Ana María ',
  Apellidos: 'López Garza',
  'Fecha de nacimiento': '1990-01-01',
  Teléfono: '+52 (81) 1234-5678',
  Género: '2',
  'Tipo de sangre': '8',
  'Estado donde vives': '19',
}

type Label = keyof typeof typed

/** The profile the app sends for it: Femenino, O−, Mexico, Nuevo León. */
const saved: ProfileFields = {
  first_name: 'Ana María',
  last_name: 'López Garza',
  birth_date: '1990-01-01',
  phone: '8112345678',
  bloodtype: 8,
  gender: 2,
  country: 52,
  state: 19,
}

/** The API as Ana sees it before she has a profile: saving one keeps it. */
function apiSavingProfiles() {
  let user: CurrentUser = { ...ana, profile: null }

  return fakeApi({
    '/user': () => ok(user),
    '/user/profile': (init) => {
      user = { ...ana, profile: JSON.parse(String(init.body)) }

      return jsonResponse(200, {
        success: true,
        message: 'Perfil actualizado correctamente.',
        data: user,
      })
    },
  })
}

function withoutProfile() {
  return fakeApi({ '/user': () => ok({ ...ana, profile: null }) })
}

function saveCalls(fetchMock: ReturnType<typeof fakeApi>) {
  return fetchMock.mock.calls.filter(
    ([url, init]) => String(url).endsWith('/user/profile') && init?.method === 'POST',
  )
}

function link(wrapper: VueWrapper, text: string) {
  const found = wrapper.findAll('a').find((candidate) => candidate.text() === text)

  if (!found) {
    throw new Error(`No link "${text}" in: ${wrapper.text()}`)
  }

  return found
}

/** The input or list labelled `label`. */
function field(wrapper: VueWrapper, label: string) {
  const found = wrapper.findAll('label').find((candidate) => candidate.text() === label)

  if (!found) {
    throw new Error(`No field "${label}" in: ${wrapper.text()}`)
  }

  return wrapper.get(`[id="${found.attributes('for')}"]`)
}

function valueOf(wrapper: VueWrapper, label: string): string {
  return (field(wrapper, label).element as HTMLInputElement).value
}

/** What a list shows as picked. */
function chosen(wrapper: VueWrapper, label: string): string | undefined {
  return field(wrapper, label)
    .findAll('option')
    .find((option) => (option.element as HTMLOptionElement).selected)
    ?.text()
}

/** Fill in the form, leaving out fields set to null, and send it. */
async function fillIn(wrapper: VueWrapper, changes: Partial<Record<Label, string | null>> = {}) {
  await vi.waitFor(() => expect(wrapper.find('form').exists()).toBe(true))

  for (const [label, value] of Object.entries({ ...typed, ...changes })) {
    if (value !== null) {
      await field(wrapper, label).setValue(value)
    }
  }

  await wrapper.get('form').trigger('submit')
}

describe('ProfileView', () => {
  it('is opened from home to complete the profile', async () => {
    withoutProfile()
    const { wrapper, router } = await mountApp('/', { token: '1|abc' })
    await vi.waitFor(() => expect(wrapper.text()).toContain('Completar perfil'))

    await link(wrapper, 'Completar perfil').trigger('click')

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('profile'))
    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('Tu perfil'))
    for (const label of ['Nombre', 'Apellidos', 'Fecha de nacimiento', 'Teléfono']) {
      expect(valueOf(wrapper, label)).toBe('')
    }
    for (const label of ['Género', 'Tipo de sangre', 'Estado donde vives']) {
      expect(chosen(wrapper, label)).toBe('Elige una opción')
    }
    // Every state, after the prompt to choose one.
    expect(field(wrapper, 'Estado donde vives').findAll('option')).toHaveLength(33)
    expect(field(wrapper, 'Fecha de nacimiento').attributes('type')).toBe('date')
    expect(field(wrapper, 'Teléfono').attributes('type')).toBe('tel')
  })

  it('is opened from home to change the profile, filled in with it', async () => {
    fakeApi()
    const { wrapper, router } = await mountApp('/', { token: '1|abc' })
    await vi.waitFor(() => expect(wrapper.text()).toContain('Ana López'))

    await link(wrapper, 'Editar perfil').trigger('click')

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('profile'))
    await vi.waitFor(() => expect(valueOf(wrapper, 'Nombre')).toBe('Ana'))
    expect(valueOf(wrapper, 'Apellidos')).toBe('López')
    expect(valueOf(wrapper, 'Fecha de nacimiento')).toBe('1990-01-01')
    expect(valueOf(wrapper, 'Teléfono')).toBe('5555555555')
    expect(chosen(wrapper, 'Género')).toBe('Femenino')
    expect(chosen(wrapper, 'Tipo de sangre')).toBe('O+')
    expect(chosen(wrapper, 'Estado donde vives')).toBe('Nuevo León')
  })

  it('saves the profile and shows it at home', async () => {
    const fetchMock = apiSavingProfiles()
    const { wrapper, router } = await mountApp('/profile', { token: '1|abc' })

    await fillIn(wrapper)

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('home'))
    await vi.waitFor(() => expect(saveCalls(fetchMock)).toHaveLength(1))
    const [, init] = saveCalls(fetchMock)[0]!
    expect(JSON.parse(String(init?.body))).toEqual(saved)
    expect(init?.headers).toMatchObject({ 'Idempotency-Key': expect.any(String) })
    await vi.waitFor(() => expect(wrapper.text()).toContain('Ana María López Garza'))
    expect(wrapper.text()).not.toContain('Por enviar')
    expect(wrapper.text()).not.toContain('Completa tu perfil')
    await expect(readCache('me')).resolves.toMatchObject({ data: { profile: saved } })
  })

  it('saves the profile without signal, showing it at home until it is sent', async () => {
    withoutProfile()
    const { wrapper, router } = await mountApp('/', { token: '1|abc' })
    await vi.waitFor(() => expect(wrapper.text()).toContain('Completa tu perfil'))
    failingFetch()

    await router.push('/profile')
    await fillIn(wrapper)

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('home'))
    await vi.waitFor(() => expect(wrapper.text()).toContain('Ana María López Garza'))
    expect(wrapper.text()).toContain('Por enviar')
    expect(wrapper.text()).not.toContain('Completa tu perfil')
    expect(link(wrapper, 'Editar perfil').attributes('href')).toBe('/profile')
    expect(pendingCount.value).toBe(1)

    // The API saves it and answers with Ana as she is now.
    const fetchMock = fakeApi()
    await flush()

    expect(saveCalls(fetchMock)).toHaveLength(1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(wrapper.text()).not.toContain('Por enviar'))
    expect(wrapper.text()).toContain('Ana María López Garza')
    await expect(readCache('me')).resolves.toMatchObject({ data: { profile: saved } })
  })

  it('opens with the changes still waiting to be sent', async () => {
    await writeCache('me', ana)
    const fetchMock = failingFetch()
    const { wrapper, router } = await mountApp('/', { token: '1|abc' })
    await enqueue(saveProfile(saved))

    await router.push('/profile')

    await vi.waitFor(() => expect(valueOf(wrapper, 'Nombre')).toBe('Ana María'))
    expect(valueOf(wrapper, 'Teléfono')).toBe('8112345678')
    expect(chosen(wrapper, 'Tipo de sangre')).toBe('O−')
    // Home's seven lists, one attempt to save, then the form's own refresh.
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(9))
    await settle()
    expect(valueOf(wrapper, 'Nombre')).toBe('Ana María')
  })

  it('fills in the profile when it arrives after the form opens', async () => {
    const answer = deferred<Response>()
    fakeApi({ '/user': () => answer.promise })
    const { wrapper } = await mountApp('/profile', { token: '1|abc' })
    expect(valueOf(wrapper, 'Nombre')).toBe('')

    answer.resolve(ok(ana))

    await vi.waitFor(() => expect(valueOf(wrapper, 'Nombre')).toBe('Ana'))
    expect(chosen(wrapper, 'Estado donde vives')).toBe('Nuevo León')
  })

  it('never replaces what the user typed', async () => {
    const answer = deferred<Response>()
    fakeApi({ '/user': () => answer.promise })
    const { wrapper } = await mountApp('/profile', { token: '1|abc' })
    await field(wrapper, 'Nombre').setValue('Anita')

    answer.resolve(ok(ana))
    await settle()

    expect(valueOf(wrapper, 'Nombre')).toBe('Anita')
    expect(valueOf(wrapper, 'Apellidos')).toBe('')
  })

  it('reads codes saved as text by older versions, and asks again for unknown ones', async () => {
    await writeCache('me', {
      ...ana,
      profile: { ...ana.profile!, bloodtype: '8', gender: null, state: 40 },
    })
    const fetchMock = failingFetch()
    const { wrapper } = await mountApp('/profile', { token: '1|abc' })

    await vi.waitFor(() => expect(chosen(wrapper, 'Tipo de sangre')).toBe('O−'))
    expect(chosen(wrapper, 'Género')).toBe('Elige una opción')
    expect(chosen(wrapper, 'Estado donde vives')).toBe('Elige una opción')
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    await settle()
  })

  it('says it works without signal', async () => {
    resetConnectivity(false)
    const fetchMock = failingFetch()
    const { wrapper } = await mountApp('/profile', { token: '1|abc' })

    expect(wrapper.text()).toContain(
      'Sin señal: tu perfil se guardará en cuanto vuelva la conexión.',
    )
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    await settle()
  })

  it('takes the profile back off and explains why when the API refuses', async () => {
    const message = 'El teléfono no es válido.'
    fakeApi({
      '/user': () => ok({ ...ana, profile: null }),
      '/user/profile': () => jsonResponse(400, { success: false, error: { phone: [message] } }),
    })
    const { wrapper } = await mountApp('/profile', { token: '1|abc' })

    await fillIn(wrapper)

    await vi.waitFor(() =>
      expect(wrapper.text()).toContain(`No se pudo guardar «Guardar tu perfil»: ${message}`),
    )
    expect(wrapper.text()).toContain('Completa tu perfil')
    expect(wrapper.text()).not.toContain('Ana María')
  })

  it.each<[Label, string | null, string]>([
    ['Nombre', '   ', 'Escribe tu nombre.'],
    ['Nombre', 'a'.repeat(256), 'El nombre puede tener hasta 255 caracteres.'],
    ['Apellidos', ' ', 'Escribe tus apellidos.'],
    ['Apellidos', 'a'.repeat(256), 'Los apellidos pueden tener hasta 255 caracteres.'],
    ['Fecha de nacimiento', '', 'Elige tu fecha de nacimiento.'],
    ['Fecha de nacimiento', '1990-02-30', 'Elige tu fecha de nacimiento.'],
    ['Fecha de nacimiento', '9999-01-01', 'La fecha de nacimiento no puede ser futura.'],
    ['Teléfono', '', 'Escribe tu teléfono a 10 dígitos.'],
    ['Teléfono', '81 1234 567', 'Escribe tu teléfono a 10 dígitos.'],
    ['Teléfono', '+1 555 123 4567', 'Escribe tu teléfono a 10 dígitos.'],
    ['Género', null, 'Elige tu género.'],
    ['Tipo de sangre', null, 'Elige tu tipo de sangre.'],
    ['Estado donde vives', null, 'Elige tu estado.'],
  ])('checks the profile before saving it: %s %j', async (label, value, message) => {
    const fetchMock = withoutProfile()
    const { wrapper, router } = await mountApp('/profile', { token: '1|abc' })

    await fillIn(wrapper, { [label]: value })

    expect(wrapper.text()).toContain(message)
    expect(field(wrapper, label).attributes('aria-invalid')).toBe('true')
    expect(router.currentRoute.value.name).toBe('profile')
    expect(pendingCount.value).toBe(0)
    expect(saveCalls(fetchMock)).toHaveLength(0)
  })

  it('takes names of up to 255 characters', async () => {
    const fetchMock = apiSavingProfiles()
    const { wrapper, router } = await mountApp('/profile', { token: '1|abc' })

    await fillIn(wrapper, { Nombre: 'a'.repeat(255), Apellidos: 'b'.repeat(255) })

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('home'))
    await vi.waitFor(() => expect(saveCalls(fetchMock)).toHaveLength(1))
  })

  it('saves the profile once, however many times it is sent', async () => {
    await writeCache('me', ana)
    const fetchMock = failingFetch()
    const { wrapper, router } = await mountApp('/profile', { token: '1|abc' })
    await vi.waitFor(() => expect(valueOf(wrapper, 'Nombre')).toBe('Ana'))

    await wrapper.get('form').trigger('submit')
    await wrapper.get('form').trigger('submit')

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('home'))
    expect(pendingCount.value).toBe(1)
    // The form's own refresh, one attempt to save, then home's seven lists.
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(9))
    await settle()
  })

  it('goes back home', async () => {
    fakeApi()
    const { wrapper, router } = await mountApp('/profile', { token: '1|abc' })

    await link(wrapper, '‹ Inicio').trigger('click')

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('home'))
    expect(pendingCount.value).toBe(0)
  })
})
