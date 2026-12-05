<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { CURRENT_USER_KEY, fetchCurrentUser } from '@/api/profile'
import {
  dropPlayer,
  droppedPlayers,
  fetchMyTeams,
  fetchTeam,
  fetchTeamMembers,
  leaveTeam,
  playerName,
  rosterCacheKey,
  type TeamMember,
} from '@/api/teams'
import AppAlert from '@/components/AppAlert.vue'
import AppButton from '@/components/AppButton.vue'
import DataFreshness from '@/components/DataFreshness.vue'
import ResourceBlock from '@/components/ResourceBlock.vue'
import { useAccountResource } from '@/composables/useAccountResource'
import { formatDate } from '@/lib/format'
import { enqueue, pendingEntries } from '@/lib/outbox'

const teamId = Number(useRoute().params.id)

const team = useAccountResource(`team:${teamId}`, (token) => fetchTeam(token, teamId))
const members = useAccountResource(rosterCacheKey(teamId), (token) =>
  fetchTeamMembers(token, teamId),
)
// The teams the user captains: only their captain may drop players.
const myTeams = useAccountResource('teams', fetchMyTeams)
// Who is signed in: a player on the team may leave it.
const me = useAccountResource(CURRENT_USER_KEY, fetchCurrentUser)

onMounted(() => {
  void team.load()
  void members.load()
  void myTeams.load()
  void me.load()
})

const myId = computed(() => me.data.value?.id)

const isCaptain = computed(() => myTeams.data.value?.some((mine) => mine.id === teamId) ?? false)

const collator = new Intl.Collator('es-MX', { sensitivity: 'base' })

// Players being dropped are hidden right away, signal or not, while the
// change waits in the outbox. Once the API accepts it they leave the saved
// roster too (see forgetDroppedPlayer). If it refuses, they show again and
// the app says why.
const players = computed(() => {
  const leaving = droppedPlayers(pendingEntries.value, teamId)

  return (members.data.value ?? [])
    .filter((member) => !leaving.has(member.user_id))
    .map((member) => ({ member, name: playerName(member) }))
    .sort((a, b) => collator.compare(a.name, b.name))
})

const playerCount = computed(() =>
  players.value.length === 1 ? '1 jugador' : `${players.value.length} jugadores`,
)

/** The player whose removal is waiting for the captain to confirm. */
const confirming = ref<number | null>(null)
const lastDropped = ref<TeamMember | null>(null)

// Said only while the player is off the list: if the API refuses the
// change they come back, and the app explains why instead.
const notice = computed(() => {
  const dropped = lastDropped.value

  if (!dropped || players.value.some(({ member }) => member.user_id === dropped.user_id)) {
    return ''
  }

  return `Quitaste a ${playerName(dropped)} del equipo.`
})

async function drop(member: TeamMember): Promise<void> {
  confirming.value = null
  lastDropped.value = member
  await enqueue(dropPlayer(teamId, member, team.data.value?.team_name))
}

/** The user plays on this team, by the saved roster. */
const onRoster = computed(() =>
  (members.data.value ?? []).some((member) => member.user_id === myId.value),
)
/** The user's leaving is waiting in the outbox to be sent. */
const leaving = computed(
  () => myId.value !== undefined && droppedPlayers(pendingEntries.value, teamId).has(myId.value),
)
const leftDuringVisit = ref(false)
// Left: while the change waits to be sent, and once the API took the user
// off the roster. If the API refuses it they are still on the roster, and
// the app explains why instead.
const hasLeft = computed(() => leaving.value || (leftDuringVisit.value && !onRoster.value))
const canLeave = computed(() => onRoster.value && !leaving.value)
const confirmingLeave = ref(false)
const teamName = computed(() => team.data.value?.team_name)

async function leave(): Promise<void> {
  if (myId.value === undefined) {
    return
  }

  confirmingLeave.value = false
  leftDuringVisit.value = true
  await enqueue(leaveTeam(teamId, myId.value, teamName.value))
}
</script>

<template>
  <section class="page">
    <RouterLink :to="{ name: 'home' }" class="back-link">‹ Inicio</RouterLink>

    <ResourceBlock
      :resource="team"
      loading-text="Cargando el equipo…"
      empty-text="No encontramos este equipo."
    >
      <template #default="{ data }">
        <header v-if="data" class="intro">
          <h1 class="page__title">{{ data.team_name }}</h1>
          <p v-if="formatDate(data.foundation_date)" class="muted">
            Fundado el {{ formatDate(data.foundation_date) }}
          </p>
        </header>
        <p v-else class="muted">No encontramos este equipo.</p>
      </template>
    </ResourceBlock>

    <DataFreshness :resources="[team, members, myTeams, me]" />

    <section class="card" aria-labelledby="players-title">
      <h2 id="players-title" class="card__title">Jugadores</h2>
      <template v-if="hasLeft">
        <AppAlert tone="success">
          {{ teamName ? `Saliste de ${teamName}.` : 'Saliste del equipo.' }}
          Ya no verás a sus jugadores.
        </AppAlert>
        <RouterLink :to="{ name: 'home' }">Volver al inicio</RouterLink>
      </template>
      <AppAlert v-else-if="notice" tone="success">{{ notice }}</AppAlert>
      <ResourceBlock
        v-if="!hasLeft"
        :resource="members"
        loading-text="Cargando los jugadores…"
        empty-text="Este equipo todavía no tiene jugadores."
      >
        <p v-if="players.length === 0" class="muted">Este equipo todavía no tiene jugadores.</p>
        <template v-else>
          <p class="muted">{{ playerCount }}</p>
          <ul class="list">
            <li v-for="{ member, name } in players" :key="member.id" class="list__item">
              <div class="player">
                <span>{{ name }}</span>
                <AppButton
                  v-if="isCaptain && member.user_id !== myId && confirming !== member.user_id"
                  variant="secondary"
                  :aria-label="`Quitar a ${name}`"
                  @click="confirming = member.user_id"
                >
                  Quitar
                </AppButton>
              </div>
              <div v-if="confirming === member.user_id" class="confirm">
                <p>¿Quitar a {{ name }} del equipo?</p>
                <div class="confirm__actions">
                  <AppButton @click="drop(member)">Sí, quitar</AppButton>
                  <AppButton variant="secondary" @click="confirming = null">Cancelar</AppButton>
                </div>
              </div>
            </li>
          </ul>
        </template>
        <div v-if="canLeave" class="leave">
          <AppButton
            v-if="!confirmingLeave"
            variant="secondary"
            block
            @click="confirmingLeave = true"
          >
            Salir del equipo
          </AppButton>
          <div v-else class="confirm">
            <p>
              ¿Salir {{ teamName ? `de ${teamName}` : 'del equipo' }}? Ya no verás a sus jugadores,
              y solo el capitán podrá volver a agregarte.
            </p>
            <div class="confirm__actions">
              <AppButton @click="leave">Sí, salir</AppButton>
              <AppButton variant="secondary" @click="confirmingLeave = false">Cancelar</AppButton>
            </div>
          </div>
        </div>
      </ResourceBlock>
    </section>
  </section>
</template>

<style scoped>
.intro {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.player {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
}

.leave {
  padding-top: var(--space-3);
  border-top: 1px solid var(--color-border);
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
