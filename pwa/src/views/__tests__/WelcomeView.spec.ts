import { describe, expect, it, vi } from 'vitest'
import { mountApp } from '@/__tests__/app'
import { failingFetch } from '@/__tests__/helpers'

async function welcome() {
  // The welcome page needs no connection at all.
  const fetchMock = failingFetch()
  const mounted = await mountApp('/')

  return { ...mounted, fetchMock }
}

function link(wrapper: Awaited<ReturnType<typeof mountApp>>['wrapper'], text: string) {
  const found = wrapper.findAll('a').find((candidate) => candidate.text() === text)

  if (!found) {
    throw new Error(`No link "${text}" in: ${wrapper.text()}`)
  }

  return found
}

describe('WelcomeView', () => {
  it('tells visitors what Montana is without using the connection', async () => {
    const { wrapper, router, fetchMock } = await welcome()

    expect(router.currentRoute.value.name).toBe('welcome')
    expect(wrapper.get('h1').text()).toBe('Tu liga de flag football, en tu teléfono.')
    expect(wrapper.findAll('h2').map((heading) => heading.text())).toEqual([
      'Tus equipos',
      'Ligas y torneos',
      'Funciona sin señal',
    ])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    ['Crear cuenta', '/registro', 'register'],
    ['Iniciar sesión', '/login', 'login'],
  ])('“%s” opens %s', async (text, href, name) => {
    const { wrapper, router } = await welcome()
    const cta = link(wrapper, text)

    expect(cta.attributes('href')).toBe(href)
    await cta.trigger('click')

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe(name))
  })
})
