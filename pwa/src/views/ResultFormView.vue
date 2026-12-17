<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import {
  clearResult,
  fetchFixtures,
  fixtureName,
  fixturesKey,
  hasResult,
  NO_SHOW_SCORE,
  recordResult,
  scheduleWithPendingChanges,
  type Fixture,
  type NewResult,
} from '@/api/fixtures'
import { fetchLeagues, LEAGUES_KEY, leaguesWithPendingChanges } from '@/api/leagues'
import { CURRENT_USER_KEY, fetchCurrentUser } from '@/api/profile'
import AppAlert from '@/components/AppAlert.vue'
import AppButton from '@/components/AppButton.vue'
import AppSelectField from '@/components/AppSelectField.vue'
import AppTextField from '@/components/AppTextField.vue'
import { useAccountResource } from '@/composables/useAccountResource'
import { isOnline } from '@/lib/connectivity'
import { errorMessage } from '@/lib/errors'
import { enqueue, pendingEntries } from '@/lib/outbox'

/** In the list of who didn't show up: nobody, it was played. No team has this id. */
const PLAYED = 0

const route = useRoute()
const router = useRouter()

const leagueId = Number(route.params.id)
const tournamentId = Number(route.params.tournamentId)
const fixtureId = Number(route.params.fixtureId)
const fixturesRoute = { name: 'fixtures', params: { id: leagueId, tournamentId } }

const leagues = useAccountResource(LEAGUES_KEY, fetchLeagues)
// Who is signed in: only the league's responsible user may do this.
const me = useAccountResource(CURRENT_USER_KEY, fetchCurrentUser)
const fixtures = useAccountResource(fixturesKey(tournamentId), (token) =>
  fetchFixtures(token, tournamentId),
)
const needed = [leagues, me, fixtures]

onMounted(() => {
  needed.forEach((resource) => void resource.load())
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
// The match as it stands on this device, with a change still waiting to be sent.
const fixture = computed(() =>
  scheduleWithPendingChanges(
    fixtures.data.value ?? [],
    pendingEntries.value,
    tournamentId,
  ).fixtures.find((candidate) => candidate.id === fixtureId),
)

const form = reactive({ missing: PLAYED as number | null, home: '', away: '' })
const fieldErrors = ref<Record<string, string>>({})
const submitting = ref(false)
/** The user changed a field: what they typed is never replaced. */
const edited = ref(false)
const confirmingClear = ref(false)

watch(
  fixture,
  (current) => {
    if (!current || edited.value) {
      return
    }

    const played = current.no_show_team_id === null

    form.missing = current.no_show_team_id ?? PLAYED
    // The score of a match that wasn't played is nobody's goals.
    form.home = played ? String(current.home_score ?? '') : ''
    form.away = played ? String(current.away_score ?? '') : ''
  },
  { immediate: true },
)

const attendance = computed(() => {
  const current = fixture.value

  return current
    ? [
        { value: PLAYED, label: 'Sí, se jugó' },
        ...[current.home_team, current.away_team].map((team) => ({
          value: team.id,
          label: `No: ${team.team_name} no se presentó`,
        })),
      ]
    : []
})
/** The team that wins because its rival didn't show up, if that is what is picked. */
const winner = computed(() => {
  const current = fixture.value

  if (!current || form.missing === PLAYED) {
    return undefined
  }

  return form.missing === current.home_team.id ? current.away_team : current.home_team
})

/** Why there is no form to show, once everything it needs is known. */
const problem = computed(() => {
  if (!league.value || !fixture.value) {
    return 'No encontramos este partido.'
  }

  return league.value.responsible_user_id === me.data.value?.id
    ? null
    : 'Solo el responsable de la liga puede registrar los resultados de sus torneos.'
})

/** The result to save, or null after showing what to fix. */
function validated(): NewResult | null {
  fieldErrors.value = {}

  if (form.missing !== null && form.missing !== PLAYED) {
    return { no_show_team_id: form.missing }
  }

  const errors: Record<string, string> = {}

  for (const side of ['home', 'away'] as const) {
    if (!/^\d{1,2}$/.test(form[side])) {
      errors[side] = 'Escribe los goles, de 0 a 99.'
    }
  }

  fieldErrors.value = errors

  return Object.keys(errors).length > 0
    ? null
    : { home_score: Number(form.home), away_score: Number(form.away) }
}

function isUnchanged(current: Fixture, result: NewResult): boolean {
  return 'no_show_team_id' in result
    ? current.no_show_team_id === result.no_show_team_id
    : current.no_show_team_id === null &&
        current.home_score === result.home_score &&
        current.away_score === result.away_score
}

/** Saved through the outbox like any change, so it works at a field without signal. */
async function submit(): Promise<void> {
  form.home = form.home.trim()
  form.away = form.away.trim()

  const current = fixture.value

  if (submitting.value || !current) {
    return
  }

  const result = validated()

  if (!result) {
    return
  }

  submitting.value = true

  try {
    // Saving without a change sends nothing.
    if (!isUnchanged(current, result)) {
      await enqueue(recordResult(current, result))
    }

    await router.replace(fixturesRoute)
  } finally {
    submitting.value = false
  }
}

async function clear(): Promise<void> {
  const current = fixture.value

  if (submitting.value || !current) {
    return
  }

  submitting.value = true

  try {
    await enqueue(clearResult(current))
    await router.replace(fixturesRoute)
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <section class="page">
    <RouterLink :to="fixturesRoute" class="back-link">‹ Partidos</RouterLink>

    <h1 class="page__title">Resultado</h1>

    <AppAlert v-if="loadError" tone="error">{{ errorMessage(loadError) }}</AppAlert>
    <p v-else-if="loading" class="muted">Cargando…</p>
    <p v-else-if="problem" class="muted">{{ problem }}</p>
    <template v-else-if="fixture">
      <header>
        <h2 class="card__title">{{ fixtureName(fixture) }}</h2>
        <p class="muted">Jornada {{ fixture.round }}</p>
      </header>

      <AppAlert v-if="!isOnline" tone="info">
        Sin señal: el resultado se guardará en cuanto vuelva la conexión.
      </AppAlert>

      <form
        class="stack"
        novalidate
        @submit.prevent="submit"
        @input="edited = true"
        @change="edited = true"
      >
        <AppSelectField
          v-model="form.missing"
          label="¿Se jugó el partido?"
          :options="attendance"
          required
        />
        <p v-if="winner">{{ winner.team_name }} gana {{ NO_SHOW_SCORE }} a 0.</p>
        <template v-else>
          <AppTextField
            v-model="form.home"
            :label="`Goles de ${fixture.home_team.team_name}`"
            inputmode="numeric"
            required
            :error="fieldErrors.home"
          />
          <AppTextField
            v-model="form.away"
            :label="`Goles de ${fixture.away_team.team_name}`"
            inputmode="numeric"
            required
            :error="fieldErrors.away"
          />
        </template>

        <AppButton type="submit" block :loading="submitting">Guardar resultado</AppButton>
      </form>

      <section v-if="hasResult(fixture)" class="card" aria-labelledby="clear-title">
        <h2 id="clear-title" class="card__title">Quitar resultado</h2>
        <p class="muted">El partido quedará como no jugado y no contará en la tabla.</p>
        <AppButton
          v-if="!confirmingClear"
          variant="secondary"
          block
          :disabled="submitting"
          @click="confirmingClear = true"
        >
          Quitar resultado
        </AppButton>
        <div v-else class="confirm">
          <p>¿Quitar el resultado de {{ fixtureName(fixture) }}?</p>
          <div class="confirm__actions">
            <AppButton :disabled="submitting" @click="clear">Sí, quitar</AppButton>
            <AppButton variant="secondary" @click="confirmingClear = false">Cancelar</AppButton>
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
