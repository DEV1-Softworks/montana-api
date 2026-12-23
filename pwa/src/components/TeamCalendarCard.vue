<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  calendarAddress,
  googleCalendarAddress,
  rememberCalendar,
  subscribeAddress,
  turnCalendarOff,
  turnCalendarOn,
} from '@/api/teamCalendar'
import type { Team } from '@/api/teams'
import { isOnline } from '@/lib/connectivity'
import { errorMessage } from '@/lib/errors'
import { ApiError } from '@/lib/http'
import { useAuthStore } from '@/stores/auth'
import AppAlert from './AppAlert.vue'
import AppButton from './AppButton.vue'

/**
 * A team's calendar, for its own people: its matches in the calendar of
 * their phones, where a match that moves, moves too. The captain turns it
 * on and off, straight at the API, since only the API makes its address;
 * while it is on, the captain and the players add it or pass it on.
 */
const props = defineProps<{ team: Team; isCaptain: boolean }>()

const auth = useAuthStore()

const address = computed(() =>
  props.team.calendar_token ? calendarAddress(props.team.calendar_token) : null,
)

const changing = ref(false)
const confirming = ref(false)
const notice = ref<{ tone: 'success' | 'warning' | 'error'; text: string } | null>(null)

async function turn(on: boolean): Promise<void> {
  if (changing.value) {
    return
  }

  changing.value = true
  confirming.value = false
  notice.value = null

  try {
    const change = on ? turnCalendarOn : turnCalendarOff

    await rememberCalendar(await change(auth.token ?? '', props.team.id))
    notice.value = {
      tone: 'success',
      text: on
        ? 'Calendario activado. Ya pueden agregarlo tú y tus jugadores.'
        : 'Calendario desactivado. Su enlace dejó de funcionar.',
    }
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      await auth.expireSession()
    } else {
      notice.value = { tone: 'error', text: errorMessage(error) }
    }
  } finally {
    changing.value = false
  }
}

async function copy(): Promise<void> {
  if (address.value === null) {
    return
  }

  try {
    await navigator.clipboard.writeText(address.value)
    notice.value = { tone: 'success', text: 'Enlace copiado.' }
  } catch {
    // Some browsers only copy on pages they trust, or with a permission.
    notice.value = {
      tone: 'warning',
      text: 'No se pudo copiar. Mantén presionado el enlace para copiarlo.',
    }
  }
}
</script>

<template>
  <section class="card" aria-labelledby="calendar-title">
    <h2 id="calendar-title" class="card__title">Calendario</h2>
    <AppAlert v-if="notice" :tone="notice.tone">{{ notice.text }}</AppAlert>

    <template v-if="address !== null">
      <p class="muted">
        Agrega los partidos de {{ team.team_name }} al calendario de tu teléfono. Si un partido
        cambia de día, cambia ahí también: tu calendario puede tardar hasta un día en enterarse.
      </p>
      <AppButton :href="subscribeAddress(address)" block>Agregar a mi calendario</AppButton>
      <AppButton :href="googleCalendarAddress(address)" variant="secondary" block>
        Agregar a Google Calendar
      </AppButton>
      <AppButton variant="secondary" block @click="copy">Copiar enlace</AppButton>
      <p class="muted">Quien tenga el enlace ve los partidos del equipo sin tener cuenta.</p>
      <p class="calendar-link">{{ address }}</p>

      <template v-if="isCaptain">
        <AppAlert v-if="!isOnline" tone="info">
          Necesitas conexión para desactivar el calendario.
        </AppAlert>
        <AppButton
          v-if="!confirming"
          variant="secondary"
          block
          :loading="changing"
          :disabled="!isOnline"
          @click="confirming = true"
        >
          Desactivar calendario
        </AppButton>
        <div v-else class="confirm">
          <p>
            ¿Desactivar el calendario? Dejará de actualizarse para todos los que lo agregaron. Si lo
            activas después, tendrá un enlace distinto.
          </p>
          <div class="confirm__actions">
            <AppButton :disabled="!isOnline" @click="turn(false)">Sí, desactivar</AppButton>
            <AppButton variant="secondary" @click="confirming = false">Cancelar</AppButton>
          </div>
        </div>
      </template>
    </template>

    <template v-else-if="isCaptain">
      <p class="muted">
        Actívalo para que tú y tus jugadores tengan los partidos de {{ team.team_name }} en el
        calendario del teléfono. Quien tenga su enlace ve los partidos sin tener cuenta.
      </p>
      <AppAlert v-if="!isOnline" tone="info">
        Necesitas conexión para activar el calendario.
      </AppAlert>
      <AppButton block :loading="changing" :disabled="!isOnline" @click="turn(true)">
        Activar calendario
      </AppButton>
    </template>

    <p v-else class="muted">
      El capitán puede activar el calendario del equipo para que tengas sus partidos en el
      calendario de tu teléfono.
    </p>
  </section>
</template>

<style scoped>
/* An address has no spaces to break at. */
.calendar-link {
  overflow-wrap: anywhere;
  user-select: all;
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
