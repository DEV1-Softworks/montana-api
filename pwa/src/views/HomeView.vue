<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { fetchLeagues } from '@/api/leagues'
import { CURRENT_USER_KEY, fetchCurrentUser } from '@/api/profile'
import {
  droppedPlayers,
  fetchMyTeams,
  fetchPlayerTeams,
  MY_TEAMS_KEY,
  PLAYER_TEAMS_KEY,
  teamsBeingCreated,
} from '@/api/teams'
import AppAlert from '@/components/AppAlert.vue'
import AppButton from '@/components/AppButton.vue'
import DataFreshness from '@/components/DataFreshness.vue'
import ResourceBlock from '@/components/ResourceBlock.vue'
import TeamLinks from '@/components/TeamLinks.vue'
import { useAccountResource } from '@/composables/useAccountResource'
import { pendingCount, pendingEntries } from '@/lib/outbox'
import { useAuthStore } from '@/stores/auth'

const auth = useAuthStore()

// Each shows its saved copy at once and refreshes in the background.
const account = useAccountResource(CURRENT_USER_KEY, fetchCurrentUser)
const teams = useAccountResource(MY_TEAMS_KEY, fetchMyTeams)
const playerTeams = useAccountResource(PLAYER_TEAMS_KEY, fetchPlayerTeams)
const leagues = useAccountResource('leagues', fetchLeagues)

onMounted(() => {
  void account.load()
  void teams.load()
  void playerTeams.load()
  void leagues.load()
})

const user = account.data
const greeting = computed(() => (user.value ? `Hola, ${user.value.name}` : 'Hola'))

// A team the user is leaving goes away at once, signal or not, while the
// change waits in the outbox (see TeamView). Once the API accepts it, it
// leaves the saved list too (see forgetDroppedPlayer).
const teamsIPlayOn = computed(() => {
  const myId = user.value?.id

  return (playerTeams.data.value ?? []).filter(
    (team) => myId === undefined || !droppedPlayers(pendingEntries.value, team.id).has(myId),
  )
})

// Teams created on the device show at once, signal or not, until the API
// creates them and they join the saved list (see rememberCreatedTeam).
const newTeams = computed(() => teamsBeingCreated(pendingEntries.value))
const hasSavedTeams = computed(() => (teams.data.value?.length ?? 0) > 0)

const confirmingLogout = ref(false)
const pendingText = computed(() =>
  pendingCount.value === 1 ? '1 cambio' : `${pendingCount.value} cambios`,
)

async function logout(): Promise<void> {
  if (pendingCount.value > 0 && !confirmingLogout.value) {
    confirmingLogout.value = true

    return
  }

  confirmingLogout.value = false
  await auth.logout()
}
</script>

<template>
  <section class="page">
    <header class="intro">
      <h1 class="page__title">{{ greeting }}</h1>
      <p v-if="user" class="muted">
        {{ user.email }}
        <template v-if="user.profile">
          · {{ user.profile.first_name }} {{ user.profile.last_name }}
        </template>
      </p>
    </header>

    <AppAlert v-if="user && user.profile === null" tone="info">
      Aún no completas tu perfil. Pronto podrás hacerlo desde aquí.
    </AppAlert>

    <DataFreshness :resources="[account, teams, playerTeams, leagues]" />

    <section class="card" aria-labelledby="teams-title">
      <h2 id="teams-title" class="card__title">Equipos que capitaneas</h2>
      <TeamLinks v-if="newTeams.length > 0 && !hasSavedTeams" :teams="[]" :pending="newTeams" />
      <ResourceBlock
        v-else
        :resource="teams"
        loading-text="Cargando tus equipos…"
        empty-text="Todavía no capitaneas ningún equipo."
      >
        <template #default="{ data }">
          <TeamLinks :teams="data" :pending="newTeams" />
        </template>
      </ResourceBlock>
      <AppButton :to="{ name: 'team-new' }" variant="secondary" block>Crear equipo</AppButton>
    </section>

    <section class="card" aria-labelledby="player-teams-title">
      <h2 id="player-teams-title" class="card__title">Equipos en los que juegas</h2>
      <ResourceBlock
        :resource="playerTeams"
        loading-text="Cargando los equipos en los que juegas…"
        empty-text="Todavía no juegas en ningún equipo."
      >
        <TeamLinks v-if="teamsIPlayOn.length > 0" :teams="teamsIPlayOn" />
        <p v-else class="muted">Todavía no juegas en ningún equipo.</p>
      </ResourceBlock>
    </section>

    <section class="card" aria-labelledby="leagues-title">
      <h2 id="leagues-title" class="card__title">Ligas</h2>
      <ResourceBlock
        :resource="leagues"
        loading-text="Cargando las ligas…"
        empty-text="Todavía no hay ligas registradas."
      >
        <template #default="{ data }">
          <ul class="list">
            <li v-for="league in data" :key="league.id">
              <RouterLink :to="{ name: 'league', params: { id: league.id } }" class="list__link">
                <span class="intro">
                  <strong>{{ league.league_name }}</strong>
                  <span v-if="league.address" class="muted">{{ league.address }}</span>
                </span>
              </RouterLink>
            </li>
          </ul>
        </template>
      </ResourceBlock>
    </section>

    <div class="stack">
      <AppAlert v-if="confirmingLogout" tone="warning">
        Tienes {{ pendingText }} sin enviar. Si cierras sesión ahora se perderán.
      </AppAlert>
      <AppButton variant="secondary" block @click="logout">
        {{ confirmingLogout ? 'Cerrar sesión de todos modos' : 'Cerrar sesión' }}
      </AppButton>
      <AppButton v-if="confirmingLogout" block @click="confirmingLogout = false">
        Seguir conectado
      </AppButton>
    </div>
  </section>
</template>

<style scoped>
.intro {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}
</style>
