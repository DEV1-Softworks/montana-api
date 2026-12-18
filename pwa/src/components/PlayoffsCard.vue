<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  createPlayoffs,
  deletePlayoffs,
  hasPlayoffs,
  hasResult,
  isPlayoff,
  playoffSizes,
  regularRoundsAreOver,
  teamsIn,
  type Schedule,
} from '@/api/fixtures'
import { sportRules } from '@/api/sports'
import AppAlert from '@/components/AppAlert.vue'
import AppButton from '@/components/AppButton.vue'
import AppSelectField from '@/components/AppSelectField.vue'
import { isOnline } from '@/lib/connectivity'
import { enqueue } from '@/lib/outbox'

/**
 * Creates and deletes a tournament's playoffs. Their matches are listed
 * with the rest. What they are called, and how a draw is settled in them,
 * is up to the tournament's sport.
 */
const props = defineProps<{
  tournament: { id: number; tournament_name: string; sport?: number }
  schedule: Schedule
  canManage: boolean
}>()

const sizes = computed(() =>
  playoffSizes(props.schedule).map(({ teams, from }) => ({
    value: teams,
    label:
      teams === 2 ? '2 equipos: solo la final' : `${teams} equipos: desde ${from.toLowerCase()}`,
  })),
)
const rules = computed(() => sportRules(props.tournament.sport))
/** "Liguilla" or "Postemporada". */
const title = computed(() => {
  const name = rules.value.playoffsName

  return name.charAt(0).toUpperCase() + name.slice(1)
})
const picked = ref<number | null>(null)
/** Until the user picks: as many as leave someone out, so the rounds before count for something. */
const size = computed({
  get: () => {
    const teams = teamsIn(props.schedule.fixtures).size

    return picked.value ?? sizes.value.filter(({ value }) => value < teams).at(-1)?.value ?? 2
  },
  set: (value) => {
    picked.value = value
  },
})

const isStarted = computed(() =>
  props.schedule.fixtures.some((fixture) => isPlayoff(fixture) && hasResult(fixture)),
)
const confirmingDelete = ref(false)

async function create(): Promise<void> {
  // A second tap before the first one shows.
  if (!hasPlayoffs(props.schedule)) {
    await enqueue(createPlayoffs(props.tournament, size.value))
  }
}

async function remove(): Promise<void> {
  confirmingDelete.value = false
  await enqueue(deletePlayoffs(props.tournament))
}
</script>

<template>
  <AppAlert v-if="schedule.creatingPlayoffs" tone="info">
    {{
      isOnline
        ? `Creando la ${rules.playoffsName}…`
        : `Sin señal: la ${rules.playoffsName} se creará en cuanto vuelva la conexión.`
    }}
  </AppAlert>
  <section v-else-if="canManage && !isStarted" class="card" aria-labelledby="playoffs-title">
    <h2 id="playoffs-title" class="card__title">{{ title }}</h2>
    <template v-if="hasPlayoffs(schedule)">
      <p class="muted">
        Elimínala para cambiar el número de equipos o corregir los resultados de las jornadas.
      </p>
      <AppButton
        v-if="!confirmingDelete"
        variant="secondary"
        block
        @click="confirmingDelete = true"
      >
        Eliminar {{ rules.playoffsName }}
      </AppButton>
      <div v-else class="confirm">
        <p>
          ¿Eliminar la {{ rules.playoffsName }}? Los partidos de las jornadas se quedan como están.
        </p>
        <div class="confirm__actions">
          <AppButton @click="remove">Sí, eliminar</AppButton>
          <AppButton variant="secondary" @click="confirmingDelete = false">Cancelar</AppButton>
        </div>
      </div>
    </template>
    <p v-else-if="!regularRoundsAreOver(schedule)" class="muted">
      Podrás crearla cuando todos los partidos tengan resultado.
    </p>
    <form v-else class="stack" novalidate @submit.prevent="create">
      <p>
        Pasan los primeros de la tabla y el mejor juega contra el último que pasó. Es un solo
        partido en casa del mejor ubicado y, si empatan,
        {{ rules.hasPenalties ? 'hay penales' : 'se juega tiempo extra hasta que alguien gane' }}.
      </p>
      <AppSelectField v-model="size" label="¿Cuántos equipos pasan?" :options="sizes" required />
      <p class="muted">
        Si varios equipos comparten un lugar en la tabla, Montana sortea su orden. Mientras haya
        {{ rules.playoffsName }} no podrás cambiar los resultados de las jornadas.
      </p>
      <AppButton type="submit" block>Crear {{ rules.playoffsName }}</AppButton>
    </form>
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
