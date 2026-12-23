<script setup lang="ts">
import { computed, ref } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { sportRules } from '@/api/sports'
import {
  hideSuspendedPublicly,
  shareTournament,
  showSuspendedPublicly,
  stopSharingTournament,
  type ListedTournament,
} from '@/api/tournaments'
import { isOnline } from '@/lib/connectivity'
import { enqueue } from '@/lib/outbox'
import AppAlert from './AppAlert.vue'
import AppButton from './AppButton.vue'

/**
 * A tournament's public link: whoever has it sees the tournament without an
 * account. The league's responsible user turns it on and off; once it is
 * on, anyone looking at the tournament can pass it on. In a sport with
 * cards they also say whether it names the players who are suspended,
 * before the link exists or after.
 */
const props = defineProps<{
  tournament: ListedTournament & { id: number }
  leagueId: number
  canManage: boolean
}>()

const router = useRouter()

const hasCards = computed(() => sportRules(props.tournament.sport).hasCards)

/**
 * What the link shows of the players: in a sport with cards, who is
 * suspended, unless the tournament keeps that to itself.
 */
const aboutPlayers = computed(() => {
  if (!hasCards.value) {
    return 'No muestra a los jugadores.'
  }

  return props.tournament.public_suspensions
    ? 'De los jugadores solo muestra el nombre de quienes están suspendidos.'
    : 'No muestra a los jugadores, tampoco a quienes están suspendidos.'
})

const publicRoute = computed(() =>
  props.tournament.public_token === null
    ? null
    : { name: 'public-tournament', params: { token: props.tournament.public_token } },
)
/** The whole address, as it is sent to someone else. */
const link = computed(() =>
  publicRoute.value === null
    ? null
    : new URL(router.resolve(publicRoute.value).href, window.location.origin).href,
)
/** Asked for on this device: only the API makes the link. */
const isCreating = computed(() => link.value === null && props.tournament.linkChange === 'on')

function named() {
  return {
    id: props.tournament.id,
    league_id: props.leagueId,
    tournament_name: props.tournament.tournament_name,
  }
}

/** Told by the box as it was left: checked names the suspended players. */
async function nameSuspended(event: Event): Promise<void> {
  const shown = (event.target as HTMLInputElement).checked

  if (shown !== props.tournament.public_suspensions) {
    await enqueue(shown ? showSuspendedPublicly(named()) : hideSuspendedPublicly(named()))
  }
}

async function create(): Promise<void> {
  await enqueue(shareTournament(named()))
}

const confirming = ref(false)

async function turnOff(): Promise<void> {
  confirming.value = false
  notice.value = null
  await enqueue(stopSharingTournament(named()))
}

const notice = ref<{ tone: 'success' | 'warning'; text: string } | null>(null)

async function copy(): Promise<void> {
  if (link.value === null) {
    return
  }

  try {
    await navigator.clipboard.writeText(link.value)
    notice.value = { tone: 'success', text: 'Enlace copiado.' }
  } catch {
    // Some browsers only copy on pages they trust, or with a permission.
    notice.value = {
      tone: 'warning',
      text: 'No se pudo copiar. Mantén presionado el enlace para copiarlo.',
    }
  }
}

/** Phones offer their own sheet to send it by WhatsApp and the like. */
const canShare = typeof navigator.share === 'function'

async function share(): Promise<void> {
  if (link.value === null) {
    return
  }

  notice.value = null

  try {
    await navigator.share({ title: props.tournament.tournament_name, url: link.value })
  } catch (error) {
    // Closing the sheet without sending is not a problem to report.
    if (!(error instanceof DOMException && error.name === 'AbortError')) {
      await copy()
    }
  }
}
</script>

<template>
  <section v-if="canManage || link !== null" class="card" aria-labelledby="public-link-title">
    <h2 id="public-link-title" class="card__title">Enlace público</h2>
    <p class="muted">
      {{
        link !== null
          ? 'Quien tenga este enlace ve los partidos, los resultados y la tabla sin tener cuenta.'
          : 'Crea un enlace para que cualquiera vea los partidos, los resultados y la tabla sin tener cuenta.'
      }}
      {{ aboutPlayers }}
    </p>
    <p v-if="tournament.linkChange || tournament.suspendedChange" class="muted">Por enviar</p>

    <template v-if="link !== null && publicRoute !== null">
      <RouterLink :to="publicRoute" class="public-link">{{ link }}</RouterLink>
      <AppAlert v-if="notice" :tone="notice.tone">{{ notice.text }}</AppAlert>
      <AppButton v-if="canShare" block @click="share">Compartir</AppButton>
      <AppButton :variant="canShare ? 'secondary' : 'primary'" block @click="copy">
        Copiar enlace
      </AppButton>
      <template v-if="canManage">
        <AppButton v-if="!confirming" variant="secondary" block @click="confirming = true">
          Desactivar enlace
        </AppButton>
        <div v-else class="confirm">
          <p>
            ¿Desactivar el enlace? Dejará de funcionar para todos los que lo tienen. Si creas otro
            después, será uno distinto.
          </p>
          <div class="confirm__actions">
            <AppButton @click="turnOff">Sí, desactivar</AppButton>
            <AppButton variant="secondary" @click="confirming = false">Cancelar</AppButton>
          </div>
        </div>
      </template>
    </template>
    <AppAlert v-else-if="isCreating" tone="info">
      {{
        isOnline
          ? 'Creando el enlace…'
          : 'Sin señal: el enlace se creará en cuanto vuelva la conexión.'
      }}
    </AppAlert>
    <AppButton v-else block @click="create">Crear enlace público</AppButton>

    <label v-if="canManage && hasCards" class="option">
      <input
        type="checkbox"
        class="option__box"
        :checked="tournament.public_suspensions"
        @change="nameSuspended"
      />
      <span>Mostrar en el enlace quiénes están suspendidos</span>
    </label>
  </section>
</template>

<style scoped>
.public-link {
  overflow-wrap: anywhere;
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

/* The whole row is the target, tall enough for a thumb. */
.option {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-height: var(--touch-target);
  cursor: pointer;
}

.option__box {
  flex: none;
  margin: 0;
  width: 1.25rem;
  height: 1.25rem;
  accent-color: var(--color-primary);
}
</style>
