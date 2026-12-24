<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import {
  champion,
  fetchFixtures,
  fixturesKey,
  hasResults,
  hasSchedule,
  scheduleWithPendingChanges,
} from '@/api/fixtures'
import {
  fetchLeagueTournaments,
  fetchLeagues,
  LEAGUES_KEY,
  leaguesWithPendingChanges,
  leagueTournamentsKey,
} from '@/api/leagues'
import { CURRENT_USER_KEY, fetchCurrentUser } from '@/api/profile'
import { branchName } from '@/api/branches'
import { SOCCER, sportName, sportRules } from '@/api/sports'
import { suspensionRule } from '@/api/suspensions'
import type { Team } from '@/api/teams'
import { tournamentsWithPendingChanges } from '@/api/tournaments'
import {
  addTeamToTournament,
  fetchTournamentTeams,
  lookUpTeams,
  removeTeamFromTournament,
  tournamentTeamsKey,
  tournamentTeamsWithPendingChanges,
} from '@/api/tournamentTeams'
import AppAlert from '@/components/AppAlert.vue'
import AppButton from '@/components/AppButton.vue'
import AppTextField from '@/components/AppTextField.vue'
import DataFreshness from '@/components/DataFreshness.vue'
import PublicLinkCard from '@/components/PublicLinkCard.vue'
import ResourceBlock from '@/components/ResourceBlock.vue'
import TournamentFacts from '@/components/TournamentFacts.vue'
import TournamentGroupsCard from '@/components/TournamentGroupsCard.vue'
import { useAccountResource } from '@/composables/useAccountResource'
import { isOnline } from '@/lib/connectivity'
import { errorMessage, firstFieldErrors } from '@/lib/errors'
import { formatDate, safeExternalUrl } from '@/lib/format'
import { ApiError } from '@/lib/http'
import { enqueue, pendingEntries } from '@/lib/outbox'
import { useAuthStore } from '@/stores/auth'

const route = useRoute()
const leagueId = Number(route.params.id)
const tournamentId = Number(route.params.tournamentId)
const auth = useAuthStore()

// The API has no single-league or single-tournament endpoint: both come
// from the saved lists, as on the league's screen.
const leagues = useAccountResource(LEAGUES_KEY, fetchLeagues)
const tournaments = useAccountResource(leagueTournamentsKey(leagueId), (token) =>
  fetchLeagueTournaments(token, leagueId),
)
const teams = useAccountResource(tournamentTeamsKey(tournamentId), (token) =>
  fetchTournamentTeams(token, tournamentId),
)
const fixtures = useAccountResource(fixturesKey(tournamentId), (token) =>
  fetchFixtures(token, tournamentId),
)
// Who is signed in: only the league's responsible user adds and removes teams.
const me = useAccountResource(CURRENT_USER_KEY, fetchCurrentUser)

onMounted(() => {
  void leagues.load()
  void tournaments.load()
  void teams.load()
  void fixtures.load()
  void me.load()
})

const league = computed(() =>
  leaguesWithPendingChanges(leagues.data.value ?? [], pendingEntries.value).find(
    (candidate) => candidate.id === leagueId,
  ),
)
const tournament = computed(() =>
  tournamentsWithPendingChanges(tournaments.data.value ?? [], pendingEntries.value, leagueId).find(
    (candidate) => candidate.id === tournamentId,
  ),
)
/** Known not to exist, or deleted, with its league or on its own. */
const isGone = computed(
  () =>
    (leagues.data.value !== undefined && league.value === undefined) ||
    (tournaments.data.value !== undefined && tournament.value === undefined),
)
const rulesUrl = computed(() => tournament.value && safeExternalUrl(tournament.value.rules_url))
const canManage = computed(
  () =>
    league.value !== undefined &&
    tournament.value !== undefined &&
    league.value.responsible_user_id === me.data.value?.id,
)

// Teams being added or removed show that way right away, signal or not,
// while the change waits in the outbox. Once the API accepts it the saved
// list changes too (see updateSavedTournamentTeams). If it refuses, the team
// goes back to how it was and the app says why.
const listed = computed(() =>
  tournamentTeamsWithPendingChanges(teams.data.value ?? [], pendingEntries.value, tournamentId),
)
const teamCount = computed(() =>
  listed.value.length === 1 ? '1 equipo' : `${listed.value.length} equipos`,
)

// While the tournament has fixtures, or is about to, its teams stay as they
// are: the API refuses to change them, so it isn't offered.
const schedule = computed(() =>
  scheduleWithPendingChanges(fixtures.data.value ?? [], pendingEntries.value, tournamentId),
)
const winner = computed(() => champion(schedule.value.fixtures))
const teamsAreSettled = computed(() => hasSchedule(schedule.value))
const canChangeTeams = computed(() => canManage.value && !teamsAreSettled.value)

function isListed(teamId: number): boolean {
  return listed.value.some((team) => team.id === teamId)
}

/** Whether a team plays the tournament's sport: the API takes no other. */
function playsItsSport(team: Team): boolean {
  return (team.sport ?? SOCCER) === tournament.value?.sport
}

/**
 * Whether a team is of the tournament's branch, as the API asks: one that
 * never said its own fits any tournament, and any team fits a tournament
 * that never said its own.
 */
function isOfItsBranch(team: Team): boolean {
  const branch = tournament.value?.branch ?? null

  return branch === null || (team.branch ?? null) === null || team.branch === branch
}

/** The team whose removal is waiting to be confirmed. */
const confirming = ref<number | null>(null)
const lastChange = shallowRef<{ added: boolean; team: Team } | null>(null)

// Said only while the list shows the change: if the API refuses it, the
// app explains why instead.
function noticeFor(added: boolean): string {
  const change = lastChange.value

  if (!change || change.added !== added || isListed(change.team.id) !== added) {
    return ''
  }

  return added
    ? `Agregaste a ${change.team.team_name} al torneo.`
    : `Quitaste a ${change.team.team_name} del torneo.`
}

const removeNotice = computed(() => noticeFor(false))
// Shown by the search, where the user is looking.
const addNotice = computed(() => noticeFor(true))

async function remove(team: Team): Promise<void> {
  if (!tournament.value) {
    return
  }

  confirming.value = null
  lastChange.value = { added: false, team }
  await enqueue(
    removeTeamFromTournament(
      { id: tournamentId, tournament_name: tournament.value.tournament_name },
      team,
    ),
  )
}

// Adding a team: its captain's email finds the teams they captain. Looking
// them up needs a connection; adding one, once found, goes through the
// outbox like any change.
const email = ref('')
const emailError = ref('')
const searchError = ref('')
const searching = ref(false)
const found = shallowRef<Team[]>([])

/** Clear the last search, and what was said about the last team added. */
function forgetSearch(): void {
  found.value = []
  emailError.value = ''
  searchError.value = ''

  if (lastChange.value?.added) {
    lastChange.value = null
  }
}

async function search(): Promise<void> {
  if (searching.value) {
    return
  }

  email.value = email.value.trim()
  forgetSearch()

  // Catch obvious mistakes before spending a round trip on a slow connection.
  if (!email.value.includes('@')) {
    emailError.value = 'Escribe el correo del capitán.'

    return
  }

  searching.value = true

  try {
    const result = await lookUpTeams(auth.token ?? '', email.value)

    if (!result) {
      searchError.value =
        'No encontramos a nadie con ese correo. Revisa que sea el mismo con el que se registró en Montana.'
    } else if (result.length === 0) {
      searchError.value =
        'Esa persona no es capitán de ningún equipo. Pídele que cree el suyo en Montana.'
    } else {
      found.value = result
    }
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      await auth.expireSession()
    } else if (error instanceof ApiError && error.status === 400) {
      emailError.value = firstFieldErrors(error).email ?? errorMessage(error)
    } else {
      searchError.value = errorMessage(error)
    }
  } finally {
    searching.value = false
  }
}

// The teams found stay on screen: a captain may have several to add.
async function add(team: Team): Promise<void> {
  if (!tournament.value) {
    return
  }

  lastChange.value = { added: true, team }
  await enqueue(
    addTeamToTournament(
      { id: tournamentId, tournament_name: tournament.value.tournament_name },
      team,
    ),
  )
}
</script>

<template>
  <section class="page">
    <RouterLink :to="{ name: 'league', params: { id: leagueId } }" class="back-link">
      ‹ {{ league?.league_name ?? 'Liga' }}
    </RouterLink>

    <p v-if="isGone" class="muted">No encontramos este torneo.</p>
    <ResourceBlock
      v-else
      :resource="tournaments"
      loading-text="Cargando el torneo…"
      empty-text="No encontramos este torneo."
    >
      <header v-if="tournament" class="intro">
        <h1 class="page__title">{{ tournament.tournament_name }}</h1>
        <p v-if="tournament.pending" class="muted">Por enviar</p>
        <p v-if="tournament.description">{{ tournament.description }}</p>
        <TournamentFacts
          :sport="tournament.sport"
          :branch="tournament.branch"
          :start-date="tournament.start_date"
          :format="tournament.format"
          :group-count="tournament.group_count"
        />
        <p v-if="suspensionRule(tournament)" class="muted">{{ suspensionRule(tournament) }}</p>
        <a v-if="rulesUrl" :href="rulesUrl" target="_blank" rel="noopener noreferrer">
          Ver reglamento
        </a>
      </header>
    </ResourceBlock>

    <DataFreshness
      :resources="isGone ? [leagues, tournaments, me] : [leagues, tournaments, teams, fixtures, me]"
    />

    <section v-if="!isGone" class="card" aria-labelledby="fixtures-title">
      <h2 id="fixtures-title" class="card__title">Partidos</h2>
      <!-- Nothing saved yet: still loading, or why it couldn't. -->
      <ResourceBlock
        v-if="fixtures.data.value === undefined"
        :resource="fixtures"
        loading-text="Cargando los partidos…"
        empty-text=""
      />
      <template v-else>
        <p v-if="winner">
          Campeón: <strong>{{ winner.team_name }}</strong>
        </p>
        <p v-if="!teamsAreSettled" class="muted">Este torneo todavía no tiene partidos.</p>
        <AppButton
          v-if="teamsAreSettled || canManage"
          :to="{ name: 'fixtures', params: { id: leagueId, tournamentId } }"
          variant="secondary"
          block
        >
          {{ teamsAreSettled ? 'Ver partidos' : 'Crear partidos' }}
        </AppButton>
        <AppButton
          v-if="teamsAreSettled"
          :to="{ name: 'standings', params: { id: leagueId, tournamentId } }"
          variant="secondary"
          block
        >
          Tabla de posiciones
        </AppButton>
        <AppButton
          v-if="teamsAreSettled"
          :to="{ name: 'tournament-stats', params: { id: leagueId, tournamentId } }"
          variant="secondary"
          block
        >
          {{ sportRules(tournament?.sport).tournamentStatsName }}
        </AppButton>
      </template>
    </section>

    <PublicLinkCard
      v-if="!isGone && tournament && tournament.id !== undefined"
      :tournament="{ ...tournament, id: tournament.id }"
      :league-id="leagueId"
      :can-manage="canManage"
    />

    <section v-if="!isGone" class="card" aria-labelledby="teams-title">
      <h2 id="teams-title" class="card__title">Equipos</h2>
      <AppAlert v-if="removeNotice" tone="success">{{ removeNotice }}</AppAlert>
      <p v-if="canManage && teamsAreSettled" class="muted">
        {{
          hasResults(schedule)
            ? 'Ya hay resultados, así que los equipos no se pueden cambiar.'
            : 'Para agregar o quitar equipos, elimina antes los partidos.'
        }}
      </p>
      <template v-if="listed.length > 0">
        <p class="muted">{{ teamCount }}</p>
        <ul class="list">
          <li v-for="team in listed" :key="team.id" class="list__item">
            <div class="team">
              <span class="team__who">
                <span class="team__name">{{ team.team_name }}</span>
                <span v-if="team.pending" class="muted team__note">Por enviar</span>
              </span>
              <AppButton
                v-if="canChangeTeams && confirming !== team.id"
                variant="secondary"
                :aria-label="`Quitar a ${team.team_name}`"
                @click="confirming = team.id"
              >
                Quitar
              </AppButton>
            </div>
            <div v-if="canChangeTeams && confirming === team.id" class="confirm">
              <p>¿Quitar a {{ team.team_name }} del torneo?</p>
              <div class="confirm__actions">
                <AppButton @click="remove(team)">Sí, quitar</AppButton>
                <AppButton variant="secondary" @click="confirming = null">Cancelar</AppButton>
              </div>
            </div>
          </li>
        </ul>
      </template>
      <p v-else-if="teams.data.value !== undefined" class="muted">
        Este torneo todavía no tiene equipos.
      </p>
      <!-- Nothing saved yet: still loading, or why it couldn't. -->
      <ResourceBlock
        v-else
        :resource="teams"
        loading-text="Cargando los equipos…"
        empty-text="Este torneo todavía no tiene equipos."
      />
    </section>

    <TournamentGroupsCard
      v-if="!isGone && tournament && tournament.id !== undefined && tournament.group_count > 1"
      :tournament="{ ...tournament, id: tournament.id }"
      :teams="listed"
      :can-change="canChangeTeams"
    />

    <section v-if="canChangeTeams && !isGone" class="card" aria-labelledby="add-title">
      <h2 id="add-title" class="card__title">Agregar equipo</h2>
      <AppAlert v-if="addNotice" tone="success">{{ addNotice }}</AppAlert>
      <AppAlert v-if="!isOnline" tone="info">Necesitas conexión para buscar equipos.</AppAlert>
      <form class="stack" novalidate @submit.prevent="search">
        <AppTextField
          v-model="email"
          label="Correo del capitán"
          type="email"
          inputmode="email"
          hint="El mismo con el que se registró en Montana."
          required
          :error="emailError"
          @update:model-value="forgetSearch"
        />
        <AppAlert v-if="searchError" tone="error">{{ searchError }}</AppAlert>
        <AppButton type="submit" block :loading="searching">
          {{ searching ? 'Buscando…' : 'Buscar' }}
        </AppButton>
      </form>
      <ul v-if="found.length > 0" class="list" aria-label="Equipos encontrados">
        <li v-for="team in found" :key="team.id" class="list__item">
          <div class="team">
            <span class="team__who">
              <span class="team__name">{{ team.team_name }}</span>
              <span v-if="sportName(team.sport)" class="muted team__note">
                {{ sportName(team.sport) }}
              </span>
              <span v-if="branchName(team.branch)" class="muted team__note">
                {{ branchName(team.branch) }}
              </span>
              <span v-if="formatDate(team.foundation_date)" class="muted team__note">
                Fundado el {{ formatDate(team.foundation_date) }}
              </span>
            </span>
            <span v-if="isListed(team.id)" class="muted">En el torneo</span>
            <span v-else-if="!playsItsSport(team)" class="muted">Juega otro deporte</span>
            <span v-else-if="!isOfItsBranch(team)" class="muted">Es de otra rama</span>
            <AppButton v-else :aria-label="`Agregar a ${team.team_name}`" @click="add(team)">
              Agregar
            </AppButton>
          </div>
        </li>
      </ul>
    </section>
  </section>
</template>

<style scoped>
.intro {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.team {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
}

.team__who {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
  overflow-wrap: anywhere;
}

.team__note {
  font-size: var(--font-size-sm);
}

.confirm {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.confirm__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
</style>
