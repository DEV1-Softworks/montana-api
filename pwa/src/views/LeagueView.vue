<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { fetchLeagueTournaments, fetchLeagues, type Tournament } from '@/api/leagues'
import DataFreshness from '@/components/DataFreshness.vue'
import ResourceBlock from '@/components/ResourceBlock.vue'
import { useAccountResource } from '@/composables/useAccountResource'
import { mapUrl, safeExternalUrl } from '@/lib/format'

const leagueId = Number(useRoute().params.id)

// The API has no single-league endpoint: the league comes from the saved
// list of leagues, which the home screen also uses.
const leagues = useAccountResource('leagues', fetchLeagues)
const tournaments = useAccountResource(`league-tournaments:${leagueId}`, (token) =>
  fetchLeagueTournaments(token, leagueId),
)

onMounted(() => {
  void leagues.load()
  void tournaments.load()
})

const league = computed(() => leagues.data.value?.find((candidate) => candidate.id === leagueId))
const map = computed(() =>
  league.value ? mapUrl(league.value.latitude, league.value.longitude) : null,
)

function rulesUrl(tournament: Tournament): string | undefined {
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
        <p v-if="league.address">{{ league.address }}</p>
        <a v-if="map" :href="map" target="_blank" rel="noopener noreferrer">Ver en el mapa</a>
      </header>
      <p v-else class="muted">No encontramos esta liga.</p>
    </ResourceBlock>

    <DataFreshness :resources="[leagues, tournaments]" />

    <section class="card" aria-labelledby="tournaments-title">
      <h2 id="tournaments-title" class="card__title">Torneos</h2>
      <ResourceBlock
        :resource="tournaments"
        loading-text="Cargando los torneos…"
        empty-text="Esta liga todavía no tiene torneos."
      >
        <template #default="{ data }">
          <ul class="list">
            <li v-for="tournament in data" :key="tournament.id" class="list__item">
              <h3 class="tournament__name">{{ tournament.tournament_name }}</h3>
              <p v-if="tournament.description">{{ tournament.description }}</p>
              <a
                v-if="rulesUrl(tournament)"
                :href="rulesUrl(tournament)"
                target="_blank"
                rel="noopener noreferrer"
              >
                Ver reglamento
              </a>
            </li>
          </ul>
        </template>
      </ResourceBlock>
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
</style>
