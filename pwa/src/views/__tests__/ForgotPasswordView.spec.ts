import type { VueWrapper } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { deferred, mountApp } from '@/__tests__/app'
import { failingFetch, jsonResponse, mockFetch } from '@/__tests__/helpers'

async function askFor(wrapper: VueWrapper, email: string) {
  await wrapper.get('input[type="email"]').setValue(email)
  await wrapper.get('form').trigger('submit')
}

describe('ForgotPasswordView', () => {
  it('catches a missing email without using the connection', async () => {
    const fetchMock = mockFetch(() => jsonResponse(200, {}))
    const { wrapper } = await mountApp('/password/forgot')

    await askFor(wrapper, 'ana')

    expect(wrapper.get('.field__error').text()).toBe('Escribe un correo electrónico válido.')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('asks for the link once and says where to look, without saying if the account exists', async () => {
    const answer = deferred<Response>()
    const fetchMock = mockFetch(() => answer.promise)
    const { wrapper } = await mountApp('/password/forgot')

    await askFor(wrapper, ' ana@example.com ')
    expect(wrapper.get('button[type="submit"]').text()).toBe('Enviando…')
    await wrapper.get('form').trigger('submit')
    answer.resolve(jsonResponse(200, { success: true }))

    await vi.waitFor(() =>
      expect(wrapper.get('.alert--success').text()).toContain(
        'Si hay una cuenta con ana@example.com, le enviamos un enlace',
      ),
    )
    expect(wrapper.text()).toContain('busca en el correo no deseado')
    expect(wrapper.find('form').exists()).toBe(false)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]!
    expect(String(url)).toMatch(/\/password\/forgot$/)
    expect(init?.method).toBe('POST')
    expect(JSON.parse(String(init?.body))).toEqual({ email: 'ana@example.com' })
  })

  it('lets them ask for another, with the email still there', async () => {
    mockFetch(() => jsonResponse(200, { success: true }))
    const { wrapper } = await mountApp('/password/forgot')
    await askFor(wrapper, 'ana@example.com')
    await vi.waitFor(() => expect(wrapper.find('form').exists()).toBe(false))

    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Pedir otro enlace')!
      .trigger('click')

    expect(wrapper.get<HTMLInputElement>('input[type="email"]').element.value).toBe(
      'ana@example.com',
    )
  })

  it('shows the API’s message about the email', async () => {
    mockFetch(() => jsonResponse(400, { success: false, error: { email: ['Correo no válido.'] } }))
    const { wrapper } = await mountApp('/password/forgot')

    await askFor(wrapper, 'ana@x')

    await vi.waitFor(() => expect(wrapper.get('.field__error').text()).toBe('Correo no válido.'))
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it('explains when they asked too many times', async () => {
    mockFetch(() => jsonResponse(429, { success: false, message: 'Pediste demasiados enlaces.' }))
    const { wrapper } = await mountApp('/password/forgot')

    await askFor(wrapper, 'ana@example.com')

    await vi.waitFor(() =>
      expect(wrapper.get('[role="alert"]').text()).toContain('Demasiados intentos.'),
    )
  })

  it('explains that it needs a connection', async () => {
    failingFetch()
    const { wrapper } = await mountApp('/password/forgot')

    await askFor(wrapper, 'ana@example.com')

    await vi.waitFor(() => expect(wrapper.text()).toContain('No se pudo conectar con Montana.'))
    expect(wrapper.text()).toContain('Necesitas conexión para pedir el enlace.')
  })
})
