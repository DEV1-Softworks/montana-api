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
import { sportName, SPORTS } from '@/api/sports'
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
  rulesUrl: '',
})
const fieldErrors = ref<Record<string, string>>({})
const submitting = ref(false)
/** The user changed a field: what they typed is never replaced. */
const edited = ref(false)
const confirmingDelete = ref(false)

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
    form.rulesUrl = current.rules_url
  },
  { immediate: true },
)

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
  }
})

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

  if (form.rulesUrl === '') {
    errors.rulesUrl = 'Escribe el enlace al reglamento.'
  } else if (!isHttpsUrl(form.rulesUrl)) {
    errors.rulesUrl = 'El enlace debe empezar con https://.'
  } else if (form.rulesUrl.length > MAX_LENGTH) {
    errors.rulesUrl = `El enlace puede tener hasta ${MAX_LENGTH} caracteres.`
  }

  fieldErrors.value = errors

  if (sport === null || format === null || Object.keys(errors).length > 0) {
    return null
  }

  return {
    tournament_name: form.name,
    sport,
    description: form.description,
    rules_url: form.rulesUrl,
    start_date: form.startDate,
    format,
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
    current.format === fields.format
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
        <AppTextField
          v-model="form.description"
          label="Descripción"
          hint="Por ejemplo, la categoría y los días de juego."
          required
          :error="fieldErrors.description"
        />
        <div v-if="isScheduled && tournament">
          <TournamentFacts :start-date="tournament.start_date" :format="tournament.format" />
          <p class="muted">
            {{
              hasResults(schedule)
                ? 'Ya hay resultados, así que la fecha de inicio y el formato no se pueden cambiar.'
                : 'Para cambiar la fecha de inicio o el formato, elimina antes los partidos.'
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
        </template>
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
