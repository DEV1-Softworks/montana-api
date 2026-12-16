import type { VueWrapper } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { fakeApi } from '@/__tests__/api'
import { mountApp } from '@/__tests__/app'
import { failingFetch, jsonResponse, mockFetch } from '@/__tests__/helpers'
import { kvGet } from '@/lib/db'
import { pendingCount } from '@/lib/outbox'

async function signIn(wrapper: VueWrapper, email = 'ana@example.com', password = 'secret') {
  await wrapper.get('input[type="email"]').setValue(email)
  await wrapper.get('input[type="password"]').setValue(password)
  await wrapper.get('form').trigger('submit')
}

describe('LoginView', () => {
  it('catches empty fields without using the connection', async () => {
    const fetchMock = mockFetch(() => jsonResponse(200, {}))
    const { wrapper } = await mountApp('/login')

    await signIn(wrapper, '', '')

    expect(wrapper.text()).toContain('Escribe un correo electrónico válido.')
    expect(wrapper.text()).toContain('Escribe tu contraseña.')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('leads to recovering a forgotten password', async () => {
    const { wrapper, router } = await mountApp('/login')

    await wrapper
      .findAll('a')
      .find((link) => link.text() === '¿Olvidaste tu contraseña?')!
      .trigger('click')

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('password-forgot'))
  })

  it('signs in and opens home', async () => {
    const fetchMock = fakeApi()
    const { wrapper, router } = await mountApp('/login')

    await signIn(wrapper, '  ana@example.com ')

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('home'))
    await vi.waitFor(() => expect(wrapper.text()).toContain('Hola, Ana'))
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toMatchObject({
      email: 'ana@example.com',
    })
    await expect(kvGet('auth.token')).resolves.toBe('1|abc')
  })

  it('returns to the page the user was going to', async () => {
    fakeApi()
    const { wrapper, router } = await mountApp('/?tab=equipos')

    await signIn(wrapper)

    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/?tab=equipos'))
  })

  it('ignores redirects that leave the app', async () => {
    fakeApi()
    const { wrapper, router } = await mountApp('/login?redirect=//evil.example')

    await signIn(wrapper)

    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/'))
  })

  it('explains wrong credentials', async () => {
    mockFetch(() => jsonResponse(401, { success: false, error: 'Unauthorized' }))
    const { wrapper } = await mountApp('/login')

    await signIn(wrapper)

    await vi.waitFor(() => expect(wrapper.text()).toContain('Correo o contraseña incorrectos.'))
    expect(wrapper.get('button[type="submit"]').text()).toBe('Entrar')
  })

  it('shows the API’s validation messages next to each field', async () => {
    mockFetch(() =>
      jsonResponse(400, { success: false, error: { email: ['El correo no es válido.'] } }),
    )
    const { wrapper } = await mountApp('/login')

    await signIn(wrapper)

    await vi.waitFor(() =>
      expect(wrapper.get('.field__error').text()).toBe('El correo no es válido.'),
    )
  })

  it('explains that signing in needs a connection', async () => {
    failingFetch()
    const { wrapper } = await mountApp('/login')

    await signIn(wrapper)

    await vi.waitFor(() => expect(wrapper.text()).toContain('No se pudo conectar con Montana.'))
    expect(wrapper.text()).toContain('Necesitas conexión para iniciar sesión.')
  })

  it('asks for the same account when an expired session left changes behind', async () => {
    const { wrapper, auth } = await mountApp('/login')

    auth.sessionExpired = true
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toContain('Tu sesión terminó.')
    expect(wrapper.text()).not.toContain('misma cuenta')

    pendingCount.value = 2
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toContain('Usa la misma cuenta para enviar tus cambios pendientes')
  })
})
