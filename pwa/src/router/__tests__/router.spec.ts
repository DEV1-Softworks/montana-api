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
    '/leagues/5',
    '/leagues/new',
    '/leagues/5/edit',
    '/leagues/5/tournaments/new',
    '/leagues/5/tournaments/11/edit',
    '/teams/7',
    '/teams/new',
    '/teams/7/edit',
    '/profile',
  ])('asks visitors to sign in before opening %s', async (path) => {
    const route = await visit(path)

    expect(route.name).toBe('login')
    expect(route.query.redirect).toBe(path)
  })

  it('opens a team for signed-in users', async () => {
    const route = await visit('/teams/7', '1|abc')

    expect(route.name).toBe('team')
    expect(route.params.id).toBe('7')
  })

  it('opens the form to create a team for signed-in users', async () => {
    expect((await visit('/teams/new', '1|abc')).name).toBe('team-new')
  })

  it('opens the form to edit a team', async () => {
    const route = await visit('/teams/7/edit', '1|abc')

    expect(route.name).toBe('team-edit')
    expect(route.params).toEqual({ id: '7' })
  })

  it('opens the profile form for signed-in users', async () => {
    expect((await visit('/profile', '1|abc')).name).toBe('profile')
  })

  it('opens a league for signed-in users', async () => {
    const route = await visit('/leagues/5', '1|abc')

    expect(route.name).toBe('league')
    expect(route.params.id).toBe('5')
  })

  it('opens the forms to create and edit a league', async () => {
    expect((await visit('/leagues/new', '1|abc')).name).toBe('league-new')

    const route = await visit('/leagues/5/edit', '1|abc')

    expect(route.name).toBe('league-edit')
    expect(route.params).toEqual({ id: '5' })
  })

  it('opens the form to create a tournament in a league', async () => {
    const route = await visit('/leagues/5/tournaments/new', '1|abc')

    expect(route.name).toBe('tournament-new')
    expect(route.params).toEqual({ id: '5' })
  })

  it('opens the form to edit a tournament', async () => {
    const route = await visit('/leagues/5/tournaments/11/edit', '1|abc')

    expect(route.name).toBe('tournament-edit')
    expect(route.params).toEqual({ id: '5', tournamentId: '11' })
  })

  it('lets visitors create an account', async () => {
    expect((await visit('/register')).name).toBe('register')
  })

  it.each(['/welcome', '/login', '/register'])(
    'takes signed-in users from %s to home',
    async (path) => {
      expect((await visit(path, '1|abc')).name).toBe('home')
    },
  )

  it.each([
    ['/password/forgot', 'password-forgot'],
    ['/password/reset#token=abc&email=ana%40example.com', 'password-reset'],
  ])('opens %s for visitors and signed-in users alike', async (path, name) => {
    expect((await visit(path)).name).toBe(name)
    expect((await visit(path, '1|abc')).name).toBe(name)
  })

  it('opens a tournament’s public link for visitors and signed-in users alike', async () => {
    const path = `/t/${'a1'.repeat(16)}`

    expect((await visit(path)).name).toBe('public-tournament')
    expect((await visit(path, '1|abc')).name).toBe('public-tournament')
    expect((await visit(path)).params.token).toBe('a1'.repeat(16))
  })

  it.each(['/t/abc', `/t/${'a'.repeat(31)}-`, `/t/${'a'.repeat(33)}`, '/t'])(
    'takes %s, which is no public link, for an unknown address',
    async (path) => {
      expect((await visit(path)).name).toBe('welcome')
      expect((await visit(path, '1|abc')).name).toBe('home')
    },
  )

  it.each([
    '/no-existe',
    '/leagues/abc',
    '/leagues/abc/edit',
    '/leagues/5/tournaments',
    '/leagues/5/tournaments/abc/edit',
    '/teams/abc',
    '/teams/abc/edit',
  ])('sends unknown addresses like %s home', async (path) => {
    expect((await visit(path, '1|abc')).name).toBe('home')
  })
})
