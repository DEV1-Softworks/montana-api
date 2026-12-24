<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import {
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
import { knownCode } from '@/api/profileCodes'
import { branchesOf } from '@/api/branches'
import { GROUP_COUNTS, groupCount } from '@/api/groups'
import { sportName, sportRules, SPORTS } from '@/api/sports'
import {
  DEFAULT_YELLOW_CARD_LIMIT,
  NO_YELLOW_CARD_LIMIT,
  YELLOW_CARD_LIMITS,
} from '@/api/suspensions'
import { TOURNAMENT_FORMATS } from '@/api/tournamentFormats'
import {
  createTournament,
  deleteTournament,
  tournamentsWithPendingChanges,
  updateTournament,
  type TournamentFields,
} from '@/api/tournaments'
import {
  fetchTournamentTeams,
  tournamentTeamsKey,
  tournamentTeamsWithPendingChanges,
} from '@/api/tournamentTeams'
import AppAlert from '@/components/AppAlert.vue'
import AppButton from '@/components/AppButton.vue'
import AppSelectField from '@/components/AppSelectField.vue'
import AppTextField from '@/components/AppTextField.vue'
import TournamentFacts from '@/components/TournamentFacts.vue'
import { useAccountResource } from '@/composables/useAccountResource'
import { isOnline } from '@/lib/connectivity'
import { errorMessage } from '@/lib/errors'
import { isCalendarDate, isHttpsUrl } from '@/lib/format'
import { enqueue, pendingEntries } from '@/lib/outbox'

/** The longest text the API takes in each field. */
const MAX_LENGTH = 255

const route = useRoute()
const router = useRouter()

const leagueId = Number(route.params.id)
/** The tournament being edited, or null when creating one. */
const tournamentId =
  route.params.tournamentId === undefined ? null : Number(route.params.tournamentId)
const editing = tournamentId !== null
const leagueRoute = { name: 'league', params: { id: leagueId } }

// The API has no single-league endpoint: the league comes from the saved
// list of leagues, as on its own screen.
const leagues = useAccountResource(LEAGUES_KEY, fetchLeagues)
// Who is signed in: only the league's responsible user may do this.
const me = useAccountResource(CURRENT_USER_KEY, fetchCurrentUser)
const tournaments = useAccountResource(leagueTournamentsKey(leagueId), (token) =>
  fetchLeagueTournaments(token, leagueId),
)
const needed = editing ? [leagues, me, tournaments] : [leagues, me]

// Not needed to show the form: without them the API still refuses what
// can't change, and the app says why.
const fixtures =
  tournamentId === null
    ? null
    : useAccountResource(fixturesKey(tournamentId), (token) => fetchFixtures(token, tournamentId))
const teams =
  tournamentId === null
    ? null
    : useAccountResource(tournamentTeamsKey(tournamentId), (token) =>
        fetchTournamentTeams(token, tournamentId),
      )

onMounted(() => {
  needed.forEach((resource) => void resource.load())
  void fixtures?.load()
  void teams?.load()
})

const schedule = computed(() =>
  // One being created has none, and no tournament has the id 0.
  scheduleWithPendingChanges(fixtures?.data.value ?? [], pendingEntries.value, tournamentId ?? 0),
)
/** The start date and format can't change: the tournament's fixtures were made from them. */
const isScheduled = computed(() => hasSchedule(schedule.value))

/**
 * The sport can't change: it is the one the tournament's teams play. A
 * schedule is made of teams, so it tells as much when they can't be loaded.
 */
const hasTeams = computed(
  () =>
    isScheduled.value ||
    tournamentTeamsWithPendingChanges(
      teams?.data.value ?? [],
      pendingEntries.value,
      tournamentId ?? 0,
    ).length > 0,
)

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
const isResponsible = computed(
  () => league.value !== undefined && league.value.responsible_user_id === me.data.value?.id,
)

// The tournament as it stands on this device: with a change still waiting
// to be sent, which is newer than anything saved, and gone once deleted.
const tournament = computed(() =>
  editing
    ? tournamentsWithPendingChanges(
        tournaments.data.value ?? [],
        pendingEntries.value,
        leagueId,
      ).find((listed) => listed.id === tournamentId)
    : undefined,
)

const form = reactive({
  name: '',
  sport: null as number | null,
  description: '',
  startDate: '',
  format: null as number | null,
  /** A code from branches, of the ones its sport has. */
  branch: null as number | null,
  /** A choice from GROUP_COUNTS: one group unless the user says otherwise. */
  groups: 1 as number | null,
  rulesUrl: '',
  /** A choice from YELLOW_CARD_LIMITS. Only asked for in a sport with cards. */
  limit: DEFAULT_YELLOW_CARD_LIMIT as number | null,
})
const fieldErrors = ref<Record<string, string>>({})
const submitting = ref(false)
/** The user changed a field: what they typed is never replaced. */
const edited = ref(false)
const confirmingDelete = ref(false)
/** The user picked the limit of yellow cards themselves. */
const limitChosen = ref(false)

watch(
  tournament,
  (current) => {
    if (!current || edited.value) {
      return
    }

    form.name = current.tournament_name
    form.sport = knownCode(SPORTS, current.sport)
    form.description = current.description
    form.startDate = current.start_date ?? ''
    form.format = knownCode(TOURNAMENT_FORMATS, current.format)
    form.branch = knownCode(branchesOf(current.sport), current.branch)
    form.groups = knownCode(GROUP_COUNTS, groupCount(current))
    form.rulesUrl = current.rules_url
    form.limit = limitChoice(current)
  },
  { immediate: true },
)

/**
 * The sport the tournament will be of, once one is chosen: the one it has
 * while that can't change.
 */
const chosenSport = computed(() =>
  hasTeams.value && tournament.value ? tournament.value.sport : knownCode(SPORTS, form.sport),
)
/** Whether its players are shown cards, which is what can suspend them. */
const hasCards = computed(
  () => chosenSport.value !== null && sportRules(chosenSport.value).hasCards,
)

/**
 * The branches the tournament can be of: its sport's, less the ones a team
 * already in it isn't of, since the API refuses those. A team that never
 * said its branch fits any. None, when its teams are of several.
 */
const branchOptions = computed(() => {
  const playing = tournamentTeamsWithPendingChanges(
    teams?.data.value ?? [],
    pendingEntries.value,
    tournamentId ?? 0,
  ).flatMap((team) => (typeof team.branch === 'number' ? [team.branch] : []))

  return branchesOf(chosenSport.value).filter(({ value }) =>
    playing.every((branch) => branch === value),
  )
})

// A branch the new sport doesn't have, or that stopped fitting the teams
// once they loaded, is no longer chosen.
watch(branchOptions, (options) => {
  if (!options.some(({ value }) => value === form.branch)) {
    form.branch = null
  }
})

// Found out after the user changed them: back to what they have to be.
watch(hasTeams, (settled) => {
  if (settled && tournament.value) {
    form.sport = knownCode(SPORTS, tournament.value.sport)
  }
})

watch(isScheduled, (scheduled) => {
  if (scheduled && tournament.value) {
    form.startDate = tournament.value.start_date ?? ''
    form.format = knownCode(TOURNAMENT_FORMATS, tournament.value.format)
    form.groups = knownCode(GROUP_COUNTS, groupCount(tournament.value))
  }
})

/**
 * A tournament's limit of yellow cards as the form offers it. One of a
 * sport without cards has none: if it becomes of one that has them, it
 * starts with the usual, as does one saved before the API told its own.
 */
function limitChoice(current: { sport: number; yellow_card_limit?: number | null }): number {
  if (!sportRules(current.sport).hasCards || current.yellow_card_limit === undefined) {
    return DEFAULT_YELLOW_CARD_LIMIT
  }

  return current.yellow_card_limit ?? NO_YELLOW_CARD_LIMIT
}

/** Why there is no form to show, once everything it needs is known. */
const problem = computed(() => {
  if (!league.value) {
    return 'No encontramos esta liga.'
  }

  if (!isResponsible.value) {
    return editing
      ? 'Solo el responsable de la liga puede modificar sus torneos.'
      : 'Solo el responsable de la liga puede crear torneos en ella.'
  }

  // While a change is on its way out the screen is about to close: a
  // tournament just deleted must not read as "not found" meanwhile.
  return editing && !tournament.value && !submitting.value ? 'No encontramos este torneo.' : null
})

/**
 * The copy of the tournament on this device was saved before the API told
 * its limit, so the form shows the usual one without knowing the real one.
 * It is sent only if the user picks one: otherwise the API keeps its own.
 */
const limitUnknown = computed(
  () =>
    tournament.value !== undefined &&
    sportRules(tournament.value.sport).hasCards &&
    tournament.value.yellow_card_limit === undefined,
)

/** The tournament to save, or null after showing what to fix. */
function validated(): TournamentFields | null {
  const errors: Record<string, string> = {}

  if (form.name === '') {
    errors.name = 'Escribe el nombre del torneo.'
  } else if (form.name.length > MAX_LENGTH) {
    errors.name = `El nombre puede tener hasta ${MAX_LENGTH} caracteres.`
  }

  if (form.description === '') {
    errors.description = 'Escribe una descripción del torneo.'
  } else if (form.description.length > MAX_LENGTH) {
    errors.description = `La descripción puede tener hasta ${MAX_LENGTH} caracteres.`
  }

  const sport = knownCode(SPORTS, form.sport)

  if (sport === null) {
    errors.sport = 'Elige el deporte del torneo.'
  }

  if (!isCalendarDate(form.startDate)) {
    errors.startDate = 'Elige la fecha de inicio.'
  }

  const format = knownCode(TOURNAMENT_FORMATS, form.format)

  if (format === null) {
    errors.format = 'Elige el formato del torneo.'
  }

  const branch = knownCode(branchOptions.value, form.branch)

  // With teams of several branches there is none to choose: it stays as it is.
  if (branch === null && branchOptions.value.length > 0) {
    errors.branch = 'Elige la rama del torneo.'
  }

  const groups = knownCode(GROUP_COUNTS, form.groups)

  if (groups === null) {
    errors.groups = 'Elige en cuántos grupos se juega.'
  }

  if (form.rulesUrl === '') {
    errors.rulesUrl = 'Escribe el enlace al reglamento.'
  } else if (!isHttpsUrl(form.rulesUrl)) {
    errors.rulesUrl = 'El enlace debe empezar con https://.'
  } else if (form.rulesUrl.length > MAX_LENGTH) {
    errors.rulesUrl = `El enlace puede tener hasta ${MAX_LENGTH} caracteres.`
  }

  const limit = knownCode(YELLOW_CARD_LIMITS, form.limit)

  if (hasCards.value && limit === null) {
    errors.limit = 'Elige cuántas amarillas suspenden a un jugador.'
  }

  fieldErrors.value = errors

  if (sport === null || format === null || groups === null || Object.keys(errors).length > 0) {
    return null
  }

  return {
    tournament_name: form.name,
    sport,
    description: form.description,
    rules_url: form.rulesUrl,
    start_date: form.startDate,
    format,
    ...(branch !== null && { branch }),
    group_count: groups,
    // Only a sport with cards has a limit: for any other, nothing is sent.
    ...(sportRules(sport).hasCards &&
      (limitChosen.value || !limitUnknown.value) && {
        yellow_card_limit: limit === NO_YELLOW_CARD_LIMIT ? null : limit,
      }),
  }
}

function isUnchanged(fields: TournamentFields): boolean {
  const current = tournament.value

  return (
    current !== undefined &&
    current.tournament_name === fields.tournament_name &&
    current.sport === fields.sport &&
    current.description === fields.description &&
    current.rules_url === fields.rules_url &&
    current.start_date === fields.start_date &&
    current.format === fields.format &&
    // Nothing is sent of a branch that can't be chosen.
    (fields.branch === undefined || current.branch === fields.branch) &&
    groupCount(current) === fields.group_count &&
    // Nothing is sent of it in a sport without cards, nor of one not known.
    (fields.yellow_card_limit === undefined ||
      current.yellow_card_limit === fields.yellow_card_limit)
  )
}

/**
 * The tournament is saved through the outbox like any change, so it works
 * without signal: its league shows it at once, waiting to be sent.
 */
async function submit(): Promise<void> {
  form.name = form.name.trim()
  form.description = form.description.trim()
  form.rulesUrl = form.rulesUrl.trim()

  if (submitting.value) {
    return
  }

  const fields = validated()

  if (!fields) {
    return
  }

  submitting.value = true

  try {
    if (tournamentId === null) {
      await enqueue(createTournament(leagueId, fields))
    } else if (!isUnchanged(fields)) {
      // Saving without a change sends nothing.
      await enqueue(updateTournament({ id: tournamentId, league_id: leagueId }, fields))
    }

    await router.replace(leagueRoute)
  } finally {
    submitting.value = false
  }
}

async function remove(): Promise<void> {
  const current = tournament.value

  if (submitting.value || tournamentId === null || !current) {
    return
  }

  submitting.value = true

  try {
    await enqueue(
      deleteTournament({
        id: tournamentId,
        league_id: leagueId,
        tournament_name: current.tournament_name,
      }),
    )
    await router.replace(leagueRoute)
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <section class="page">
    <RouterLink :to="leagueRoute" class="back-link">
      ‹ {{ league?.league_name ?? 'Liga' }}
    </RouterLink>

    <header class="stack">
      <h1 class="page__title">{{ editing ? 'Editar torneo' : 'Crear torneo' }}</h1>
      <p v-if="!editing && league && isResponsible" class="page__intro">
        Aparecerá en {{ league.league_name }}, donde todos podrán ver su reglamento.
      </p>
    </header>

    <AppAlert v-if="loadError" tone="error">{{ errorMessage(loadError) }}</AppAlert>
    <p v-else-if="loading" class="muted">Cargando…</p>
    <p v-else-if="problem" class="muted">{{ problem }}</p>
    <template v-else>
      <AppAlert v-if="!isOnline" tone="info">
        {{
          editing
            ? 'Sin señal: los cambios se guardarán en cuanto vuelva la conexión.'
            : 'Sin señal: el torneo se creará en cuanto vuelva la conexión.'
        }}
      </AppAlert>

      <form
        class="stack"
        novalidate
        @submit.prevent="submit"
        @input="edited = true"
        @change="edited = true"
      >
        <AppTextField
          v-model="form.name"
          label="Nombre del torneo"
          required
          :error="fieldErrors.name"
        />
        <div v-if="hasTeams && tournament">
          <p class="muted">{{ sportName(tournament.sport) }}</p>
          <p class="muted">Para cambiar el deporte, quita antes los equipos del torneo.</p>
        </div>
        <AppSelectField
          v-else
          v-model="form.sport"
          label="Deporte"
          :options="SPORTS"
          required
          :error="fieldErrors.sport"
        />
        <AppSelectField
          v-if="branchOptions.length > 0"
          v-model="form.branch"
          label="Rama"
          :options="branchOptions"
          hint="Solo entran al torneo equipos de esta rama."
          required
          :error="fieldErrors.branch"
        />
        <p v-else class="muted">
          El torneo tiene equipos de distintas ramas. Para elegir su rama, quita antes los que no
          sean de ella.
        </p>
        <AppTextField
          v-model="form.description"
          label="Descripción"
          hint="Por ejemplo, la categoría y los días de juego."
          required
          :error="fieldErrors.description"
        />
        <div v-if="isScheduled && tournament">
          <TournamentFacts
            :start-date="tournament.start_date"
            :format="tournament.format"
            :group-count="tournament.group_count"
          />
          <p class="muted">
            {{
              hasResults(schedule)
                ? 'Ya hay resultados, así que la fecha de inicio, el formato y los grupos no se pueden cambiar.'
                : 'Para cambiar la fecha de inicio, el formato o los grupos, elimina antes los partidos.'
            }}
          </p>
        </div>
        <template v-else>
          <AppTextField
            v-model="form.startDate"
            label="Fecha de inicio"
            type="date"
            required
            :error="fieldErrors.startDate"
          />
          <AppSelectField
            v-model="form.format"
            label="Formato"
            :options="TOURNAMENT_FORMATS"
            required
            :error="fieldErrors.format"
          />
          <AppSelectField
            v-model="form.groups"
            label="Grupos"
            :options="GROUP_COUNTS"
            hint="Con un solo grupo, todos juegan contra todos. Con más, cada equipo juega contra los de su grupo: Montana los sortea y después puedes mover equipos."
            required
            :error="fieldErrors.groups"
          />
        </template>
        <AppSelectField
          v-if="hasCards"
          v-model="form.limit"
          label="Amarillas para suspender"
          :options="YELLOW_CARD_LIMITS"
          hint="Al acumularlas, el jugador se pierde el siguiente partido de su equipo. Una expulsión siempre suspende un partido. La cuenta empieza de nuevo en la liguilla."
          required
          :error="fieldErrors.limit"
          @change="limitChosen = true"
        />
        <AppTextField
          v-model="form.rulesUrl"
          label="Enlace al reglamento"
          type="url"
          inputmode="url"
          hint="Debe empezar con https://."
          required
          :error="fieldErrors.rulesUrl"
        />

        <AppButton type="submit" block :loading="submitting">
          {{ editing ? 'Guardar cambios' : 'Crear torneo' }}
        </AppButton>
      </form>

      <section v-if="editing" class="card" aria-labelledby="delete-title">
        <h2 id="delete-title" class="card__title">Eliminar torneo</h2>
        <AppButton
          v-if="!confirmingDelete"
          variant="secondary"
          block
          :disabled="submitting"
          @click="confirmingDelete = true"
        >
          Eliminar torneo
        </AppButton>
        <div v-else class="confirm">
          <p>¿Eliminar {{ tournament?.tournament_name }}? Dejará de aparecer en la liga.</p>
          <div class="confirm__actions">
            <AppButton :disabled="submitting" @click="remove">Sí, eliminar</AppButton>
            <AppButton variant="secondary" @click="confirmingDelete = false">Cancelar</AppButton>
          </div>
        </div>
      </section>
    </template>
  </section>
</template>

<style scoped>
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
