<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import {
  aggregateSummary,
  champion,
  deleteFixtures,
  fetchFixtures,
  fixtureName,
  fixturesKey,
  fixtureTitle,
  generateFixtures,
  hasResult,
  hasResults,
  legName,
  missingTeam,
  isPostponed,
  moveNotice,
  resultLock,
  rounds,
  scheduleWithPendingChanges,
  whenAndWhere,
  type ListedFixture,
} from '@/api/fixtures'
import {
  fetchLeagueTournaments,
  fetchLeagues,
  LEAGUES_KEY,
  leaguesWithPendingChanges,
  leagueTournamentsKey,
} from '@/api/leagues'
import { groupCount, groupLabel, groupsProblem } from '@/api/groups'
import { CURRENT_USER_KEY, fetchCurrentUser } from '@/api/profile'
import { sportRules } from '@/api/sports'
import { leagueDay } from '@/api/timezones'
import { tournamentsWithPendingChanges } from '@/api/tournaments'
import {
  fetchTournamentTeams,
  tournamentTeamsKey,
  tournamentTeamsWithPendingChanges,
} from '@/api/tournamentTeams'
import AppAlert from '@/components/AppAlert.vue'
import AppButton from '@/components/AppButton.vue'
import DataFreshness from '@/components/DataFreshness.vue'
import PlayoffsCard from '@/components/PlayoffsCard.vue'
import ResourceBlock from '@/components/ResourceBlock.vue'
import { useAccountResource } from '@/composables/useAccountResource'
import { isOnline } from '@/lib/connectivity'
import { formatDate } from '@/lib/format'
import { enqueue, pendingEntries } from '@/lib/outbox'

const route = useRoute()
const leagueId = Number(route.params.id)
const tournamentId = Number(route.params.tournamentId)
const tournamentRoute = { name: 'tournament', params: { id: leagueId, tournamentId } }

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
// Who is signed in: only the league's responsible user changes the schedule.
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
const canManage = computed(
  () =>
    league.value !== undefined &&
    tournament.value !== undefined &&
    league.value.responsible_user_id === me.data.value?.id,
)

const schedule = computed(() =>
  scheduleWithPendingChanges(fixtures.data.value ?? [], pendingEntries.value, tournamentId),
)
const listedRounds = computed(() => rounds(schedule.value.fixtures))
/** The day it is at the league's fields: a match that moved is told of until its day passes there. */
const today = computed(() => leagueDay(league.value?.timezone))
const winner = computed(() => champion(schedule.value.fixtures))

/** The day the first round is played, when the tournament has all a schedule takes. */
const firstDay = computed(() => {
  const current = tournament.value

  return current?.start_date && current.format !== null ? formatDate(current.start_date) : null
})
/**
 * Why the matches can't be made from the tournament's teams yet, or null:
 * too few of them, or of them in one of its groups. Unknown, and so no
 * reason, until the teams load: the API still refuses, and the app says why.
 */
const teamsProblem = computed(() =>
  teams.data.value === undefined
    ? null
    : groupsProblem(
        tournamentTeamsWithPendingChanges(teams.data.value, pendingEntries.value, tournamentId),
        groupCount(tournament.value),
      ),
)
const hasGroups = computed(() => groupCount(tournament.value) > 1)

const rules = computed(() => sportRules(tournament.value?.sport))

/** Where a match's scorers and cards are noted and shown. */
function statsRoute(fixture: ListedFixture) {
  return { name: 'fixture-stats', params: { id: leagueId, tournamentId, fixtureId: fixture.id } }
}

/** Whether there can be anything to tell of a match's players: it was played. */
function wasPlayed(fixture: ListedFixture): boolean {
  return hasResult(fixture) && !missingTeam(fixture)
}

const confirmingDelete = ref(false)

/** The tournament, as changes are named after it. */
function named() {
  return {
    id: tournamentId,
    tournament_name: tournament.value?.tournament_name ?? '',
    sport: tournament.value?.sport,
  }
}

async function generate(): Promise<void> {
  // A second tap before the first one shows.
  if (!schedule.value.generating) {
    await enqueue(generateFixtures(named()))
  }
}

async function remove(): Promise<void> {
  confirmingDelete.value = false
  await enqueue(deleteFixtures(named()))
}
</script>

<template>
  <section class="page">
    <RouterLink :to="tournamentRoute" class="back-link">
      ‹ {{ tournament?.tournament_name ?? 'Torneo' }}
    </RouterLink>

    <h1 class="page__title">Partidos</h1>

    <DataFreshness
      :resources="isGone ? [leagues, tournaments, me] : [leagues, tournaments, teams, fixtures, me]"
    />

    <p v-if="isGone" class="muted">No encontramos este torneo.</p>
    <AppAlert v-else-if="schedule.generating" tone="info">
      {{
        isOnline
          ? 'Creando los partidos…'
          : 'Sin señal: los partidos se crearán en cuanto vuelva la conexión.'
      }}
    </AppAlert>
    <template v-else-if="listedRounds.length > 0">
      <AppAlert v-if="winner" tone="success">Campeón: {{ winner.team_name }}</AppAlert>
      <AppButton
        :to="{ name: 'standings', params: { id: leagueId, tournamentId } }"
        variant="secondary"
        block
      >
        Tabla de posiciones
      </AppButton>
      <AppButton
        :to="{ name: 'tournament-stats', params: { id: leagueId, tournamentId } }"
        variant="secondary"
        block
      >
        {{ rules.tournamentStatsName }}
      </AppButton>
      <PlayoffsCard :tournament="named()" :schedule="schedule" :can-manage="canManage" />
      <p class="muted">En cada partido, el primer equipo es el local.</p>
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
            <p v-if="aggregateSummary(fixture, schedule.fixtures)">
              {{ aggregateSummary(fixture, schedule.fixtures) }}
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
            <p v-if="fixture.pending" class="muted">Por enviar</p>
            <RouterLink
              v-if="!canManage && fixture.has_stats && wasPlayed(fixture)"
              :to="statsRoute(fixture)"
              :aria-label="`${rules.matchStatsName} de ${fixtureName(fixture)}`"
            >
              {{ rules.matchStatsName }}
            </RouterLink>
            <div v-if="canManage" class="fixture__actions">
              <AppButton
                v-if="!resultLock(fixture, schedule, tournament?.sport)"
                :to="{
                  name: 'fixture-result',
                  params: { id: leagueId, tournamentId, fixtureId: fixture.id },
                }"
                variant="secondary"
                :aria-label="`Resultado de ${fixtureName(fixture)}`"
              >
                Resultado
              </AppButton>
              <AppButton
                :to="{
                  name: 'fixture-edit',
                  params: { id: leagueId, tournamentId, fixtureId: fixture.id },
                }"
                variant="secondary"
                :aria-label="`${isPostponed(fixture) ? 'Reprogramar' : 'Editar'} ${fixtureName(fixture)}`"
              >
                {{ isPostponed(fixture) ? 'Reprogramar' : 'Editar' }}
              </AppButton>
              <AppButton
                v-if="wasPlayed(fixture)"
                :to="statsRoute(fixture)"
                variant="secondary"
                :aria-label="`${rules.matchStatsName} de ${fixtureName(fixture)}`"
              >
                {{ rules.matchStatsName }}
              </AppButton>
            </div>
          </li>
        </ul>
        <p v-for="team in round.resting" :key="team.id" class="muted">
          Descansa: {{ team.team_name }}
        </p>
      </section>

      <section v-if="canManage" class="card" aria-labelledby="delete-title">
        <h2 id="delete-title" class="card__title">Eliminar partidos</h2>
        <p class="muted">
          {{
            hasResults(schedule)
              ? 'Ya hay resultados, así que los partidos no se pueden eliminar.'
              : 'Elimínalos para cambiar los equipos, la fecha de inicio, el formato o los grupos, y créalos de nuevo.'
          }}
        </p>
        <AppButton
          v-if="!hasResults(schedule) && !confirmingDelete"
          variant="secondary"
          block
          @click="confirmingDelete = true"
        >
          Eliminar partidos
        </AppButton>
        <div v-else-if="!hasResults(schedule)" class="confirm">
          <p>
            ¿Eliminar todos los partidos? Se perderán los días, horas y canchas que hayas elegido.
          </p>
          <div class="confirm__actions">
            <AppButton @click="remove">Sí, eliminar</AppButton>
            <AppButton variant="secondary" @click="confirmingDelete = false">Cancelar</AppButton>
          </div>
        </div>
      </section>
    </template>
    <!-- Nothing saved yet: still loading, or why it couldn't. -->
    <ResourceBlock
      v-else-if="fixtures.data.value === undefined"
      :resource="fixtures"
      loading-text="Cargando los partidos…"
      empty-text=""
    />
    <p v-else-if="!canManage" class="muted">Este torneo todavía no tiene partidos.</p>
    <section v-else class="card" aria-labelledby="generate-title">
      <h2 id="generate-title" class="card__title">Crear partidos</h2>
      <template v-if="!firstDay">
        <p>Antes elige la fecha de inicio y el formato del torneo.</p>
        <AppButton
          :to="{ name: 'tournament-edit', params: { id: leagueId, tournamentId } }"
          variant="secondary"
          block
        >
          Editar torneo
        </AppButton>
      </template>
      <template v-else-if="teamsProblem">
        <p>{{ teamsProblem }}</p>
        <AppButton :to="tournamentRoute" variant="secondary" block>
          {{ hasGroups ? 'Ver equipos y grupos' : 'Agregar equipos' }}
        </AppButton>
      </template>
      <template v-else>
        <p>
          Montana sortea los partidos y pone una jornada por semana, desde el {{ firstDay }}.
          Después podrás cambiar el día, la hora y la cancha de cada uno.
        </p>
        <p v-if="hasGroups">
          Cada equipo juega contra los de su grupo. Los equipos que no tengan grupo se sortean entre
          los grupos con menos equipos.
        </p>
        <p class="muted">
          Mientras haya partidos no podrás cambiar los equipos, la fecha de inicio, el formato ni
          los grupos.
        </p>
        <AppButton block @click="generate">Crear partidos</AppButton>
      </template>
    </section>
  </section>
</template>

<style scoped>
.fixture__teams {
  font-size: var(--font-size-md);
  overflow-wrap: anywhere;
}

.fixture__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  margin-top: var(--space-1);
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
