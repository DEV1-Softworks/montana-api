<script setup lang="ts">
import { computed, onMounted, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { pendingResults } from '@/api/fixtures'
import { fetchLeagueTournaments, leagueTournamentsKey } from '@/api/leagues'
import { fetchStandings, standingsKey } from '@/api/standings'
import { tournamentsWithPendingChanges } from '@/api/tournaments'
import AppAlert from '@/components/AppAlert.vue'
import DataFreshness from '@/components/DataFreshness.vue'
import ResourceBlock from '@/components/ResourceBlock.vue'
import StandingsTable from '@/components/StandingsTable.vue'
import { useAccountResource } from '@/composables/useAccountResource'
import { pendingEntries } from '@/lib/outbox'

const route = useRoute()
const leagueId = Number(route.params.id)
const tournamentId = Number(route.params.tournamentId)

const tournaments = useAccountResource(leagueTournamentsKey(leagueId), (token) =>
  fetchLeagueTournaments(token, leagueId),
)
const standings = useAccountResource(standingsKey(tournamentId), (token) =>
  fetchStandings(token, tournamentId),
)

onMounted(() => {
  void tournaments.load()
  void standings.load()
})

const tournament = computed(() =>
  tournamentsWithPendingChanges(tournaments.data.value ?? [], pendingEntries.value, leagueId).find(
    (candidate) => candidate.id === tournamentId,
  ),
)
const isGone = computed(
  () => tournaments.data.value !== undefined && tournament.value === undefined,
)

// Only the API works the table out, so results waiting to be sent aren't in
// it. Once they are sent, it is asked for again.
const waiting = computed(() => pendingResults(pendingEntries.value, tournamentId))

watch(waiting, (now, before) => {
  if (now < before) {
    void standings.refresh()
  }
})
</script>

<template>
  <section class="page">
    <RouterLink
      :to="{ name: 'tournament', params: { id: leagueId, tournamentId } }"
      class="back-link"
    >
      ‹ {{ tournament?.tournament_name ?? 'Torneo' }}
    </RouterLink>

    <h1 class="page__title">Tabla de posiciones</h1>

    <DataFreshness :resources="isGone ? [tournaments] : [tournaments, standings]" />

    <p v-if="isGone" class="muted">No encontramos este torneo.</p>
    <template v-else>
      <AppAlert v-if="waiting > 0" tone="info">
        Hay resultados por enviar. La tabla los contará cuando se envíen.
      </AppAlert>
      <ResourceBlock
        v-slot="{ data }"
        :resource="standings"
        loading-text="Cargando la tabla…"
        empty-text="La tabla aparecerá cuando el torneo tenga partidos."
      >
        <StandingsTable :rows="data" :sport="tournament?.sport" />
      </ResourceBlock>
    </template>
  </section>
</template>
