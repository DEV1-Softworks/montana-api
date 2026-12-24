<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { knownCode } from '@/api/profileCodes'
import { branchesOf } from '@/api/branches'
import { SOCCER, SPORTS } from '@/api/sports'
import {
  createTeam,
  deleteTeam,
  fetchMyTeams,
  MY_TEAMS_KEY,
  teamsWithPendingChanges,
  updateTeam,
  type TeamFields,
} from '@/api/teams'
import AppAlert from '@/components/AppAlert.vue'
import AppButton from '@/components/AppButton.vue'
import AppSelectField from '@/components/AppSelectField.vue'
import AppTextField from '@/components/AppTextField.vue'
import HandOverTeamCard from '@/components/HandOverTeamCard.vue'
import { useAccountResource } from '@/composables/useAccountResource'
import { isOnline } from '@/lib/connectivity'
import { errorMessage } from '@/lib/errors'
import { calendarDate, isCalendarDate } from '@/lib/format'
import { enqueue, pendingEntries } from '@/lib/outbox'

/** The longest name the API takes. */
const MAX_NAME_LENGTH = 255

const route = useRoute()
const router = useRouter()

/** The team being edited, or null when creating one. */
const teamId = route.params.id === undefined ? null : Number(route.params.id)
const editing = teamId !== null
const homeRoute = { name: 'home' }
const backRoute = editing ? { name: 'team', params: { id: teamId } } : homeRoute

// Anyone may create a team, so that needs nothing from the API. Only its
// captain may change one: it has to be among the teams the user captains.
const myTeams = useAccountResource(MY_TEAMS_KEY, fetchMyTeams)

onMounted(() => {
  if (editing) {
    void myTeams.load()
  }
})

/** Nothing is known yet about the team to edit. */
const loading = computed(() => editing && myTeams.data.value === undefined)
/** Why it couldn't be loaded, when there is no saved copy to fall back on. */
const loadError = computed(() =>
  loading.value && !myTeams.refreshing.value ? myTeams.error.value : null,
)

// The team as it stands on this device: with a change still waiting to be
// sent, which is newer than anything saved, and gone once deleted.
const team = computed(() =>
  editing
    ? teamsWithPendingChanges(myTeams.data.value ?? [], pendingEntries.value).find(
        (candidate) => candidate.id === teamId,
      )
    : undefined,
)

const today = calendarDate()
// Most teams are created the day they are founded; the captain can change it.
const form = reactive({
  teamName: '',
  sport: null as number | null,
  /** A code from branches, of the ones its sport has. */
  branch: null as number | null,
  foundationDate: today,
})
const fieldErrors = ref<Record<string, string>>({})
const submitting = ref(false)
/** The user changed a field: what they typed is never replaced. */
const edited = ref(false)
const confirmingDelete = ref(false)
/**
 * Who the team was just handed over to, and what it was called. From then
 * on it isn't the user's to edit: the screen only says that it went.
 */
const handedOver = ref<{ team: string; to: string } | null>(null)

/** The calendar day of a team's foundation, which some databases send with a time. */
function foundationDay(date: string): string {
  return date.slice(0, 10)
}

watch(
  team,
  (current) => {
    if (!current || edited.value) {
      return
    }

    form.teamName = current.team_name
    form.sport = knownCode(SPORTS, current.sport ?? SOCCER)
    form.branch = knownCode(branchesOf(form.sport), current.branch)
    form.foundationDate = foundationDay(current.foundation_date)
  },
  { immediate: true },
)

/** The branches the team can be of: the ones its sport has. */
const branchOptions = computed(() => branchesOf(knownCode(SPORTS, form.sport)))

// A branch the new sport doesn't have is no longer chosen.
watch(branchOptions, (options) => {
  if (!options.some(({ value }) => value === form.branch)) {
    form.branch = null
  }
})

/**
 * The team isn't one the user captains. While a change is on its way out
 * the screen is about to close: a team just deleted must not read as "not
 * found" meanwhile.
 */
const notTheirs = computed(() => editing && !team.value && !submitting.value)

/** The team to save, or null after showing what to fix. */
function validated(): TeamFields | null {
  const errors: Record<string, string> = {}

  if (form.teamName === '') {
    errors.teamName = 'Escribe el nombre del equipo.'
  } else if (form.teamName.length > MAX_NAME_LENGTH) {
    errors.teamName = `El nombre puede tener hasta ${MAX_NAME_LENGTH} caracteres.`
  }

  const sport = knownCode(SPORTS, form.sport)

  if (sport === null) {
    errors.sport = 'Elige el deporte del equipo.'
  }

  const branch = knownCode(branchOptions.value, form.branch)

  if (branch === null) {
    errors.branch = 'Elige la rama del equipo.'
  }

  if (!isCalendarDate(form.foundationDate)) {
    errors.foundationDate = 'Elige la fecha de fundación.'
  } else if (form.foundationDate > today) {
    errors.foundationDate = 'La fecha de fundación no puede ser futura.'
  }

  fieldErrors.value = errors

  return sport !== null && branch !== null && Object.keys(errors).length === 0
    ? { team_name: form.teamName, sport, branch, foundation_date: form.foundationDate }
    : null
}

function isUnchanged(fields: TeamFields): boolean {
  const current = team.value

  return (
    current !== undefined &&
    current.team_name === fields.team_name &&
    (current.sport ?? SOCCER) === fields.sport &&
    current.branch === fields.branch &&
    foundationDay(current.foundation_date) === fields.foundation_date
  )
}

/**
 * The team is saved through the outbox like any change, so it works
 * without signal: it shows at once, waiting to be sent. A new one gets its
 * page once the API has created it.
 */
async function submit(): Promise<void> {
  form.teamName = form.teamName.trim()

  if (submitting.value) {
    return
  }

  const fields = validated()

  if (!fields) {
    return
  }

  submitting.value = true

  try {
    if (teamId === null) {
      await enqueue(createTeam(fields))
    } else if (!isUnchanged(fields)) {
      // Saving without a change sends nothing.
      await enqueue(updateTeam(teamId, fields))
    }

    await router.replace(backRoute)
  } finally {
    submitting.value = false
  }
}

async function remove(): Promise<void> {
  const current = team.value

  if (submitting.value || !current) {
    return
  }

  submitting.value = true

  try {
    await enqueue(deleteTeam(current.id, current.team_name))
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
      ‹ {{ editing ? (team?.team_name ?? 'Equipo') : 'Inicio' }}
    </RouterLink>

    <header class="stack">
      <h1 class="page__title">{{ editing ? 'Editar equipo' : 'Crear equipo' }}</h1>
      <p v-if="!editing" class="page__intro">
        Serás su capitán: después podrás agregar a sus jugadores.
      </p>
    </header>

    <template v-if="handedOver">
      <AppAlert tone="success">
        Cediste {{ handedOver.team }} a {{ handedOver.to }}, que ya es su capitán.
      </AppAlert>
      <AppButton :to="homeRoute" block>Ir al inicio</AppButton>
    </template>
    <AppAlert v-else-if="loadError" tone="error">{{ errorMessage(loadError) }}</AppAlert>
    <p v-else-if="loading" class="muted">Cargando…</p>
    <p v-else-if="notTheirs" class="muted">
      No encontramos este equipo entre los que capitaneas. Solo su capitán puede modificarlo.
    </p>
    <template v-else>
      <AppAlert v-if="!isOnline" tone="info">
        {{
          editing
            ? 'Sin señal: los cambios se guardarán en cuanto vuelva la conexión.'
            : 'Sin señal: el equipo se creará en cuanto vuelva la conexión.'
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
          v-model="form.teamName"
          label="Nombre del equipo"
          required
          :error="fieldErrors.teamName"
        />
        <AppSelectField
          v-model="form.sport"
          label="Deporte"
          :options="SPORTS"
          :hint="editing ? 'No se puede cambiar mientras el equipo esté en un torneo.' : undefined"
          required
          :error="fieldErrors.sport"
        />
        <AppSelectField
          v-model="form.branch"
          label="Rama"
          :options="branchOptions"
          hint="El equipo solo entra a torneos de su rama."
          required
          :error="fieldErrors.branch"
        />
        <AppTextField
          v-model="form.foundationDate"
          label="Fecha de fundación"
          type="date"
          :max="today"
          required
          :error="fieldErrors.foundationDate"
        />

        <AppButton type="submit" block :loading="submitting">
          {{ editing ? 'Guardar cambios' : 'Crear equipo' }}
        </AppButton>
      </form>

      <HandOverTeamCard
        v-if="team"
        :team="team"
        @handed-over="(name, to) => (handedOver = { team: name, to })"
      />

      <section v-if="editing" class="card" aria-labelledby="delete-title">
        <h2 id="delete-title" class="card__title">Eliminar equipo</h2>
        <AppButton
          v-if="!confirmingDelete"
          variant="secondary"
          block
          :disabled="submitting"
          @click="confirmingDelete = true"
        >
          Eliminar equipo
        </AppButton>
        <div v-else class="confirm">
          <p>¿Eliminar {{ team?.team_name }}? Dejará de aparecer para ti y para sus jugadores.</p>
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
