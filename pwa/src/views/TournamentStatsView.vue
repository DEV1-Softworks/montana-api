<script setup lang="ts">
import { computed, onMounted, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { fetchLeagueTournaments, leagueTournamentsKey } from '@/api/leagues'
import { fetchTournamentStats, pendingStats, tournamentStatsKey } from '@/api/playerStats'
import { sportRules } from '@/api/sports'
import { playerName } from '@/api/teams'
import { tournamentsWithPendingChanges } from '@/api/tournaments'
import AppAlert from '@/components/AppAlert.vue'
import DataFreshness from '@/components/DataFreshness.vue'
import ResourceBlock from '@/components/ResourceBlock.vue'
import { useAccountResource } from '@/composables/useAccountResource'
import { pendingEntries } from '@/lib/outbox'

/**
 * A tournament's scorers and, in the sports that have them, the players
 * shown a card, over all its matches. Only as far as someone noted them:
 * nobody has to.
 */
const route = useRoute()
const leagueId = Number(route.params.id)
const tournamentId = Number(route.params.tournamentId)

const tournaments = useAccountResource(leagueTournamentsKey(leagueId), (token) =>
  fetchLeagueTournaments(token, leagueId),
)
const stats = useAccountResource(tournamentStatsKey(tournamentId), (token) =>
  fetchTournamentStats(token, tournamentId),
)

onMounted(() => {
  void tournaments.load()
  void stats.load()
})

const tournament = computed(() =>
  tournamentsWithPendingChanges(tournaments.data.value ?? [], pendingEntries.value, leagueId).find(
    (candidate) => candidate.id === tournamentId,
  ),
)
const isGone = computed(
  () => tournaments.data.value !== undefined && tournament.value === undefined,
)
const rules = computed(() => sportRules(tournament.value?.sport))
/** "Goleadores" or "Anotadores". */
const scorersTitle = computed(
  () => rules.value.scorersName.charAt(0).toUpperCase() + rules.value.scorersName.slice(1),
)
/** "Goles" or "Puntos". */
const scoreTitle = computed(
  () => rules.value.scoreName.charAt(0).toUpperCase() + rules.value.scoreName.slice(1),
)

// Only the API works the lists out, so changes waiting to be sent aren't
// in them. Once they are sent, they are asked for again.
const waiting = computed(() => pendingStats(pendingEntries.value, tournamentId))

watch(waiting, (now, before) => {
  if (now < before) {
    void stats.refresh()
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

    <h1 class="page__title">{{ rules.tournamentStatsName }}</h1>

    <DataFreshness :resources="isGone ? [tournaments] : [tournaments, stats]" />

    <p v-if="isGone" class="muted">No encontramos este torneo.</p>
    <template v-else>
      <AppAlert v-if="waiting > 0" tone="info">
        Hay cambios por enviar. Las listas los contarán cuando se envíen.
      </AppAlert>
      <ResourceBlock v-slot="{ data }" :resource="stats" loading-text="Cargando…" empty-text="">
        <p class="muted">
          Solo cuentan los partidos en los que el responsable de la liga registró a los jugadores:
          es opcional.
        </p>

        <section class="card" aria-labelledby="scorers-title">
          <h2 id="scorers-title" class="card__title">{{ scorersTitle }}</h2>
          <p v-if="data.scorers.length === 0" class="muted">
            Todavía no hay {{ rules.scorersName }} registrados.
          </p>
          <table v-else class="stats">
            <thead>
              <tr>
                <th scope="col"><abbr title="Posición">#</abbr></th>
                <th scope="col" class="stats__player">Jugador</th>
                <th scope="col">{{ scoreTitle }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in data.scorers" :key="`${row.team.id}:${row.player.id}`">
                <td>{{ row.position }}</td>
                <th scope="row" class="stats__player">
                  {{ playerName({ user: row.player }) }}
                  <span class="muted stats__team">{{ row.team.team_name }}</span>
                </th>
                <td class="stats__total">{{ row.scores }}</td>
              </tr>
            </tbody>
          </table>
        </section>

        <section v-if="rules.hasCards" class="card" aria-labelledby="cards-title">
          <h2 id="cards-title" class="card__title">Tarjetas</h2>
          <p v-if="data.cards.length === 0" class="muted">Todavía no hay tarjetas registradas.</p>
          <template v-else>
            <table class="stats">
              <thead>
                <tr>
                  <th scope="col" class="stats__player">Jugador</th>
                  <th scope="col"><abbr title="Tarjetas amarillas">TA</abbr></th>
                  <th scope="col"><abbr title="Tarjetas rojas">TR</abbr></th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in data.cards" :key="`${row.team.id}:${row.player.id}`">
                  <th scope="row" class="stats__player">
                    {{ playerName({ user: row.player }) }}
                    <span class="muted stats__team">{{ row.team.team_name }}</span>
                  </th>
                  <td>{{ row.yellow_cards }}</td>
                  <td>{{ row.red_cards }}</td>
                </tr>
              </tbody>
            </table>
            <p class="muted">
              TA: tarjetas amarillas. TR: tarjetas rojas directas. Dos amarillas en un partido
              cuentan como dos amarillas.
            </p>
          </template>
        </section>
      </ResourceBlock>
    </template>
  </section>
</template>

<style scoped>
.stats {
  width: 100%;
  border-collapse: collapse;
  font-variant-numeric: tabular-nums;
}

.stats th,
.stats td {
  padding: var(--space-2) var(--space-1);
  border-bottom: 1px solid var(--color-border);
  text-align: right;
  vertical-align: top;
}

.stats .stats__player {
  width: 100%;
  padding-inline: var(--space-2);
  text-align: left;
  overflow-wrap: anywhere;
}

.stats abbr {
  text-decoration: none;
}

.stats__team {
  display: block;
  font-weight: 400;
}

.stats__total {
  font-weight: 700;
}
</style>
