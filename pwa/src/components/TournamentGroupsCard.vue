<script setup lang="ts">
import { computed, ref } from 'vue'
import { teamsByGroup } from '@/api/groups'
import type { ListedTeam } from '@/api/teams'
import { drawGroups, moveTeamToGroup, rememberDraw } from '@/api/tournamentTeams'
import { isOnline } from '@/lib/connectivity'
import { errorMessage } from '@/lib/errors'
import { ApiError } from '@/lib/http'
import { enqueue } from '@/lib/outbox'
import { useAuthStore } from '@/stores/auth'
import AppAlert from './AppAlert.vue'
import AppButton from './AppButton.vue'

/**
 * The groups of a tournament that has more than one, with the teams of
 * each. The league's responsible user has the app draw them, straight at
 * the API since only it draws, and moves any team to another group, which
 * goes through the outbox like any change. Both only while the tournament
 * has no matches: those are made from the groups.
 */
const props = defineProps<{
  tournament: { id: number; tournament_name: string; group_count: number }
  /** The tournament's teams, with the changes waiting to be sent. */
  teams: ListedTeam[]
  /** The signed-in user may draw and move: it is theirs, and has no matches. */
  canChange: boolean
}>()

const auth = useAuthStore()

const laidOut = computed(() => teamsByGroup(props.teams, props.tournament.group_count))
/** A team is being added or moved, and the API doesn't know yet: a draw now could be undone by it. */
const hasPending = computed(() => props.teams.some((team) => team.pending))
const isDrawn = computed(() => laidOut.value.groups.some((group) => group.teams.length > 0))

const drawing = ref(false)
const confirming = ref(false)
const notice = ref<{ tone: 'success' | 'error'; text: string } | null>(null)

function count(teams: unknown[]): string {
  return teams.length === 1 ? '1 equipo' : `${teams.length} equipos`
}

async function draw(): Promise<void> {
  if (drawing.value) {
    return
  }

  drawing.value = true
  confirming.value = false
  notice.value = null

  try {
    await rememberDraw(props.tournament.id, await drawGroups(auth.token ?? '', props.tournament.id))
    notice.value = {
      tone: 'success',
      text: 'Grupos sorteados. Puedes mover equipos si hace falta.',
    }
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      await auth.expireSession()
    } else {
      notice.value = { tone: 'error', text: errorMessage(error) }
    }
  } finally {
    drawing.value = false
  }
}

async function move(team: ListedTeam, event: Event): Promise<void> {
  const group = Number((event.target as HTMLSelectElement).value)

  if (!Number.isInteger(group) || group < 1 || group === team.group_number) {
    return
  }

  notice.value = null
  await enqueue(moveTeamToGroup(props.tournament, team, group))
}
</script>

<template>
  <section class="card" aria-labelledby="groups-title">
    <h2 id="groups-title" class="card__title">Grupos</h2>
    <p class="muted">Cada equipo juega contra los de su grupo.</p>
    <AppAlert v-if="notice" :tone="notice.tone">{{ notice.text }}</AppAlert>

    <template v-if="canChange && teams.length > 0">
      <AppAlert v-if="!isOnline" tone="info">Necesitas conexión para sortear los grupos.</AppAlert>
      <p v-else-if="hasPending" class="muted">
        Hay cambios por enviar. Podrás sortear en cuanto se envíen.
      </p>
      <AppButton
        v-if="!confirming"
        variant="secondary"
        block
        :loading="drawing"
        :disabled="!isOnline || hasPending"
        @click="isDrawn ? (confirming = true) : draw()"
      >
        {{ isDrawn ? 'Sortear de nuevo' : 'Sortear grupos' }}
      </AppButton>
      <div v-else class="confirm">
        <p>¿Sortear de nuevo? Todos los equipos se reparten otra vez al azar.</p>
        <div class="confirm__actions">
          <AppButton @click="draw">Sí, sortear</AppButton>
          <AppButton variant="secondary" @click="confirming = false">Cancelar</AppButton>
        </div>
      </div>
    </template>

    <section
      v-for="group in laidOut.groups"
      :key="group.number"
      class="group"
      :aria-labelledby="`group-${group.number}`"
    >
      <h3 :id="`group-${group.number}`" class="group__name">
        {{ group.name }} <span class="muted group__count">{{ count(group.teams) }}</span>
      </h3>
      <ul v-if="group.teams.length > 0" class="list">
        <li v-for="team in group.teams" :key="team.id" class="list__item team">
          <span class="team__who">
            <span>{{ team.team_name }}</span>
            <span v-if="team.pending" class="muted team__note">Por enviar</span>
          </span>
          <select
            v-if="canChange"
            class="field__input team__group"
            :aria-label="`Grupo de ${team.team_name}`"
            :value="group.number"
            @change="move(team, $event)"
          >
            <option v-for="other in laidOut.groups" :key="other.number" :value="other.number">
              {{ other.name }}
            </option>
          </select>
        </li>
      </ul>
    </section>

    <section v-if="laidOut.unplaced.length > 0" class="group" aria-labelledby="group-none">
      <h3 id="group-none" class="group__name">
        Sin grupo <span class="muted group__count">{{ count(laidOut.unplaced) }}</span>
      </h3>
      <ul class="list">
        <li v-for="team in laidOut.unplaced" :key="team.id" class="list__item team">
          <span class="team__who">
            <span>{{ team.team_name }}</span>
            <span v-if="team.pending" class="muted team__note">Por enviar</span>
          </span>
          <select
            v-if="canChange"
            class="field__input team__group"
            :aria-label="`Grupo de ${team.team_name}`"
            value=""
            @change="move(team, $event)"
          >
            <option value="" disabled>Sin grupo</option>
            <option v-for="other in laidOut.groups" :key="other.number" :value="other.number">
              {{ other.name }}
            </option>
          </select>
        </li>
      </ul>
      <p class="muted">
        Al crear los partidos, Montana sortea a los equipos sin grupo entre los grupos con menos
        equipos.
      </p>
    </section>

    <p v-if="teams.length === 0" class="muted">
      Agrega equipos al torneo para repartirlos en sus {{ tournament.group_count }} grupos.
    </p>
  </section>
</template>

<style scoped>
.group {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.group__name {
  font-size: var(--font-size-md);
}

.group__count {
  font-size: var(--font-size-sm);
  font-weight: 400;
}

.team {
  display: flex;
  /* A list's rows stack what they hold: this one sets it side by side. */
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
}

.team__who {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
  overflow-wrap: anywhere;
}

.team__note {
  font-size: var(--font-size-sm);
}

.team__group {
  flex: none;
  width: auto;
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
