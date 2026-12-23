<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { fetchMyInvitations, MY_INVITATIONS_KEY } from '@/api/invitations'
import { fetchLeagues, LEAGUES_KEY, leaguesWithPendingChanges } from '@/api/leagues'
import { fetchMovedFixtures, MOVED_FIXTURES_KEY } from '@/api/movedFixtures'
import { CURRENT_USER_KEY, fetchCurrentUser, profileBeingSaved } from '@/api/profile'
import { fetchMySuspensions, MY_SUSPENSIONS_KEY } from '@/api/suspensions'
import {
  droppedPlayers,
  fetchMyTeams,
  fetchPlayerTeams,
  MY_TEAMS_KEY,
  PLAYER_TEAMS_KEY,
  teamsBeingCreated,
  teamsWithPendingChanges,
} from '@/api/teams'
import AppAlert from '@/components/AppAlert.vue'
import AppButton from '@/components/AppButton.vue'
import DataFreshness from '@/components/DataFreshness.vue'
import InvitationsCard from '@/components/InvitationsCard.vue'
import NoticesCard from '@/components/NoticesCard.vue'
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
const leagues = useAccountResource(LEAGUES_KEY, fetchLeagues)
// What the user is told first: the matches they have to miss because of
// their cards, and the matches of their teams that were moved.
const suspensions = useAccountResource(MY_SUSPENSIONS_KEY, fetchMySuspensions)
const moved = useAccountResource(MOVED_FIXTURES_KEY, fetchMovedFixtures)
// The teams that invited them to play, for them to answer.
const invitations = useAccountResource(MY_INVITATIONS_KEY, fetchMyInvitations)

onMounted(() => {
  void invitations.load()
  void suspensions.load()
  void moved.load()
  void account.load()
  void teams.load()
  void playerTeams.load()
  void leagues.load()
})

const user = account.data
const greeting = computed(() => (user.value ? `Hola, ${user.value.name}` : 'Hola'))

// A profile saved on the device shows at once, signal or not, until the
// API has it and the saved user changes too (see rememberSavedProfile).
const profileToSend = computed(() => profileBeingSaved(pendingEntries.value))
const profile = computed(() => profileToSend.value ?? user.value?.profile ?? null)
const needsProfile = computed(() => user.value !== undefined && profile.value === null)

// A team the user is leaving goes away at once, signal or not, while the
// change waits in the outbox (see TeamView). Once the API accepts it, it
// leaves the saved list too (see forgetDroppedPlayer).
const teamsIPlayOn = computed(() => {
  const myId = user.value?.id

  return teamsWithPendingChanges(playerTeams.data.value ?? [], pendingEntries.value).filter(
    (team) => myId === undefined || !droppedPlayers(pendingEntries.value, team.id).has(myId),
  )
})

// Teams created on the device show at once, signal or not, until the API
// creates them and they join the saved list (see rememberCreatedTeam).
const newTeams = computed(() => teamsBeingCreated(pendingEntries.value))
// Teams being changed or deleted show that way right away too (see
// updateSavedTeam).
const savedTeams = teams.data
const captainedTeams = computed(() =>
  teamsWithPendingChanges(savedTeams.value ?? [], pendingEntries.value),
)

// Leagues being created, changed or deleted show that way right away too
// (see updateSavedLeagues).
const savedLeagues = leagues.data
const listedLeagues = computed(() =>
  leaguesWithPendingChanges(savedLeagues.value ?? [], pendingEntries.value),
)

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
        <template v-if="profile"> · {{ profile.first_name }} {{ profile.last_name }} </template>
        <template v-if="profileToSend"> · Por enviar</template>
      </p>
    </header>

    <section v-if="needsProfile" class="card" aria-labelledby="profile-title">
      <h2 id="profile-title" class="card__title">Completa tu perfil</h2>
      <p class="muted">Así tus equipos verán tu nombre completo.</p>
      <AppButton :to="{ name: 'profile' }" block>Completar perfil</AppButton>
    </section>

    <InvitationsCard :invitations="invitations" />
    <NoticesCard :fixtures="moved" :suspensions="suspensions" />

    <DataFreshness
      :resources="[account, teams, playerTeams, leagues, moved, suspensions, invitations]"
    />

    <section class="card" aria-labelledby="teams-title">
      <h2 id="teams-title" class="card__title">Equipos que capitaneas</h2>
      <TeamLinks
        v-if="captainedTeams.length + newTeams.length > 0"
        :teams="captainedTeams"
        :pending="newTeams"
      />
      <p v-else-if="savedTeams !== undefined" class="muted">Todavía no capitaneas ningún equipo.</p>
      <!-- Nothing saved yet: still loading, or why it couldn't. -->
      <ResourceBlock
        v-else
        :resource="teams"
        loading-text="Cargando tus equipos…"
        empty-text="Todavía no capitaneas ningún equipo."
      />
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
      <ul v-if="listedLeagues.length > 0" class="list">
        <li
          v-for="league in listedLeagues"
          :key="league.key"
          :class="{ list__item: league.id === undefined }"
        >
          <RouterLink
            v-if="league.id !== undefined"
            :to="{ name: 'league', params: { id: league.id } }"
            class="list__link"
          >
            <span class="intro">
              <strong>{{ league.league_name }}</strong>
              <span v-if="league.address" class="muted">{{ league.address }}</span>
              <span v-if="league.pending" class="muted">Por enviar</span>
            </span>
          </RouterLink>
          <!-- Still waiting to be created: it has no page yet. -->
          <span v-else class="intro">
            <strong>{{ league.league_name }}</strong>
            <span class="muted">{{ league.address }}</span>
            <span class="muted">Por enviar</span>
          </span>
        </li>
      </ul>
      <p v-else-if="savedLeagues !== undefined" class="muted">Todavía no hay ligas registradas.</p>
      <!-- Nothing saved yet: still loading, or why it couldn't. -->
      <ResourceBlock
        v-else
        :resource="leagues"
        loading-text="Cargando las ligas…"
        empty-text="Todavía no hay ligas registradas."
      />
      <AppButton :to="{ name: 'league-new' }" variant="secondary" block>Crear liga</AppButton>
    </section>

    <div class="stack">
      <AppButton v-if="profile" :to="{ name: 'profile' }" variant="secondary" block>
        Editar perfil
      </AppButton>
      <AppButton :to="{ name: 'account' }" variant="secondary" block>Tu cuenta</AppButton>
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
