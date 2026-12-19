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
 * with the rest. Whoever makes them chooses how many teams go on, whether
 * each tie is one match or two, and whether there is a match for third
 * place. What they are called, and how a tie that is level is settled, is
 * up to the tournament's sport.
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

/** How each tie is played, as the form lists it. */
const ONE_MATCH = 1
const TWO_LEGS = 2
const TWO_LEGS_AND_FINAL = 3

const pickedTies = ref(ONE_MATCH)
/** With only a final there are no ties before it to play twice. */
const tieOptions = computed(() =>
  size.value === 2
    ? [
        { value: ONE_MATCH, label: 'Un solo partido' },
        { value: TWO_LEGS_AND_FINAL, label: 'Ida y vuelta' },
      ]
    : [
        { value: ONE_MATCH, label: 'Un solo partido' },
        { value: TWO_LEGS, label: 'Ida y vuelta, menos la final' },
        { value: TWO_LEGS_AND_FINAL, label: 'Ida y vuelta, con la final' },
      ],
)
const ties = computed({
  get: () => (size.value === 2 && pickedTies.value === TWO_LEGS ? ONE_MATCH : pickedTies.value),
  set: (value: number | null) => {
    pickedTies.value = value ?? ONE_MATCH
  },
})

const NO = 0
const YES = 1
const YES_OR_NO = [
  { value: NO, label: 'No' },
  { value: YES, label: 'Sí' },
]
const pickedThirdPlace = ref<number | null>(NO)
/** It is between the teams that lose the semifinals. */
const hasSemifinals = computed(() => size.value > 2)

/** How a tie that is level is settled, in a sentence. */
const tiebreak = computed(() =>
  rules.value.hasPenalties ? 'hay penales' : 'se juega tiempo extra hasta que alguien gane',
)
const explanation = computed(() => {
  if (ties.value === ONE_MATCH) {
    return `Cada serie es un solo partido en casa del mejor ubicado y, si empatan, ${tiebreak.value}.`
  }

  const twoLegs = `la vuelta es en casa del mejor ubicado y gana quien anote más ${rules.value.scoreName} entre los dos partidos. Si empatan en el global, ${tiebreak.value}.`

  return ties.value === TWO_LEGS
    ? `Cada serie antes de la final es a ida y vuelta: ${twoLegs} La final es un solo partido.`
    : `Cada serie es a ida y vuelta: ${twoLegs}`
})

const isStarted = computed(() =>
  props.schedule.fixtures.some((fixture) => isPlayoff(fixture) && hasResult(fixture)),
)
const confirmingDelete = ref(false)

async function create(): Promise<void> {
  // A second tap before the first one shows.
  if (!hasPlayoffs(props.schedule)) {
    await enqueue(
      createPlayoffs(props.tournament, {
        teams: size.value,
        legs: ties.value === ONE_MATCH ? 1 : 2,
        finalLegs: ties.value === TWO_LEGS_AND_FINAL ? 2 : 1,
        thirdPlace: hasSemifinals.value && pickedThirdPlace.value === YES,
      }),
    )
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
        Elimínala para cambiar cuántos equipos pasan o cómo se juega, o para corregir los resultados
        de las jornadas.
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
      <p>Pasan los primeros de la tabla y el mejor juega contra el último que pasó.</p>
      <AppSelectField v-model="size" label="¿Cuántos equipos pasan?" :options="sizes" required />
      <AppSelectField
        v-model="ties"
        label="¿Cómo se juega cada serie?"
        :options="tieOptions"
        :hint="explanation"
        required
      />
      <AppSelectField
        v-if="hasSemifinals"
        v-model="pickedThirdPlace"
        label="¿Hay partido por el tercer lugar?"
        :options="YES_OR_NO"
        hint="Lo juegan los equipos que pierden las semifinales, el día de la final."
        required
      />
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
