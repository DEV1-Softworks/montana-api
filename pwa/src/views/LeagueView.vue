<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import {
  fetchLeagueTournaments,
  fetchLeagues,
  LEAGUES_KEY,
  leaguesWithPendingChanges,
  leagueTournamentsKey,
} from '@/api/leagues'
import { timezoneName } from '@/api/timezones'
import { CURRENT_USER_KEY, fetchCurrentUser } from '@/api/profile'
import { tournamentsWithPendingChanges, type ListedTournament } from '@/api/tournaments'
import AppButton from '@/components/AppButton.vue'
import DataFreshness from '@/components/DataFreshness.vue'
import ResourceBlock from '@/components/ResourceBlock.vue'
import TournamentFacts from '@/components/TournamentFacts.vue'
import { useAccountResource } from '@/composables/useAccountResource'
import { mapUrl, safeExternalUrl } from '@/lib/format'
import { pendingEntries } from '@/lib/outbox'

const leagueId = Number(useRoute().params.id)

// The API has no single-league endpoint: the league comes from the saved
// list of leagues, which the home screen also uses.
const leagues = useAccountResource(LEAGUES_KEY, fetchLeagues)
const tournaments = useAccountResource(leagueTournamentsKey(leagueId), (token) =>
  fetchLeagueTournaments(token, leagueId),
)
// Who is signed in: the league's responsible user may change it and its tournaments.
const me = useAccountResource(CURRENT_USER_KEY, fetchCurrentUser)

onMounted(() => {
  void leagues.load()
  void tournaments.load()
  void me.load()
})

// With a change to the league still waiting to be sent, and gone once deleted.
const league = computed(() =>
  leaguesWithPendingChanges(leagues.data.value ?? [], pendingEntries.value).find(
    (candidate) => candidate.id === leagueId,
  ),
)
// Known not to exist, or deleted. The API has no tournaments for it either,
// and any still saved on the device went with it.
const isGone = computed(() => leagues.data.value !== undefined && league.value === undefined)
const map = computed(() =>
  league.value ? mapUrl(league.value.latitude, league.value.longitude) : null,
)

const canManage = computed(
  () => league.value !== undefined && league.value.responsible_user_id === me.data.value?.id,
)

const savedTournaments = tournaments.data
// Tournaments being created, changed or deleted show that way right away,
// signal or not, while the change waits in the outbox. Once the API accepts
// it the saved list changes too (see updateSavedTournaments). If it refuses,
// the tournament goes back to how it was and the app says why.
const listed = computed(() =>
  tournamentsWithPendingChanges(savedTournaments.value ?? [], pendingEntries.value, leagueId),
)

function rulesUrl(tournament: ListedTournament): string | undefined {
  return safeExternalUrl(tournament.rules_url) ?? undefined
}
</script>

<template>
  <section class="page">
    <RouterLink :to="{ name: 'home' }" class="back-link">‹ Inicio</RouterLink>

    <ResourceBlock
      :resource="leagues"
      loading-text="Cargando la liga…"
      empty-text="No encontramos esta liga."
    >
      <header v-if="league" class="intro">
        <h1 class="page__title">{{ league.league_name }}</h1>
        <p v-if="league.pending" class="muted">Por enviar</p>
        <p v-if="league.address">{{ league.address }}</p>
        <a v-if="map" :href="map" target="_blank" rel="noopener noreferrer">Ver en el mapa</a>
        <p v-if="timezoneName(league.timezone)" class="muted">
          Zona horaria: {{ timezoneName(league.timezone) }}
        </p>
        <div v-if="canManage">
          <AppButton :to="{ name: 'league-edit', params: { id: leagueId } }" variant="secondary">
            Editar liga
          </AppButton>
        </div>
      </header>
      <p v-else class="muted">No encontramos esta liga.</p>
    </ResourceBlock>

    <DataFreshness :resources="isGone ? [leagues, me] : [leagues, tournaments, me]" />

    <section v-if="!isGone" class="card" aria-labelledby="tournaments-title">
      <h2 id="tournaments-title" class="card__title">Torneos</h2>
      <ul v-if="listed.length > 0" class="list">
        <li v-for="tournament in listed" :key="tournament.key" class="list__item">
          <h3 class="tournament__name">{{ tournament.tournament_name }}</h3>
          <p v-if="tournament.pending" class="muted">Por enviar</p>
          <p v-if="tournament.description">{{ tournament.description }}</p>
          <TournamentFacts
            :sport="tournament.sport"
            :branch="tournament.branch"
            :start-date="tournament.start_date"
            :format="tournament.format"
            :group-count="tournament.group_count"
          />
          <a
            v-if="rulesUrl(tournament)"
            :href="rulesUrl(tournament)"
            target="_blank"
            rel="noopener noreferrer"
          >
            Ver reglamento
          </a>
          <!-- A tournament still waiting to be created has no id to open it by. -->
          <div v-if="tournament.id !== undefined" class="tournament__actions">
            <AppButton
              :to="{
                name: 'tournament',
                params: { id: leagueId, tournamentId: tournament.id },
              }"
              variant="secondary"
              :aria-label="`Ver equipos y partidos de ${tournament.tournament_name}`"
            >
              Ver equipos y partidos
            </AppButton>
            <AppButton
              v-if="canManage"
              :to="{
                name: 'tournament-edit',
                params: { id: leagueId, tournamentId: tournament.id },
              }"
              variant="secondary"
              :aria-label="`Editar ${tournament.tournament_name}`"
            >
              Editar
            </AppButton>
          </div>
        </li>
      </ul>
      <p v-else-if="savedTournaments !== undefined" class="muted">
        Esta liga todavía no tiene torneos.
      </p>
      <!-- Nothing saved yet: still loading, or why it couldn't. -->
      <ResourceBlock
        v-else
        :resource="tournaments"
        loading-text="Cargando los torneos…"
        empty-text="Esta liga todavía no tiene torneos."
      />
      <AppButton
        v-if="canManage"
        :to="{ name: 'tournament-new', params: { id: leagueId } }"
        variant="secondary"
        block
      >
        Crear torneo
      </AppButton>
    </section>
  </section>
</template>

<style scoped>
.intro {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.tournament__name {
  font-size: var(--font-size-md);
}

.tournament__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
</style>
