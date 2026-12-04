import type { VueWrapper } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { deferred, mountApp } from '@/__tests__/app'
import { failingFetch, jsonResponse, mockFetch, sentHeaders } from '@/__tests__/helpers'
import { writeCache } from '@/lib/cache'
import { pendingCount } from '@/lib/outbox'

const ana = {
  id: 1,
  name: 'Ana',
  email: 'ana@example.com',
  profile: { first_name: 'Ana', last_name: 'López', birth_date: '1990-01-01', phone: '5555555555' },
}

function profileResponse(user: unknown = ana) {
  return jsonResponse(200, { success: true, data: user })
}

function button(wrapper: VueWrapper, text: string) {
  const found = wrapper.findAll('button').find((candidate) => candidate.text() === text)

  if (!found) {
    throw new Error(`No button "${text}" in: ${wrapper.text()}`)
  }

  return found
}

describe('HomeView', () => {
  it('shows the signed-in user', async () => {
    const fetchMock = mockFetch(() => profileResponse())
    const { wrapper } = await mountApp('/', { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.text()).toContain('Hola, Ana'))
    expect(wrapper.text()).toContain('ana@example.com')
    expect(wrapper.text()).toContain('Ana López')
    expect(wrapper.text()).toContain('Actualizado:')
    expect(sentHeaders(fetchMock).Authorization).toBe('Bearer 1|abc')
  })

  it('says it is loading the first time, while nothing is saved yet', async () => {
    const response = deferred<Response>()
    mockFetch(() => response.promise)
    const { wrapper } = await mountApp('/', { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.text()).toContain('Cargando tu información…'))

    response.resolve(profileResponse())
    await vi.waitFor(() => expect(wrapper.text()).toContain('Hola, Ana'))
    expect(wrapper.text()).not.toContain('Cargando')
  })

  it('invites the user to complete their profile', async () => {
    mockFetch(() => jsonResponse(404, { success: false }))
    const { wrapper } = await mountApp('/', { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.text()).toContain('Aún no completas tu perfil.'))
  })

  it('keeps showing the saved information without signal', async () => {
    await writeCache('current-user', ana)
    failingFetch()
    const { wrapper } = await mountApp('/', { token: '1|abc' })

    await vi.waitFor(() =>
      expect(wrapper.text()).toContain('Mostrando la información guardada del'),
    )
    expect(wrapper.text()).toContain('Hola, Ana')
    expect(wrapper.text()).toContain('No se pudo conectar con Montana.')
  })

  it('explains the problem when nothing is saved and loading fails', async () => {
    failingFetch()
    const { wrapper } = await mountApp('/', { token: '1|abc' })

    await vi.waitFor(() =>
      expect(wrapper.get('[role="alert"]').text()).toContain('No se pudo conectar con Montana.'),
    )
  })

  it('refreshes on request', async () => {
    const fetchMock = mockFetch(() => profileResponse())
    const { wrapper } = await mountApp('/', { token: '1|abc' })
    await vi.waitFor(() => expect(wrapper.text()).toContain('Hola, Ana'))

    fetchMock.mockImplementation(async () => profileResponse({ ...ana, name: 'Ana María' }))
    await button(wrapper, 'Actualizar').trigger('click')

    await vi.waitFor(() => expect(wrapper.text()).toContain('Hola, Ana María'))
  })

  it('ends the session and asks to sign in again when the API rejects the token', async () => {
    mockFetch(() => jsonResponse(401, { message: 'Unauthenticated.' }))
    const { wrapper, router, auth } = await mountApp('/', { token: '1|revoked' })

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('login'))
    expect(auth.sessionExpired).toBe(true)
    await vi.waitFor(() => expect(wrapper.text()).toContain('Tu sesión terminó.'))
  })

  it('signs out and revokes the token', async () => {
    const fetchMock = mockFetch((url) =>
      url.endsWith('/logout') ? jsonResponse(200, { success: true }) : profileResponse(),
    )
    const { wrapper, router } = await mountApp('/', { token: '1|abc' })

    await button(wrapper, 'Cerrar sesión').trigger('click')

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('login'))
    await vi.waitFor(() => {
      const logoutCall = fetchMock.mock.calls.findIndex(([url]) => String(url).endsWith('/logout'))
      expect(logoutCall).toBeGreaterThanOrEqual(0)
      expect(sentHeaders(fetchMock, logoutCall).Authorization).toBe('Bearer 1|abc')
    })
  })

  it('warns before signing out with changes still to send', async () => {
    mockFetch(() => profileResponse())
    const { wrapper, router } = await mountApp('/', { token: '1|abc' })
    pendingCount.value = 1

    await button(wrapper, 'Cerrar sesión').trigger('click')
    expect(wrapper.text()).toContain('Tienes 1 cambio sin enviar.')

    await button(wrapper, 'Seguir conectado').trigger('click')
    expect(wrapper.text()).not.toContain('sin enviar')
    expect(router.currentRoute.value.name).toBe('home')

    pendingCount.value = 3
    await button(wrapper, 'Cerrar sesión').trigger('click')
    expect(wrapper.text()).toContain('Tienes 3 cambios sin enviar.')

    await button(wrapper, 'Cerrar sesión de todos modos').trigger('click')
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('login'))
  })
})

describe('App', () => {
  it('only leaves screens that need a session when it ends', async () => {
    const { router, auth } = await mountApp('/login')
    const navigate = vi.spyOn(router, 'replace')

    auth.token = '1|abc'
    await nextTick()
    auth.token = null
    await nextTick()

    expect(navigate).not.toHaveBeenCalled()
    expect(router.currentRoute.value.name).toBe('login')
  })
})
