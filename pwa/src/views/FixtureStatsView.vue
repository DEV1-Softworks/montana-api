<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import {
  fetchFixtures,
  fixturesKey,
  fixtureTitle,
  hasResult,
  matchName,
  missingTeam,
  scheduleWithPendingChanges,
} from '@/api/fixtures'
import {
  fetchLeagueTournaments,
  fetchLeagues,
  LEAGUES_KEY,
  leaguesWithPendingChanges,
  leagueTournamentsKey,
} from '@/api/leagues'
import {
  fetchMatchStats,
  hasNotes,
  matchStatsKey,
  matchStatsWithPendingChanges,
  notesInWords,
  saveMatchStats,
  type PlayerLine,
  type StatsPlayer,
  type StatsTeam,
} from '@/api/playerStats'
import { CURRENT_USER_KEY, fetchCurrentUser } from '@/api/profile'
import { sportRules } from '@/api/sports'
import { playerName } from '@/api/teams'
import { tournamentsWithPendingChanges } from '@/api/tournaments'
import AppAlert from '@/components/AppAlert.vue'
import AppButton from '@/components/AppButton.vue'
import ResourceBlock from '@/components/ResourceBlock.vue'
import { useAccountResource } from '@/composables/useAccountResource'
import { isOnline } from '@/lib/connectivity'
import { errorMessage } from '@/lib/errors'
import { enqueue, pendingEntries } from '@/lib/outbox'

/**
 * Who scored in a match and who was shown a card. The league's responsible
 * user notes it, of the players each team has, whenever they want to: the
 * match has its result without it. Anyone else reads what was noted.
 */

/** The cards a player was shown, as the form lists them: the yellow ones, plus ten for a red one. */
const RED = 10
const CARDS = [
  { value: 0, label: 'Sin tarjeta' },
  { value: 1, label: 'Amarilla' },
  { value: 2, label: 'Dos amarillas' },
  { value: RED, label: 'Roja' },
  { value: RED + 1, label: 'Amarilla y roja' },
]

const route = useRoute()
const router = useRouter()

const leagueId = Number(route.params.id)
const tournamentId = Number(route.params.tournamentId)
const fixtureId = Number(route.params.fixtureId)
const fixturesRoute = { name: 'fixtures', params: { id: leagueId, tournamentId } }

const leagues = useAccountResource(LEAGUES_KEY, fetchLeagues)
// Who is signed in: only the league's responsible user notes anything.
const me = useAccountResource(CURRENT_USER_KEY, fetchCurrentUser)
const fixtures = useAccountResource(fixturesKey(tournamentId), (token) =>
  fetchFixtures(token, tournamentId),
)
// The tournament's sport says what its players score, and whether they get cards.
const tournaments = useAccountResource(leagueTournamentsKey(leagueId), (token) =>
  fetchLeagueTournaments(token, leagueId),
)
const stats = useAccountResource(matchStatsKey(fixtureId), (token) =>
  fetchMatchStats(token, tournamentId, fixtureId),
)
const needed = [leagues, me, fixtures, tournaments]

onMounted(() => {
  needed.forEach((resource) => void resource.load())
  void stats.load()
})

/** Nothing is known yet about something the screen needs. */
const loading = computed(() => needed.some((resource) => resource.data.value === undefined))
/** Why it couldn't be loaded, when there is no saved copy to fall back on. */
const loadError = computed(
  () =>
    needed.find(
      (resource) =>
        resource.data.value === undefined && resource.error.value && !resource.refreshing.value,
    )?.error.value,
)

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
// The match as it stands on this device, with a result still waiting to be sent.
const fixture = computed(() =>
  scheduleWithPendingChanges(
    fixtures.data.value ?? [],
    pendingEntries.value,
    tournamentId,
  ).fixtures.find(({ id }) => id === fixtureId),
)
const rules = computed(() => sportRules(tournament.value?.sport))
const canManage = computed(
  () => league.value !== undefined && league.value.responsible_user_id === me.data.value?.id,
)

/** Why there is nothing to note or show, once everything the screen needs is known. */
const problem = computed(() => {
  const current = fixture.value

  if (!league.value || !current || !tournament.value) {
    return 'No encontramos este partido.'
  }

  if (!hasResult(current)) {
    return canManage.value
      ? 'Registra primero el resultado del partido.'
      : 'Este partido todavía no tiene resultado.'
  }

  const missing = missingTeam(current)

  return missing
    ? `${missing.team_name} no se presentó: no hay nada que registrar de los jugadores.`
    : null
})

// What was noted as it stands on this device, with a change still waiting to be sent.
const listed = computed(() =>
  stats.data.value === undefined
    ? undefined
    : matchStatsWithPendingChanges(stats.data.value, pendingEntries.value, fixtureId),
)
const teams = computed(() => listed.value?.stats.teams ?? [])
/** For anyone who only reads: the players with something to their name, by team. */
const noted = computed(() =>
  teams.value
    .map((team) => ({ ...team, players: team.players.filter(hasNotes) }))
    .filter((team) => team.players.length > 0),
)

/** "Goles" or "Puntos". */
const scoreLabel = computed(
  () => rules.value.scoreName.charAt(0).toUpperCase() + rules.value.scoreName.slice(1),
)

const name = (player: StatsPlayer) => playerName({ user: player })
const keyOf = (team: StatsTeam, player: StatsPlayer) => `${team.id}:${player.id}`

/** What the form holds for each player, by team and player. */
const form = reactive<Record<string, { scores: string; cards: number }>>({})
/** A save was refused: from then on the errors follow what is typed, and go as it is fixed. */
const attempted = ref(false)
const submitting = ref(false)
/** The user changed a field: what they typed is never replaced. */
const edited = ref(false)

watch(
  teams,
  (current) => {
    for (const team of current) {
      for (const player of team.players) {
        const key = keyOf(team, player)

        // A player who joined since still gets their fields.
        if (!edited.value || form[key] === undefined) {
          form[key] = {
            scores: player.scores > 0 ? String(player.scores) : '',
            cards: player.yellow_cards + (player.red_card ? RED : 0),
          }
        }
      }
    }
  },
  { immediate: true },
)

/** What a team scored in the match: its players can't have scored more. */
function scoreOf(team: StatsTeam): number {
  const current = fixture.value

  return (current?.home_team.id === team.id ? current.home_score : current?.away_score) ?? 0
}

const SCORES = /^\d{1,2}$/

function typedScores(key: string): number {
  const text = form[key]?.scores.trim() ?? ''

  return SCORES.test(text) ? Number(text) : 0
}

/** What the team's players add up to, as the form stands. */
function typedTotal(team: StatsTeam): number {
  return team.players.reduce((sum, player) => sum + typedScores(keyOf(team, player)), 0)
}

/** Every player's line as the form stands, and what there is to fix in it. */
const checked = computed(() => {
  const fields: Record<string, string> = {}
  const byTeam: Record<number, string> = {}
  const lines: PlayerLine[] = []

  for (const team of teams.value) {
    for (const player of team.players) {
      const key = keyOf(team, player)
      const text = form[key]?.scores.trim() ?? ''
      const cards = rules.value.hasCards ? (form[key]?.cards ?? 0) : 0

      if (text !== '' && !SCORES.test(text)) {
        fields[key] = `Escribe los ${rules.value.scoreName}, de 0 a 99.`
      }

      lines.push({
        team_id: team.id,
        user_id: player.id,
        scores: typedScores(key),
        yellow_cards: cards % RED,
        red_card: cards >= RED,
      })
    }

    if (typedTotal(team) > scoreOf(team)) {
      byTeam[team.id] =
        `${team.team_name} anotó ${scoreOf(team)} en el partido: sus jugadores no pueden sumar más ${rules.value.scoreName}.`
    }
  }

  return { fields, byTeam, lines }
})

const fieldErrors = computed(() => (attempted.value ? checked.value.fields : {}))
const teamErrors = computed(() => (attempted.value ? checked.value.byTeam : {}))

function isUnchanged(lines: PlayerLine[]): boolean {
  return teams.value.every((team) =>
    team.players.every((player) => {
      const line = lines.find(
        (candidate) => candidate.team_id === team.id && candidate.user_id === player.id,
      )

      return (
        line?.scores === player.scores &&
        line.yellow_cards === player.yellow_cards &&
        line.red_card === player.red_card
      )
    }),
  )
}

/** Saved through the outbox like any change, so it works at a field without signal. */
async function submit(): Promise<void> {
  const current = fixture.value

  if (submitting.value || !current) {
    return
  }

  const { fields, byTeam, lines } = checked.value

  if (Object.keys(fields).length + Object.keys(byTeam).length > 0) {
    attempted.value = true

    return
  }

  submitting.value = true

  try {
    // Saving without a change sends nothing.
    if (!isUnchanged(lines)) {
      await enqueue(saveMatchStats(current, lines, tournament.value?.sport))
    }

    await router.replace(fixturesRoute)
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <section class="page">
    <RouterLink :to="fixturesRoute" class="back-link">‹ Partidos</RouterLink>

    <h1 class="page__title">{{ rules.matchStatsName }}</h1>

    <AppAlert v-if="loadError" tone="error">{{ errorMessage(loadError) }}</AppAlert>
    <p v-else-if="loading" class="muted">Cargando…</p>
    <p v-else-if="problem" class="muted">{{ problem }}</p>
    <template v-else-if="fixture">
      <header>
        <h2 class="card__title">{{ fixtureTitle(fixture) }}</h2>
        <p class="muted">{{ matchName(fixture) }}</p>
        <p v-if="listed?.pending" class="muted">Por enviar</p>
      </header>

      <ResourceBlock :resource="stats" loading-text="Cargando los jugadores…" empty-text="">
        <form
          v-if="canManage"
          class="stack"
          novalidate
          @submit.prevent="submit"
          @input="edited = true"
          @change="edited = true"
        >
          <p class="muted">
            Es opcional: registra solo lo que quieras llevar. Los
            {{ rules.scoreName }} que no sean de nadie, como un autogol, se quedan sin registrar.
          </p>
          <AppAlert v-if="!isOnline" tone="info">
            Sin señal: se guardará en cuanto vuelva la conexión.
          </AppAlert>

          <section
            v-for="team in teams"
            :key="team.id"
            class="card"
            :aria-labelledby="`team-${team.id}`"
          >
            <h2 :id="`team-${team.id}`" class="card__title">{{ team.team_name }}</h2>
            <p v-if="team.players.length === 0" class="muted">
              Este equipo no tiene jugadores registrados. Su capitán los agrega desde la pantalla
              del equipo.
            </p>
            <template v-else>
              <p class="muted">
                {{ scoreLabel }} registrados: {{ typedTotal(team) }} de {{ scoreOf(team) }}
              </p>
              <AppAlert v-if="teamErrors[team.id]" tone="error">
                {{ teamErrors[team.id] }}
              </AppAlert>
              <ul class="list">
                <li v-for="player in team.players" :key="player.id" class="list__item player">
                  <strong class="player__name">{{ name(player) }}</strong>
                  <span v-if="rules.hasCards && player.suspended" class="suspended-note">
                    Suspendido para este partido
                  </span>
                  <div class="player__fields">
                    <div class="field">
                      <label :for="`scores-${keyOf(team, player)}`" class="field__label">
                        {{ scoreLabel }}
                      </label>
                      <input
                        :id="`scores-${keyOf(team, player)}`"
                        v-model="form[keyOf(team, player)]!.scores"
                        class="field__input"
                        :class="{ 'field__input--invalid': fieldErrors[keyOf(team, player)] }"
                        type="text"
                        inputmode="numeric"
                        autocomplete="off"
                        :aria-label="`${scoreLabel} de ${name(player)}`"
                        :aria-invalid="fieldErrors[keyOf(team, player)] ? 'true' : undefined"
                      />
                    </div>
                    <div v-if="rules.hasCards" class="field">
                      <label :for="`cards-${keyOf(team, player)}`" class="field__label">
                        Tarjetas
                      </label>
                      <select
                        :id="`cards-${keyOf(team, player)}`"
                        v-model.number="form[keyOf(team, player)]!.cards"
                        class="field__input"
                        :aria-label="`Tarjetas de ${name(player)}`"
                      >
                        <option v-for="card in CARDS" :key="card.value" :value="card.value">
                          {{ card.label }}
                        </option>
                      </select>
                    </div>
                  </div>
                  <p v-if="fieldErrors[keyOf(team, player)]" class="field__error">
                    {{ fieldErrors[keyOf(team, player)] }}
                  </p>
                </li>
              </ul>
            </template>
          </section>

          <AppButton type="submit" block :loading="submitting">Guardar</AppButton>
        </form>
        <template v-else>
          <p v-if="noted.length === 0" class="muted">
            Nadie ha registrado
            {{ rules.hasCards ? 'los goleadores ni las tarjetas' : `los ${rules.scorersName}` }}
            de este partido.
          </p>
          <section
            v-for="team in noted"
            :key="team.id"
            class="card"
            :aria-labelledby="`team-${team.id}`"
          >
            <h2 :id="`team-${team.id}`" class="card__title">{{ team.team_name }}</h2>
            <ul class="list">
              <li v-for="player in team.players" :key="player.id" class="list__item player">
                <strong class="player__name">{{ name(player) }}</strong>
                <span v-if="rules.hasCards && player.suspended" class="suspended-note">
                  Suspendido para este partido
                </span>
                <span>{{ notesInWords(player, rules) }}</span>
              </li>
            </ul>
          </section>
        </template>
      </ResourceBlock>
    </template>
  </section>
</template>

<style scoped>
.player {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.player__name {
  overflow-wrap: anywhere;
}

.player__fields {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 2fr);
  gap: var(--space-2);
}
</style>
