<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import {
  fetchFixtures,
  fixtureName,
  fixturesKey,
  hasResult,
  isPostponed,
  postponeFixture,
  roundName,
  scheduleWithPendingChanges,
  updateFixture,
  type FixtureFields,
} from '@/api/fixtures'
import { fetchLeagues, LEAGUES_KEY, leaguesWithPendingChanges } from '@/api/leagues'
import { CURRENT_USER_KEY, fetchCurrentUser } from '@/api/profile'
import AppAlert from '@/components/AppAlert.vue'
import AppButton from '@/components/AppButton.vue'
import AppTextField from '@/components/AppTextField.vue'
import { useAccountResource } from '@/composables/useAccountResource'
import { isOnline } from '@/lib/connectivity'
import { errorMessage } from '@/lib/errors'
import { isCalendarDate } from '@/lib/format'
import { enqueue, pendingEntries } from '@/lib/outbox'

/** The longest field name the API takes. */
const MAX_LENGTH = 255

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

/** Waiting for a new day: saving one is what puts it back in the schedule. */
const postponed = computed(() => Boolean(fixture.value && isPostponed(fixture.value)))

const form = reactive({ date: '', time: '', field: '' })
const fieldErrors = ref<Record<string, string>>({})
const submitting = ref(false)
/** The user changed a field: what they typed is never replaced. */
const edited = ref(false)

watch(
  fixture,
  (current) => {
    if (!current || edited.value) {
      return
    }

    form.date = current.match_date
    form.time = current.match_time ?? ''
    form.field = current.field_name ?? ''
  },
  { immediate: true },
)

/** Why there is no form to show, once everything it needs is known. */
const problem = computed(() => {
  if (!league.value || !fixture.value) {
    return 'No encontramos este partido.'
  }

  return league.value.responsible_user_id === me.data.value?.id
    ? null
    : 'Solo el responsable de la liga puede modificar los partidos de sus torneos.'
})

/** The match's new fields, or null after showing what to fix. */
function validated(): FixtureFields | null {
  const errors: Record<string, string> = {}

  if (!isCalendarDate(form.date)) {
    errors.date = 'Elige el día del partido.'
  }

  if (form.field.length > MAX_LENGTH) {
    errors.field = `La cancha puede tener hasta ${MAX_LENGTH} caracteres.`
  }

  fieldErrors.value = errors

  return Object.keys(errors).length > 0
    ? null
    : {
        match_date: form.date,
        // Some browsers add the seconds.
        match_time: form.time.slice(0, 5) || null,
        field_name: form.field || null,
      }
}

/** Saved through the outbox like any change, so it works without signal. */
async function submit(): Promise<void> {
  form.field = form.field.trim()

  const current = fixture.value

  if (submitting.value || !current) {
    return
  }

  const fields = validated()

  if (!fields) {
    return
  }

  submitting.value = true

  try {
    // Saving without a change sends nothing, unless it is what ends a
    // postponement: the match is played when it was going to be.
    if (
      isPostponed(current) ||
      current.match_date !== fields.match_date ||
      current.match_time !== fields.match_time ||
      current.field_name !== fields.field_name
    ) {
      await enqueue(updateFixture(current, fields))
    }

    await router.replace(fixturesRoute)
  } finally {
    submitting.value = false
  }
}

const postponing = ref(false)

/** Leaves the match waiting for a new day. Through the outbox too. */
async function postpone(): Promise<void> {
  const current = fixture.value

  if (postponing.value || submitting.value || !current) {
    return
  }

  postponing.value = true

  try {
    await enqueue(postponeFixture(current))
    await router.replace(fixturesRoute)
  } finally {
    postponing.value = false
  }
}
</script>

<template>
  <section class="page">
    <RouterLink :to="fixturesRoute" class="back-link">‹ Partidos</RouterLink>

    <h1 class="page__title">{{ postponed ? 'Reprogramar partido' : 'Editar partido' }}</h1>

    <AppAlert v-if="loadError" tone="error">{{ errorMessage(loadError) }}</AppAlert>
    <p v-else-if="loading" class="muted">Cargando…</p>
    <p v-else-if="problem" class="muted">{{ problem }}</p>
    <template v-else-if="fixture">
      <header>
        <h2 class="card__title">{{ fixtureName(fixture) }}</h2>
        <p class="muted">{{ roundName(fixture) }}</p>
      </header>

      <AppAlert v-if="!isOnline" tone="info">
        Sin señal: los cambios se guardarán en cuanto vuelva la conexión.
      </AppAlert>
      <AppAlert v-if="postponed" tone="warning">
        Este partido está pospuesto. Elige su nuevo día y guarda para reprogramarlo: sus equipos
        verán el cambio. Si guardas el día que tenía, se jugará como estaba.
      </AppAlert>
      <!-- A match that was played has nobody left to tell. -->
      <p v-else-if="!hasResult(fixture)" class="muted">
        Si cambias el día, o la hora o la cancha que ya tenía, sus equipos verán un aviso del
        cambio.
      </p>

      <form
        class="stack"
        novalidate
        @submit.prevent="submit"
        @input="edited = true"
        @change="edited = true"
      >
        <AppTextField
          v-model="form.date"
          label="Día"
          type="date"
          required
          :error="fieldErrors.date"
        />
        <AppTextField
          v-model="form.time"
          label="Hora"
          type="time"
          hint="Déjala vacía si todavía no se sabe."
        />
        <AppTextField
          v-model="form.field"
          label="Cancha"
          hint="Por ejemplo, Cancha 2. Déjala vacía si todavía no se sabe."
          :error="fieldErrors.field"
        />

        <AppButton type="submit" block :loading="submitting">
          {{ postponed ? 'Reprogramar partido' : 'Guardar cambios' }}
        </AppButton>
      </form>

      <section
        v-if="!postponed && !hasResult(fixture)"
        class="card"
        aria-labelledby="postpone-title"
      >
        <h2 id="postpone-title" class="card__title">Posponer</h2>
        <p class="muted">
          Si no se jugará ese día y todavía no tiene uno nuevo, pospón el partido: sus equipos verán
          el aviso. Después podrás reprogramarlo aquí mismo.
        </p>
        <AppButton variant="secondary" block :loading="postponing" @click="postpone">
          Posponer partido
        </AppButton>
      </section>
    </template>
  </section>
</template>
