<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import {
  createLeague,
  deleteLeague,
  fetchLeagues,
  LEAGUES_KEY,
  leaguesWithPendingChanges,
  updateLeague,
  type LeagueFields,
} from '@/api/leagues'
import { CURRENT_USER_KEY, fetchCurrentUser } from '@/api/profile'
import { DEFAULT_TIMEZONE, deviceTimezone, TIMEZONES } from '@/api/timezones'
import AppAlert from '@/components/AppAlert.vue'
import AppButton from '@/components/AppButton.vue'
import AppSelectField from '@/components/AppSelectField.vue'
import AppTextField from '@/components/AppTextField.vue'
import { useAccountResource } from '@/composables/useAccountResource'
import { isOnline } from '@/lib/connectivity'
import { errorMessage } from '@/lib/errors'
import { mapUrl, parseCoordinates } from '@/lib/format'
import { enqueue, pendingEntries } from '@/lib/outbox'

/** The longest text the API takes in each field. */
const MAX_LENGTH = 255

const route = useRoute()
const router = useRouter()

/** The league being edited, or null when creating one. */
const leagueId = route.params.id === undefined ? null : Number(route.params.id)
const editing = leagueId !== null
const homeRoute = { name: 'home' }
const backRoute = editing ? { name: 'league', params: { id: leagueId } } : homeRoute

// Anyone may create a league, so that needs nothing from the API. Only its
// responsible user may change one: that takes the league and who is signed in.
const leagues = useAccountResource(LEAGUES_KEY, fetchLeagues)
const me = useAccountResource(CURRENT_USER_KEY, fetchCurrentUser)
const needed = editing ? [leagues, me] : []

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

// The league as it stands on this device: with a change still waiting to be
// sent, which is newer than anything saved, and gone once deleted.
const league = computed(() =>
  editing
    ? leaguesWithPendingChanges(leagues.data.value ?? [], pendingEntries.value).find(
        (candidate) => candidate.id === leagueId,
      )
    : undefined,
)

const form = reactive<{
  name: string
  address: string
  coordinates: string
  timezone: string | null
}>({
  name: '',
  address: '',
  coordinates: '',
  // A new league starts in the time zone it is being created from.
  timezone: editing ? DEFAULT_TIMEZONE : deviceTimezone(),
})
const fieldErrors = ref<Record<string, string>>({})
const submitting = ref(false)
/** The user changed a field: what they typed is never replaced. */
const edited = ref(false)
const confirmingDelete = ref(false)

watch(
  league,
  (current) => {
    if (!current || edited.value) {
      return
    }

    form.name = current.league_name
    form.address = current.address
    form.coordinates = `${current.latitude}, ${current.longitude}`
    form.timezone = current.timezone ?? DEFAULT_TIMEZONE
  },
  { immediate: true },
)

/** Where the coordinates typed so far are, to check them before saving. */
const map = computed(() => {
  const place = parseCoordinates(form.coordinates)

  return place ? mapUrl(place.latitude, place.longitude) : null
})

/** Why there is no form to show, once everything it needs is known. */
const problem = computed(() => {
  // While a change is on its way out the screen is about to close: a
  // league just deleted must not read as "not found" meanwhile.
  if (!editing || submitting.value) {
    return null
  }

  if (!league.value) {
    return 'No encontramos esta liga.'
  }

  return league.value.responsible_user_id === me.data.value?.id
    ? null
    : 'Solo el responsable de la liga puede modificarla.'
})

/** The league to save, or null after showing what to fix. */
function validated(): LeagueFields | null {
  const errors: Record<string, string> = {}
  const place = parseCoordinates(form.coordinates)

  if (form.name === '') {
    errors.name = 'Escribe el nombre de la liga.'
  } else if (form.name.length > MAX_LENGTH) {
    errors.name = `El nombre puede tener hasta ${MAX_LENGTH} caracteres.`
  }

  if (form.address === '') {
    errors.address = 'Escribe la dirección de la liga.'
  } else if (form.address.length > MAX_LENGTH) {
    errors.address = `La dirección puede tener hasta ${MAX_LENGTH} caracteres.`
  }

  if (form.coordinates === '') {
    errors.coordinates = 'Escribe las coordenadas de la liga.'
  } else if (!place) {
    errors.coordinates = 'Escribe la latitud y la longitud, por ejemplo: 19.4326, -99.1332.'
  }

  if (form.timezone === null) {
    errors.timezone = 'Elige la zona horaria de la liga.'
  }

  fieldErrors.value = errors

  return place && form.timezone !== null && Object.keys(errors).length === 0
    ? { league_name: form.name, address: form.address, ...place, timezone: form.timezone }
    : null
}

function isUnchanged(fields: LeagueFields): boolean {
  const current = league.value

  return (
    current !== undefined &&
    current.league_name === fields.league_name &&
    current.address === fields.address &&
    current.latitude === fields.latitude &&
    current.longitude === fields.longitude &&
    (current.timezone ?? DEFAULT_TIMEZONE) === fields.timezone
  )
}

/**
 * The league is saved through the outbox like any change, so it works
 * without signal: it shows at once, waiting to be sent.
 */
async function submit(): Promise<void> {
  form.name = form.name.trim()
  form.address = form.address.trim()
  form.coordinates = form.coordinates.trim()

  if (submitting.value) {
    return
  }

  const fields = validated()

  if (!fields) {
    return
  }

  submitting.value = true

  try {
    if (leagueId === null) {
      await enqueue(createLeague(fields))
    } else if (!isUnchanged(fields)) {
      // Saving without a change sends nothing.
      await enqueue(updateLeague(leagueId, fields))
    }

    await router.replace(backRoute)
  } finally {
    submitting.value = false
  }
}

async function remove(): Promise<void> {
  const current = league.value

  if (submitting.value || leagueId === null || !current) {
    return
  }

  submitting.value = true

  try {
    await enqueue(deleteLeague(leagueId, current.league_name))
    // Its page is gone with it.
    await router.replace(homeRoute)
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <section class="page">
    <RouterLink :to="backRoute" class="back-link">
      ‹ {{ editing ? (league?.league_name ?? 'Liga') : 'Inicio' }}
    </RouterLink>

    <header class="stack">
      <h1 class="page__title">{{ editing ? 'Editar liga' : 'Crear liga' }}</h1>
      <p v-if="!editing" class="page__intro">
        Serás su responsable: solo tú podrás modificarla y crear sus torneos.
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
            : 'Sin señal: la liga se creará en cuanto vuelva la conexión.'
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
          label="Nombre de la liga"
          required
          :error="fieldErrors.name"
        />
        <AppTextField
          v-model="form.address"
          label="Dirección"
          required
          :error="fieldErrors.address"
        />
        <AppTextField
          v-model="form.coordinates"
          label="Coordenadas"
          hint="Cópialas de Google Maps: mantén presionado el lugar. Por ejemplo: 19.4326, -99.1332."
          required
          :error="fieldErrors.coordinates"
        />
        <a v-if="map" :href="map" target="_blank" rel="noopener noreferrer">
          Comprobar en el mapa
        </a>
        <AppSelectField
          v-model="form.timezone"
          label="Zona horaria"
          :options="TIMEZONES"
          hint="La hora de los partidos es la de esta zona. Así el calendario de cada equipo la muestra bien en cualquier teléfono."
          required
          :error="fieldErrors.timezone"
        />

        <AppButton type="submit" block :loading="submitting">
          {{ editing ? 'Guardar cambios' : 'Crear liga' }}
        </AppButton>
      </form>

      <section v-if="editing" class="card" aria-labelledby="delete-title">
        <h2 id="delete-title" class="card__title">Eliminar liga</h2>
        <AppButton
          v-if="!confirmingDelete"
          variant="secondary"
          block
          :disabled="submitting"
          @click="confirmingDelete = true"
        >
          Eliminar liga
        </AppButton>
        <div v-else class="confirm">
          <p>¿Eliminar {{ league?.league_name }}? Dejará de aparecer, junto con sus torneos.</p>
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
