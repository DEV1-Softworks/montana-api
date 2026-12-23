<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { CURRENT_USER_KEY, fetchCurrentUser } from '@/api/profile'
import {
  fetchTeamMembers,
  forgetHandedOverTeam,
  handOverTeam,
  playerName,
  rosterCacheKey,
} from '@/api/teams'
import { useAccountResource } from '@/composables/useAccountResource'
import { isOnline } from '@/lib/connectivity'
import { errorMessage, firstFieldErrors } from '@/lib/errors'
import { ApiError } from '@/lib/http'
import { pendingCount } from '@/lib/outbox'
import { useAuthStore } from '@/stores/auth'
import AppAlert from './AppAlert.vue'
import AppButton from './AppButton.vue'
import AppSelectField from './AppSelectField.vue'

/**
 * Where a captain hands their team over to one of its players, who captains
 * it from then on. It goes straight to the API and needs a connection: only
 * the new captain could undo it, so it never waits to happen later.
 */
const props = defineProps<{ team: { id: number; team_name: string } }>()
/** Once the API has made them its captain: what the team is called, and who got it. */
const emit = defineEmits<{ handedOver: [team: string, to: string] }>()

const auth = useAuthStore()
const roster = useAccountResource(rosterCacheKey(props.team.id), (token) =>
  fetchTeamMembers(token, props.team.id),
)
const me = useAccountResource(CURRENT_USER_KEY, fetchCurrentUser)

onMounted(() => {
  void roster.load()
  void me.load()
})

/** The players it can go to, by name: everyone on the team but the captain. */
const candidates = computed(() =>
  (roster.data.value ?? [])
    .filter((member) => member.user_id !== me.data.value?.id)
    .map((member) => ({ value: member.user_id, label: playerName(member) }))
    .sort((a, b) => a.label.localeCompare(b.label, 'es')),
)
/** Why the players can't be listed, when there is no saved copy of them. */
const rosterError = computed(() =>
  roster.data.value === undefined && !roster.refreshing.value ? roster.error.value : null,
)

const newCaptainId = ref<number | null>(null)
const newCaptain = computed(() =>
  candidates.value.find((candidate) => candidate.value === newCaptainId.value),
)
const fieldError = ref('')
const failure = ref('')
const confirming = ref(false)
const sending = ref(false)

const pendingText = computed(() =>
  pendingCount.value === 1 ? '1 cambio' : `${pendingCount.value} cambios`,
)

function ask(): void {
  failure.value = ''
  fieldError.value = newCaptain.value ? '' : 'Elige a quién le cedes el equipo.'
  confirming.value = newCaptain.value !== undefined
}

async function handOver(): Promise<void> {
  const chosen = newCaptain.value
  // As they are now: the team leaves the user's teams once it is handed over.
  const { id: teamId, team_name: teamName } = props.team

  if (sending.value || !chosen) {
    return
  }

  sending.value = true
  failure.value = ''

  try {
    await handOverTeam(auth.token ?? '', teamId, chosen.value)
    // Said first: once the team leaves the user's saved ones, this card is
    // gone from the screen, and with it anything it had left to say.
    emit('handedOver', teamName, chosen.label)
    await forgetHandedOverTeam(teamId)
  } catch (error) {
    confirming.value = false

    if (error instanceof ApiError && error.status === 401) {
      await auth.expireSession()
    } else if (error instanceof ApiError && error.status === 400) {
      fieldError.value = firstFieldErrors(error).user_id ?? errorMessage(error)
    } else {
      failure.value = errorMessage(error)
    }
  } finally {
    sending.value = false
  }
}
</script>

<template>
  <section class="card" aria-labelledby="hand-over-title">
    <h2 id="hand-over-title" class="card__title">Ceder equipo</h2>
    <p>
      Uno de sus jugadores pasa a ser el capitán en tu lugar. Si juegas en el equipo, sigues en él.
    </p>

    <AppAlert v-if="!isOnline" tone="info">Necesitas conexión para ceder el equipo.</AppAlert>

    <AppAlert v-if="rosterError" tone="error">{{ errorMessage(rosterError) }}</AppAlert>
    <p v-else-if="roster.data.value === undefined" class="muted">Cargando a sus jugadores…</p>
    <p v-else-if="candidates.length === 0" class="muted">
      Para cederlo, primero invita como jugador a quien será su capitán y espera a que acepte.
    </p>
    <!-- Changes still to be sent are the captain's to make: they go first. -->
    <AppAlert v-else-if="pendingCount > 0" tone="warning">
      Tienes {{ pendingText }} sin enviar. Espera a que se envíen para ceder el equipo.
    </AppAlert>
    <template v-else>
      <AppSelectField
        v-model="newCaptainId"
        label="Nuevo capitán"
        :options="candidates"
        placeholder="Elige a un jugador"
        :error="fieldError"
        @update:model-value="confirming = false"
      />

      <AppAlert v-if="failure" tone="error">{{ failure }}</AppAlert>

      <AppButton v-if="!confirming" variant="secondary" block :disabled="!isOnline" @click="ask">
        Ceder equipo
      </AppButton>
      <div v-else class="confirm">
        <p>
          ¿Ceder {{ team.team_name }} a {{ newCaptain?.label }}? Dejarás de ser su capitán: solo
          {{ newCaptain?.label }} podrá devolvértelo.
        </p>
        <div class="confirm__actions">
          <AppButton :loading="sending" :disabled="!isOnline" @click="handOver">
            {{ sending ? 'Cediendo…' : 'Sí, ceder' }}
          </AppButton>
          <AppButton variant="secondary" :disabled="sending" @click="confirming = false">
            Cancelar
          </AppButton>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
.confirm {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  overflow-wrap: anywhere;
}

.confirm__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
</style>
