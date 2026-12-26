<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import {
  aggregateSummary,
  champion,
  fixtureTitle,
  legName,
  missingTeam,
  moveNotice,
  rounds,
  whenAndWhere,
} from '@/api/fixtures'
import { groupLabel } from '@/api/groups'
import { fetchPublicTournament, publicTournamentKey } from '@/api/publicTournament'
import { sportRules } from '@/api/sports'
import { suspensionRule } from '@/api/suspensions'
import { leagueDay } from '@/api/timezones'
import AppAlert from '@/components/AppAlert.vue'
import AppButton from '@/components/AppButton.vue'
import DataFreshness from '@/components/DataFreshness.vue'
import ResourceBlock from '@/components/ResourceBlock.vue'
import StandingsTable from '@/components/StandingsTable.vue'
import SuspendedPlayersList from '@/components/SuspendedPlayersList.vue'
import TournamentFacts from '@/components/TournamentFacts.vue'
import { removeCache, useCachedResource } from '@/lib/cache'
import { safeExternalUrl } from '@/lib/format'
import { ApiError } from '@/lib/http'
import { useAuthStore } from '@/stores/auth'

// A tournament its league shared, for whoever has the link: no account is
// needed, so nothing here asks who is looking. It is saved on the device
// like any screen, to open at the field without signal.
const route = useRoute()
// Tokens are lower case. An app that capitalised the link still opens it.
const token = String(route.params.token).toLowerCase()
const auth = useAuthStore()
const key = publicTournamentKey(token)

const shared = useCachedResource(key, async () => {
  try {
    return await fetchPublicTournament(token)
  } catch (error) {
    // The link was turned off, or never was one: its saved copy goes too,
    // so it doesn't come back the next time there is no signal.
    if (error instanceof ApiError && error.status === 404) {
      await removeCache(key)
    }

    throw error
  }
})

onMounted(() => void shared.load())

const isGone = computed(
  () => shared.error.value instanceof ApiError && shared.error.value.status === 404,
)
const tournament = computed(() => shared.data.value?.tournament)
const rulesUrl = computed(() => tournament.value && safeExternalUrl(tournament.value.rules_url))
/** The day it is at the league's fields: a match that moved is told of until its day passes there. */
const today = computed(() => leagueDay(tournament.value?.timezone))
// Nobody changes anything from here, so none waits to be sent.
const fixtures = computed(() =>
  (shared.data.value?.fixtures ?? []).map((fixture) => ({ ...fixture, pending: false })),
)
const listedRounds = computed(() => rounds(fixtures.value))
const winner = computed(() => champion(fixtures.value))
// Who misses their team's next match, by name alone: all the page shows of
// the players, and only in a sport with cards. Not even that when the
// tournament keeps it to itself: then the page says so, since a list that
// isn't there would otherwise read as nobody being suspended.
const keepsSuspended = computed(
  () =>
    sportRules(tournament.value?.sport).hasCards && tournament.value?.public_suspensions === false,
)
const suspended = computed(() =>
  sportRules(tournament.value?.sport).hasCards && !keepsSuspended.value
    ? (shared.data.value?.suspended ?? [])
    : [],
)
const rule = computed(() => (tournament.value ? suspensionRule(tournament.value) : null))
</script>

<template>
  <section class="page">
    <RouterLink v-if="auth.isAuthenticated" :to="{ name: 'home' }" class="back-link">
      ‹ Inicio
    </RouterLink>
    <p v-else class="brand">Montana</p>

    <template v-if="isGone">
      <h1 class="page__title">Este enlace ya no está disponible</h1>
      <p>Quien organiza el torneo lo desactivó, o el torneo ya no existe. Pídele uno nuevo.</p>
    </template>
    <template v-else>
      <ResourceBlock :resource="shared" loading-text="Cargando el torneo…" empty-text="">
        <header v-if="tournament" class="intro">
          <h1 class="page__title">{{ tournament.tournament_name }}</h1>
          <p class="muted">{{ tournament.league_name }}</p>
          <p v-if="tournament.description">{{ tournament.description }}</p>
          <TournamentFacts
            :sport="tournament.sport"
            :branch="tournament.branch"
            :start-date="tournament.start_date"
            :format="tournament.format"
            :group-count="tournament.group_count"
          />
          <p v-if="rule" class="muted">{{ rule }}</p>
          <p v-if="keepsSuspended" class="muted">
            Esta página no muestra quiénes están suspendidos.
          </p>
          <a v-if="rulesUrl" :href="rulesUrl" target="_blank" rel="noopener noreferrer">
            Ver reglamento
          </a>
        </header>
      </ResourceBlock>

      <DataFreshness :resources="[shared]" />

      <template v-if="shared.data.value">
        <AppAlert v-if="winner" tone="success">Campeón: {{ winner.team_name }}</AppAlert>

        <section class="card" aria-labelledby="standings-title">
          <h2 id="standings-title" class="card__title">Tabla de posiciones</h2>
          <StandingsTable
            v-if="shared.data.value.standings.length > 0"
            :rows="shared.data.value.standings"
            :sport="tournament?.sport"
          />
          <p v-else class="muted">La tabla aparecerá cuando el torneo tenga partidos.</p>
        </section>

        <section v-if="suspended.length > 0" class="card" aria-labelledby="suspended-title">
          <h2 id="suspended-title" class="card__title">Suspendidos</h2>
          <p class="muted">Se pierden el próximo partido de su equipo, por sus tarjetas.</p>
          <SuspendedPlayersList :suspended="suspended" />
        </section>

        <p v-if="listedRounds.length === 0" class="muted">Este torneo todavía no tiene partidos.</p>
        <p v-else class="muted">En cada partido, el primer equipo es el local.</p>
        <section
          v-for="round in listedRounds"
          :key="round.number"
          class="card"
          :aria-labelledby="`round-${round.number}`"
        >
          <h2 :id="`round-${round.number}`" class="card__title">{{ round.name }}</h2>
          <ul class="list">
            <li v-for="fixture in round.fixtures" :key="fixture.id" class="list__item">
              <h3 class="fixture__teams">{{ fixtureTitle(fixture) }}</h3>
              <p v-if="missingTeam(fixture)" class="muted">
                {{ missingTeam(fixture)?.team_name }} no se presentó.
              </p>
              <p v-if="aggregateSummary(fixture, fixtures)">
                {{ aggregateSummary(fixture, fixtures) }}
              </p>
              <p class="muted">
                {{
                  [groupLabel(fixture), legName(fixture), whenAndWhere(fixture)]
                    .filter(Boolean)
                    .join(' · ')
                }}
              </p>
              <p v-if="moveNotice(fixture, today)" class="moved-note">
                {{ moveNotice(fixture, today) }}
              </p>
            </li>
          </ul>
          <p v-for="team in round.resting" :key="team.id" class="muted">
            Descansa: {{ team.team_name }}
          </p>
        </section>
      </template>
    </template>

    <section v-if="!auth.isAuthenticated" class="card" aria-labelledby="about-title">
      <h2 id="about-title" class="card__title">¿Organizas una liga o tienes un equipo?</h2>
      <p>Con Montana llevas tus torneos, partidos y resultados desde el teléfono.</p>
      <AppButton :to="{ name: 'welcome' }" variant="secondary" block>Conocer Montana</AppButton>
    </section>
  </section>
</template>

<style scoped>
.brand {
  color: var(--color-primary);
  font-size: var(--font-size-sm);
  font-weight: 800;
  letter-spacing: 0.12em;
  text-transform: uppercase;
}

.intro {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.fixture__teams {
  font-size: var(--font-size-md);
  overflow-wrap: anywhere;
}
</style>
