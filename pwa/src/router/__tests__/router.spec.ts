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

  it('sends visitors to sign in', async () => {
    const route = await visit('/')

    expect(route.name).toBe('login')
    expect(route.query).toEqual({})
  })

  it('remembers where a visitor was going', async () => {
    const route = await visit('/?tab=equipos')

    expect(route.name).toBe('login')
    expect(route.query.redirect).toBe('/?tab=equipos')
  })

  it('lets visitors create an account', async () => {
    expect((await visit('/registro')).name).toBe('register')
  })

  it.each(['/login', '/registro'])('takes signed-in users from %s to home', async (path) => {
    expect((await visit(path, '1|abc')).name).toBe('home')
  })

  it('sends unknown addresses home', async () => {
    expect((await visit('/no-existe', '1|abc')).name).toBe('home')
  })
})
