import type { VueWrapper } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { deferred, mountApp } from '@/__tests__/app'
import { failingFetch, jsonResponse, mockFetch } from '@/__tests__/helpers'
import { kvSet } from '@/lib/db'

// As App\Notifications\ResetPassword writes it, with the email encoded.
const LINK = '/password/reset#token=abc123&email=ana%2Bliga%40example.com'

async function choose(wrapper: VueWrapper, password: string, confirmation = password) {
  const [first, second] = wrapper.findAll('input[type="password"]')
  await first!.setValue(password)
  await second!.setValue(confirmation)
  await wrapper.get('form').trigger('submit')
}

function link(wrapper: VueWrapper, text: string) {
  return wrapper.findAll('a').find((candidate) => candidate.text() === text)
}

function fieldErrors(wrapper: VueWrapper) {
  return wrapper.findAll('.field__error').map((error) => error.text())
}

describe('ResetPasswordView', () => {
  it('changes the password with what the link carries, then leads to signing in', async () => {
    const answer = deferred<Response>()
    const fetchMock = mockFetch(() => answer.promise)
    const { wrapper, router } = await mountApp(LINK)

    expect(wrapper.text()).toContain('Para la cuenta ana+liga@example.com.')
    await choose(wrapper, 'new-password')
    expect(wrapper.get('button[type="submit"]').text()).toBe('Guardando…')
    await wrapper.get('form').trigger('submit')
    answer.resolve(jsonResponse(200, { success: true }))

    await vi.waitFor(() =>
      expect(wrapper.get('.alert--success').text()).toContain('Tu contraseña cambió'),
    )
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]!
    expect(String(url)).toMatch(/\/password\/reset$/)
    expect(JSON.parse(String(init?.body))).toEqual({
      email: 'ana+liga@example.com',
      token: 'abc123',
      password: 'new-password',
      c_password: 'new-password',
    })
    expect(wrapper.find('form').exists()).toBe(false)

    await link(wrapper, 'Iniciar sesión')!.trigger('click')
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('login'))
  })

  it('ends this device’s session when it is the same account', async () => {
    await kvSet('auth.account', 'ana+liga@example.com')
    mockFetch(() => jsonResponse(200, { success: true }))
    const { wrapper, auth } = await mountApp(LINK, { token: '1|abc' })

    await choose(wrapper, 'new-password')

    await vi.waitFor(() => expect(link(wrapper, 'Iniciar sesión')).toBeDefined())
    expect(auth.isAuthenticated).toBe(false)
  })

  it('leaves another account signed in on this device', async () => {
    await kvSet('auth.account', 'beto@example.com')
    mockFetch(() => jsonResponse(200, { success: true }))
    const { wrapper, auth } = await mountApp(LINK, { token: '2|bob' })

    await choose(wrapper, 'new-password')

    await vi.waitFor(() => expect(link(wrapper, 'Ir al inicio')).toBeDefined())
    expect(link(wrapper, 'Iniciar sesión')).toBeUndefined()
    expect(auth.token).toBe('2|bob')
  })

  it('catches mistakes without using the connection', async () => {
    const fetchMock = mockFetch(() => jsonResponse(200, {}))
    const { wrapper } = await mountApp(LINK)

    await choose(wrapper, '')
    expect(fieldErrors(wrapper)).toEqual(['Escribe una contraseña.'])

    await choose(wrapper, 'seven77', 'other')
    expect(fieldErrors(wrapper)).toEqual([
      'La contraseña debe tener al menos 8 caracteres.',
      'Las contraseñas no coinciden.',
    ])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('shows the API’s messages next to each field', async () => {
    mockFetch(() =>
      jsonResponse(400, {
        success: false,
        error: { password: ['Muy corta.'], c_password: ['No coincide.'] },
      }),
    )
    const { wrapper } = await mountApp(LINK)

    await choose(wrapper, 'new-password')

    await vi.waitFor(() => expect(fieldErrors(wrapper)).toEqual(['Muy corta.', 'No coincide.']))
  })

  it('offers another link when this one no longer works, until a new one is opened', async () => {
    mockFetch(() => jsonResponse(400, { success: false, message: 'El enlace no es válido.' }))
    const { wrapper, router } = await mountApp(LINK)

    await choose(wrapper, 'new-password')

    await vi.waitFor(() =>
      expect(wrapper.get('[role="alert"]').text()).toBe(
        'Este enlace ya no sirve: venció o ya se usó.',
      ),
    )
    expect(wrapper.find('form').exists()).toBe(false)
    // It may have worked, with the answer lost on the way.
    expect(wrapper.text()).toContain('Si ya cambiaste tu contraseña con él, inicia sesión')
    expect(link(wrapper, 'Iniciar sesión')).toBeDefined()
    expect(link(wrapper, 'Pedir otro enlace')?.attributes('href')).toBe('/password/forgot')

    await router.push('/password/reset#token=def456&email=ana%40example.com')

    expect(wrapper.text()).toContain('Para la cuenta ana@example.com.')
    expect(wrapper.find('form').exists()).toBe(true)
  })

  it.each([
    '/password/reset',
    '/password/reset#token=abc123',
    '/password/reset#email=ana%40example.com',
    '/password/reset#token=&email=ana%40example.com',
  ])('says the link is incomplete at %s', async (path) => {
    const { wrapper } = await mountApp(path)

    expect(wrapper.get('[role="alert"]').text()).toContain('Este enlace está incompleto.')
    expect(wrapper.find('form').exists()).toBe(false)
    expect(link(wrapper, 'Pedir otro enlace')).toBeDefined()
  })

  it('explains that it needs a connection, and keeps the form', async () => {
    failingFetch()
    const { wrapper } = await mountApp(LINK)

    await choose(wrapper, 'new-password')

    await vi.waitFor(() =>
      expect(wrapper.get('[role="alert"]').text()).toContain('No se pudo conectar con Montana.'),
    )
    expect(wrapper.text()).toContain('Necesitas conexión para cambiar tu contraseña.')
    expect(wrapper.find('form').exists()).toBe(true)
  })
})
