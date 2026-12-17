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

/** "+3", "0" or "−2", with a real minus sign. */
function signed(difference: number): string {
  return difference > 0 ? `+${difference}` : String(difference).replace('-', '−')
}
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
        <table class="standings">
          <thead>
            <tr>
              <th scope="col"><abbr title="Posición">#</abbr></th>
              <th scope="col" class="standings__team">Equipo</th>
              <th scope="col"><abbr title="Partidos jugados">PJ</abbr></th>
              <th scope="col"><abbr title="Diferencia de goles">DG</abbr></th>
              <th scope="col"><abbr title="Puntos">Pts</abbr></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in data" :key="row.team.id">
              <td>{{ row.position }}</td>
              <th scope="row" class="standings__team">
                {{ row.team.team_name }}
                <span class="muted standings__detail">
                  {{ row.won }} G · {{ row.drawn }} E · {{ row.lost }} P · {{ row.goals_for }}:{{
                    row.goals_against
                  }}
                </span>
              </th>
              <td>{{ row.played }}</td>
              <td>{{ signed(row.goal_difference) }}</td>
              <td class="standings__points">{{ row.points }}</td>
            </tr>
          </tbody>
        </table>
        <div class="standings__legend">
          <p class="muted">
            PJ: partidos jugados. DG: diferencia de goles. Pts: puntos. Bajo cada equipo: ganados
            (G), empatados (E), perdidos (P) y goles a favor y en contra.
          </p>
          <p class="muted">
            Ganar da 3 puntos y empatar, 1. Los empates en la tabla se deciden por diferencia de
            goles, luego por goles a favor y luego por los partidos entre esos equipos.
          </p>
        </div>
      </ResourceBlock>
    </template>
  </section>
</template>

<style scoped>
.standings {
  width: 100%;
  border-collapse: collapse;
  font-variant-numeric: tabular-nums;
}

.standings th,
.standings td {
  padding: var(--space-2) var(--space-1);
  border-bottom: 1px solid var(--color-border);
  text-align: right;
  vertical-align: top;
}

.standings .standings__team {
  width: 100%;
  padding-inline: var(--space-2);
  text-align: left;
  overflow-wrap: anywhere;
}

.standings abbr {
  text-decoration: none;
}

.standings__detail {
  display: block;
  font-weight: 400;
}

.standings__points {
  font-weight: 700;
}

.standings__legend {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
</style>
