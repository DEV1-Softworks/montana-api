import type { VueWrapper } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { mountApp } from '@/__tests__/app'
import { failingFetch, jsonResponse, mockFetch } from '@/__tests__/helpers'

const filled = {
  name: ' Ana ',
  email: 'ana@example.com',
  password: 'secret-password',
  passwordConfirmation: 'secret-password',
}

async function fillIn(wrapper: VueWrapper, values: Partial<typeof filled> = {}) {
  const { name, email, password, passwordConfirmation } = { ...filled, ...values }
  const [nameInput, emailInput, passwordInput, confirmationInput] = wrapper.findAll('input')

  await nameInput!.setValue(name)
  await emailInput!.setValue(email)
  await passwordInput!.setValue(password)
  await confirmationInput!.setValue(passwordConfirmation)
  await wrapper.get('form').trigger('submit')
}

function fieldErrors(wrapper: VueWrapper) {
  return wrapper.findAll('.field__error').map((error) => error.text())
}

describe('RegisterView', () => {
  it('catches mistakes without using the connection', async () => {
    const fetchMock = mockFetch(() => jsonResponse(200, {}))
    const { wrapper } = await mountApp('/registro')

    await fillIn(wrapper, { name: '  ', email: 'ana', password: '', passwordConfirmation: 'x' })

    expect(fieldErrors(wrapper)).toEqual([
      'Escribe tu nombre.',
      'Escribe un correo electrónico válido.',
      'Escribe una contraseña.',
      'Las contraseñas no coinciden.',
    ])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('asks for a password of at least 8 characters, counting an emoji as one', async () => {
    const fetchMock = mockFetch(() => jsonResponse(200, {}))
    const { wrapper } = await mountApp('/registro')

    expect(wrapper.text()).toContain('Al menos 8 caracteres.')

    // Seven characters, though JavaScript's .length says 8.
    await fillIn(wrapper, { password: 'abcdef😀', passwordConfirmation: 'abcdef😀' })

    expect(fieldErrors(wrapper)).toEqual(['La contraseña debe tener al menos 8 caracteres.'])
    expect(wrapper.text()).not.toContain('Al menos 8 caracteres.')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('warns that temporary emails are not accepted', async () => {
    const { wrapper } = await mountApp('/registro')

    expect(wrapper.text()).toContain('No se aceptan correos temporales o desechables.')
  })

  it('creates the account and opens home', async () => {
    const fetchMock = mockFetch((url) =>
      url.endsWith('/register')
        ? jsonResponse(200, { success: true, access_token: '1|abc' })
        : jsonResponse(404),
    )
    const { wrapper, router } = await mountApp('/registro')

    await fillIn(wrapper)

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('home'))
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toMatchObject({
      name: 'Ana',
      c_password: 'secret-password',
    })
  })

  it('shows the API’s validation messages, the device one as a general error', async () => {
    mockFetch(() =>
      jsonResponse(400, {
        success: false,
        error: {
          email: ['El correo ya está registrado.'],
          c_password: ['La confirmación no coincide.'],
          device_id: ['El dispositivo no es válido.'],
        },
      }),
    )
    const { wrapper } = await mountApp('/registro')

    await fillIn(wrapper)

    await vi.waitFor(() =>
      expect(fieldErrors(wrapper)).toEqual([
        'El correo ya está registrado.',
        'La confirmación no coincide.',
      ]),
    )
    expect(wrapper.get('[role="alert"]').text()).toBe('El dispositivo no es válido.')
  })

  it('shows no general error when every message belongs to a field', async () => {
    mockFetch(() => jsonResponse(400, { success: false, error: { email: ['Correo temporal.'] } }))
    const { wrapper } = await mountApp('/registro')

    await fillIn(wrapper)

    await vi.waitFor(() => expect(fieldErrors(wrapper)).toEqual(['Correo temporal.']))
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it('explains that creating an account needs a connection', async () => {
    failingFetch()
    const { wrapper } = await mountApp('/registro')

    await fillIn(wrapper)

    await vi.waitFor(() => expect(wrapper.text()).toContain('No se pudo conectar con Montana.'))
    expect(wrapper.text()).toContain('Necesitas conexión para crear tu cuenta.')
  })
})
