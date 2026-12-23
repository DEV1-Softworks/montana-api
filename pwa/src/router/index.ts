import {
  createRouter,
  createWebHistory,
  type Router,
  type RouteRecordRaw,
  type RouterHistory,
} from 'vue-router'
import { useAuthStore } from '@/stores/auth'
// What a new visitor sees first ships in the main bundle: on a slow
// connection a separate download would delay it.
import LoginView from '@/views/LoginView.vue'
import WelcomeView from '@/views/WelcomeView.vue'

export const routes: RouteRecordRaw[] = [
  {
    path: '/',
    name: 'home',
    component: () => import('@/views/HomeView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/profile',
    name: 'profile',
    component: () => import('@/views/ProfileView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/account',
    name: 'account',
    component: () => import('@/views/AccountView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/teams/new',
    name: 'team-new',
    component: () => import('@/views/TeamFormView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/teams/:id(\\d+)',
    name: 'team',
    component: () => import('@/views/TeamView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/teams/:id(\\d+)/edit',
    name: 'team-edit',
    component: () => import('@/views/TeamFormView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/leagues/new',
    name: 'league-new',
    component: () => import('@/views/LeagueFormView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/leagues/:id(\\d+)',
    name: 'league',
    component: () => import('@/views/LeagueView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/leagues/:id(\\d+)/edit',
    name: 'league-edit',
    component: () => import('@/views/LeagueFormView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/leagues/:id(\\d+)/tournaments/new',
    name: 'tournament-new',
    component: () => import('@/views/TournamentFormView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/leagues/:id(\\d+)/tournaments/:tournamentId(\\d+)',
    name: 'tournament',
    component: () => import('@/views/TournamentView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/leagues/:id(\\d+)/tournaments/:tournamentId(\\d+)/edit',
    name: 'tournament-edit',
    component: () => import('@/views/TournamentFormView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/leagues/:id(\\d+)/tournaments/:tournamentId(\\d+)/fixtures',
    name: 'fixtures',
    component: () => import('@/views/FixturesView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/leagues/:id(\\d+)/tournaments/:tournamentId(\\d+)/fixtures/:fixtureId(\\d+)/edit',
    name: 'fixture-edit',
    component: () => import('@/views/FixtureFormView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/leagues/:id(\\d+)/tournaments/:tournamentId(\\d+)/fixtures/:fixtureId(\\d+)/result',
    name: 'fixture-result',
    component: () => import('@/views/ResultFormView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/leagues/:id(\\d+)/tournaments/:tournamentId(\\d+)/fixtures/:fixtureId(\\d+)/stats',
    name: 'fixture-stats',
    component: () => import('@/views/FixtureStatsView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/leagues/:id(\\d+)/tournaments/:tournamentId(\\d+)/stats',
    name: 'tournament-stats',
    component: () => import('@/views/TournamentStatsView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/leagues/:id(\\d+)/tournaments/:tournamentId(\\d+)/standings',
    name: 'standings',
    component: () => import('@/views/StandingsView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/welcome',
    name: 'welcome',
    component: WelcomeView,
    meta: { guestOnly: true },
  },
  {
    path: '/login',
    name: 'login',
    component: LoginView,
    meta: { guestOnly: true },
  },
  {
    path: '/register',
    name: 'register',
    component: () => import('@/views/RegisterView.vue'),
    meta: { guestOnly: true },
  },
  // Open to signed-in users too: someone can forget their password while
  // still signed in here, and open the emailed link on this device.
  {
    path: '/password/forgot',
    name: 'password-forgot',
    component: () => import('@/views/ForgotPasswordView.vue'),
  },
  {
    path: '/password/reset',
    name: 'password-reset',
    component: () => import('@/views/ResetPasswordView.vue'),
  },
  {
    // A tournament's public link: open to visitors and to signed-in users
    // alike, so it has neither of the two marks.
    path: '/t/:token([a-z0-9]{32})',
    name: 'public-tournament',
    component: () => import('@/views/PublicTournamentView.vue'),
  },
  { path: '/:pathMatch(.*)*', redirect: '/' },
]

export function createAppRouter(
  history: RouterHistory = createWebHistory(import.meta.env.BASE_URL),
): Router {
  const router = createRouter({ history, routes })

  router.beforeEach((to) => {
    const auth = useAuthStore()

    if (to.meta.requiresAuth && !auth.isAuthenticated) {
      // Visitors opening the app get the welcome page; a link to a
      // specific screen asks them to sign in and then takes them there.
      return to.fullPath === '/'
        ? { name: 'welcome' }
        : { name: 'login', query: { redirect: to.fullPath } }
    }

    if (to.meta.guestOnly && auth.isAuthenticated) {
      return { name: 'home' }
    }

    return true
  })

  return router
}
