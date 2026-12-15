import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { createAppRouter } from '..'

async function visit(path: string, token: string | null = null) {
  useAuthStore().token = token
  const router = createAppRouter(createMemoryHistory())
  await router.push(path)

  return router.currentRoute.value
}

describe('router', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('welcomes visitors who open the app', async () => {
    const route = await visit('/')

    expect(route.name).toBe('welcome')
    expect(route.query).toEqual({})
  })

  it.each([
    '/?tab=equipos',
    '/ligas/5',
    '/ligas/5/torneos/nuevo',
    '/ligas/5/torneos/11/editar',
    '/equipos/7',
    '/equipos/nuevo',
    '/perfil',
  ])('asks visitors to sign in before opening %s', async (path) => {
    const route = await visit(path)

    expect(route.name).toBe('login')
    expect(route.query.redirect).toBe(path)
  })

  it('opens a team for signed-in users', async () => {
    const route = await visit('/equipos/7', '1|abc')

    expect(route.name).toBe('team')
    expect(route.params.id).toBe('7')
  })

  it('opens the form to create a team for signed-in users', async () => {
    expect((await visit('/equipos/nuevo', '1|abc')).name).toBe('team-new')
  })

  it('opens the profile form for signed-in users', async () => {
    expect((await visit('/perfil', '1|abc')).name).toBe('profile')
  })

  it('opens a league for signed-in users', async () => {
    const route = await visit('/ligas/5', '1|abc')

    expect(route.name).toBe('league')
    expect(route.params.id).toBe('5')
  })

  it('opens the form to create a tournament in a league', async () => {
    const route = await visit('/ligas/5/torneos/nuevo', '1|abc')

    expect(route.name).toBe('tournament-new')
    expect(route.params).toEqual({ id: '5' })
  })

  it('opens the form to edit a tournament', async () => {
    const route = await visit('/ligas/5/torneos/11/editar', '1|abc')

    expect(route.name).toBe('tournament-edit')
    expect(route.params).toEqual({ id: '5', tournamentId: '11' })
  })

  it('lets visitors create an account', async () => {
    expect((await visit('/registro')).name).toBe('register')
  })

  it.each(['/bienvenida', '/login', '/registro'])(
    'takes signed-in users from %s to home',
    async (path) => {
      expect((await visit(path, '1|abc')).name).toBe('home')
    },
  )

  it.each([
    '/no-existe',
    '/ligas/abc',
    '/ligas/5/torneos',
    '/ligas/5/torneos/abc/editar',
    '/equipos/abc',
  ])('sends unknown addresses like %s home', async (path) => {
    expect((await visit(path, '1|abc')).name).toBe('home')
  })
})
