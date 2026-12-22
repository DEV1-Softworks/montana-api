<script setup lang="ts">
import { computed, onMounted, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { fetchLeagueTournaments, leagueTournamentsKey } from '@/api/leagues'
import { fetchTournamentStats, pendingStats, tournamentStatsKey } from '@/api/playerStats'
import { sportRules } from '@/api/sports'
import { pendingSuspensionChanges, suspensionInWords, suspensionRule } from '@/api/suspensions'
import { playerName } from '@/api/teams'
import { tournamentsWithPendingChanges } from '@/api/tournaments'
import AppAlert from '@/components/AppAlert.vue'
import DataFreshness from '@/components/DataFreshness.vue'
import ResourceBlock from '@/components/ResourceBlock.vue'
import { useAccountResource } from '@/composables/useAccountResource'
import { pendingEntries } from '@/lib/outbox'

/**
 * A tournament's scorers and, in the sports that have them, the players
 * shown a card, over all its matches, and the ones who miss their team's
 * next match for it. Only as far as someone noted them: nobody has to.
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
// in them. Once they are sent, they are asked for again. Where cards
// suspend players, results count too: they say which matches were missed.
const waiting = computed(() =>
  rules.value.hasCards
    ? pendingSuspensionChanges(pendingEntries.value, tournamentId)
    : pendingStats(pendingEntries.value, tournamentId),
)
/** What suspends a player in this tournament; null in a sport without cards. */
const rule = computed(() => (tournament.value ? suspensionRule(tournament.value) : null))
/** Yellow cards add up to a suspension here, so how they are counted matters. */
const countsYellowCards = computed(() => typeof tournament.value?.yellow_card_limit === 'number')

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

        <section v-if="rules.hasCards" class="card" aria-labelledby="suspended-title">
          <h2 id="suspended-title" class="card__title">Suspendidos</h2>
          <p v-if="(data.suspended ?? []).length === 0" class="muted">
            Nadie está suspendido para el próximo partido de su equipo.
          </p>
          <template v-else>
            <p class="muted">Se pierden el próximo partido de su equipo.</p>
            <ul class="list">
              <li
                v-for="row in data.suspended"
                :key="`${row.team.id}:${row.player.id}`"
                class="list__item suspended"
              >
                <strong class="suspended__name">{{ playerName({ user: row.player }) }}</strong>
                <span class="muted">{{ row.team.team_name }}</span>
                <span class="suspended-note">{{ suspensionInWords(row) }}</span>
              </li>
            </ul>
          </template>
          <p v-if="rule" class="muted">
            {{ rule }}
            <template v-if="countsYellowCards">
              Las dos amarillas de una expulsión no cuentan, y la cuenta empieza de nuevo en la
              {{ rules.playoffsName }}.
            </template>
          </p>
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

.suspended {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-1);
}

.suspended__name {
  overflow-wrap: anywhere;
}
</style>
