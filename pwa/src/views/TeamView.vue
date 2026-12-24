<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import {
  cancelInvitation,
  fetchTeamInvitations,
  invitationsWithPendingChanges,
  teamInvitationsKey,
} from '@/api/invitations'
import { CURRENT_USER_KEY, fetchCurrentUser, lookUpUser, type PublicUser } from '@/api/profile'
import { branchName } from '@/api/branches'
import { sportName, sportRules } from '@/api/sports'
import { fetchTeamSuspensions, teamSuspensionsKey } from '@/api/suspensions'
import { fetchTeamFixtures, teamFixturesKey } from '@/api/teamFixtures'
import {
  dropPlayer,
  droppedPlayers,
  fetchMyTeams,
  fetchTeam,
  fetchTeamMembers,
  invitePlayer,
  leaveTeam,
  MY_TEAMS_KEY,
  playerName,
  rosterCacheKey,
  rosterWithPendingChanges,
  teamCacheKey,
  teamsWithPendingChanges,
  type TeamMember,
} from '@/api/teams'
import AppAlert from '@/components/AppAlert.vue'
import AppButton from '@/components/AppButton.vue'
import AppTextField from '@/components/AppTextField.vue'
import DataFreshness from '@/components/DataFreshness.vue'
import PendingInvitations from '@/components/PendingInvitations.vue'
import ResourceBlock from '@/components/ResourceBlock.vue'
import TeamCalendarCard from '@/components/TeamCalendarCard.vue'
import TeamFixturesCard from '@/components/TeamFixturesCard.vue'
import TeamSuspensionsCard from '@/components/TeamSuspensionsCard.vue'
import { useAccountResource } from '@/composables/useAccountResource'
import { isOnline } from '@/lib/connectivity'
import { errorMessage, firstFieldErrors } from '@/lib/errors'
import { formatDate } from '@/lib/format'
import { ApiError } from '@/lib/http'
import { enqueue, pendingEntries } from '@/lib/outbox'
import { useAuthStore } from '@/stores/auth'

const teamId = Number(useRoute().params.id)
const auth = useAuthStore()

const team = useAccountResource(teamCacheKey(teamId), (token) => fetchTeam(token, teamId))
const members = useAccountResource(rosterCacheKey(teamId), (token) =>
  fetchTeamMembers(token, teamId),
)
// Its matches in every tournament it is in: anyone signed in may see them.
const fixtures = useAccountResource(teamFixturesKey(teamId), (token) =>
  fetchTeamFixtures(token, teamId),
)
// The teams the user captains: only their captain may drop players.
const myTeams = useAccountResource(MY_TEAMS_KEY, fetchMyTeams)
// Who is signed in: a player on the team may leave it.
const me = useAccountResource(CURRENT_USER_KEY, fetchCurrentUser)

onMounted(() => {
  void team.load()
  void members.load()
  void fixtures.load()
  void myTeams.load()
  void me.load()
})

const myId = computed(() => me.data.value?.id)

const isCaptain = computed(() => myTeams.data.value?.some((mine) => mine.id === teamId) ?? false)

// Who the captain invited and hasn't answered. Only the captain is told.
const invitations = useAccountResource(teamInvitationsKey(teamId), (token) =>
  fetchTeamInvitations(token, teamId),
)

watch(
  isCaptain,
  (is) => {
    if (is) {
      void invitations.load()
    }
  },
  { immediate: true },
)

// The team with a change still waiting to be sent: null when it doesn't
// exist or is being deleted, and undefined while nothing is known.
const shownTeam = computed(() => {
  const saved = team.data.value

  return saved ? (teamsWithPendingChanges([saved], pendingEntries.value)[0] ?? null) : saved
})

// Its players who miss its next match for their cards. Only asked for in
// a sport that has cards: in any other nobody is ever suspended.
const suspensions = useAccountResource(teamSuspensionsKey(teamId), (token) =>
  fetchTeamSuspensions(token, teamId),
)
const hasCards = computed(
  () => Boolean(shownTeam.value) && sportRules(shownTeam.value?.sport).hasCards,
)

watch(
  hasCards,
  (has) => {
    if (has) {
      void suspensions.load()
    }
  },
  { immediate: true },
)

const collator = new Intl.Collator('es-MX', { sensitivity: 'base' })

// Players being dropped, and a captain adding themselves, show that way
// right away, signal or not, while the change waits in the outbox. Once the
// API accepts it the saved roster changes too (see updateSavedTeams). If it
// refuses, the player goes back to how they were and the app says why.
// Anyone else joins by accepting the captain's invitation.
const players = computed(() =>
  rosterWithPendingChanges(members.data.value ?? [], pendingEntries.value, teamId)
    .map((player) => ({ ...player, name: playerName(player.member) }))
    .sort((a, b) => collator.compare(a.name, b.name)),
)

const playerCount = computed(() =>
  players.value.length === 1 ? '1 jugador' : `${players.value.length} jugadores`,
)

function isListed(userId: number): boolean {
  return players.value.some(({ member }) => member.user_id === userId)
}

// Invitations being sent or taken back show that way right away too (see
// updateSavedInvitations).
const invited = computed(() =>
  isCaptain.value
    ? invitationsWithPendingChanges(invitations.data.value ?? [], pendingEntries.value, teamId)
        .map(({ invitation, pending }) => ({
          userId: invitation.user_id,
          name: playerName(invitation),
          pending,
          invitation,
        }))
        .sort((a, b) => collator.compare(a.name, b.name))
    : [],
)

function isInvited(userId: number): boolean {
  return invited.value.some((each) => each.userId === userId)
}

/** The player whose removal is waiting for the captain to confirm. */
const confirming = ref<number | null>(null)
type Change = 'dropped' | 'invited' | 'joined' | 'uninvited'
const lastChange = ref<{ what: Change; member: TeamMember } | null>(null)

// Said only while the lists show the change: if the API refuses it, the
// app explains why instead.
function noticeFor(...kinds: Change[]): string {
  const change = lastChange.value

  if (!change || !kinds.includes(change.what)) {
    return ''
  }

  const { what, member } = change
  const name = playerName(member)

  if (what === 'dropped') {
    return isListed(member.user_id) ? '' : `Quitaste a ${name} del equipo.`
  }

  if (what === 'joined') {
    return isListed(member.user_id) ? 'Ya juegas en el equipo.' : ''
  }

  if (what === 'uninvited') {
    return isInvited(member.user_id) ? '' : `Cancelaste la invitación de ${name}.`
  }

  return isInvited(member.user_id) ? `Invitaste a ${name}. Se unirá al equipo cuando acepte.` : ''
}

const dropNotice = computed(() => noticeFor('dropped', 'uninvited'))
// Shown by the search, where the captain is looking.
const addNotice = computed(() => noticeFor('invited', 'joined'))

async function drop(member: TeamMember): Promise<void> {
  confirming.value = null
  lastChange.value = { what: 'dropped', member }
  await enqueue(dropPlayer(teamId, member, teamName.value))
}

async function uninvite(userId: number): Promise<void> {
  const invitation = invited.value.find((each) => each.userId === userId)?.invitation

  if (!invitation) {
    return
  }

  lastChange.value = { what: 'uninvited', member: invitation }
  await enqueue(cancelInvitation(teamId, invitation, teamName.value))
}

// Inviting a player: the captain finds them by the email they signed up
// with. Looking them up needs a connection; inviting them, once found,
// goes through the outbox like any change. They join when they accept.
const email = ref('')
const emailError = ref('')
const searchError = ref('')
const searching = ref(false)
const found = shallowRef<PublicUser | null>(null)
const foundName = computed(() => (found.value ? playerName({ user: found.value }) : ''))

/** The captain found themselves: they join at once, with nobody to ask. */
const foundSelf = computed(() => found.value !== null && found.value.id === myId.value)

/** Clear the last search, and what was said about the last player invited. */
function forgetSearch(): void {
  found.value = null
  emailError.value = ''
  searchError.value = ''

  if (lastChange.value?.what === 'invited' || lastChange.value?.what === 'joined') {
    lastChange.value = null
  }
}

async function search(): Promise<void> {
  if (searching.value) {
    return
  }

  email.value = email.value.trim()
  forgetSearch()

  // Catch obvious mistakes before spending a round trip on a slow connection.
  if (!email.value.includes('@')) {
    emailError.value = 'Escribe el correo del jugador.'

    return
  }

  searching.value = true

  try {
    found.value = await lookUpUser(auth.token ?? '', email.value)

    if (!found.value) {
      searchError.value =
        'No encontramos a nadie con ese correo. Revisa que sea el mismo con el que se registró en Montana.'
    }
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      await auth.expireSession()
    } else if (error instanceof ApiError && error.status === 400) {
      emailError.value = firstFieldErrors(error).email ?? errorMessage(error)
    } else {
      searchError.value = errorMessage(error)
    }
  } finally {
    searching.value = false
  }
}

async function invite(user: PublicUser): Promise<void> {
  const self = user.id === myId.value

  found.value = null
  email.value = ''
  lastChange.value = {
    what: self ? 'joined' : 'invited',
    member: { team_id: teamId, user_id: user.id, user },
  }
  await enqueue(invitePlayer(teamId, user, teamName.value, self))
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
const teamName = computed(() => shownTeam.value?.team_name)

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
      <header v-if="shownTeam" class="intro">
        <h1 class="page__title">{{ shownTeam.team_name }}</h1>
        <p v-if="shownTeam.pending" class="muted">Por enviar</p>
        <p v-if="sportName(shownTeam.sport)" class="muted">{{ sportName(shownTeam.sport) }}</p>
        <p v-if="branchName(shownTeam.branch)" class="muted">{{ branchName(shownTeam.branch) }}</p>
        <p v-if="formatDate(shownTeam.foundation_date)" class="muted">
          Fundado el {{ formatDate(shownTeam.foundation_date) }}
        </p>
        <div v-if="isCaptain">
          <AppButton :to="{ name: 'team-edit', params: { id: teamId } }" variant="secondary">
            Editar equipo
          </AppButton>
        </div>
      </header>
      <p v-else class="muted">No encontramos este equipo.</p>
    </ResourceBlock>

    <DataFreshness
      :resources="[
        team,
        members,
        fixtures,
        myTeams,
        me,
        ...(hasCards ? [suspensions] : []),
        ...(isCaptain ? [invitations] : []),
      ]"
    />

    <TeamFixturesCard v-if="shownTeam !== null" :team-id="teamId" :fixtures="fixtures" />
    <TeamSuspensionsCard v-if="hasCards" :suspensions="suspensions" />
    <!-- For the team's own people: nobody else is told its address. -->
    <TeamCalendarCard
      v-if="shownTeam && !hasLeft && (isCaptain || onRoster)"
      :team="shownTeam"
      :is-captain="isCaptain"
    />

    <section v-if="shownTeam !== null" class="card" aria-labelledby="players-title">
      <h2 id="players-title" class="card__title">Jugadores</h2>
      <template v-if="hasLeft">
        <AppAlert tone="success">
          {{ teamName ? `Saliste de ${teamName}.` : 'Saliste del equipo.' }}
          Ya no verás a sus jugadores.
        </AppAlert>
        <RouterLink :to="{ name: 'home' }">Volver al inicio</RouterLink>
      </template>
      <AppAlert v-else-if="dropNotice" tone="success">{{ dropNotice }}</AppAlert>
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
            <li
              v-for="{ member, name, pending } in players"
              :key="member.user_id"
              class="list__item"
            >
              <div class="player">
                <span class="player__who">
                  <span class="player__name">{{ name }}</span>
                  <span v-if="pending" class="muted player__pending">Por enviar</span>
                </span>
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
      </ResourceBlock>
      <!-- Outside the block above: a team without players still has invitations to show. -->
      <PendingInvitations
        v-if="!hasLeft && invited.length > 0"
        :invitations="invited"
        @cancel="uninvite"
      />
      <div v-if="!hasLeft && canLeave" class="leave">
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
            ¿Salir {{ teamName ? `de ${teamName}` : 'del equipo' }}? Ya no verás a sus jugadores, y
            solo el capitán podrá volver a invitarte.
          </p>
          <div class="confirm__actions">
            <AppButton @click="leave">Sí, salir</AppButton>
            <AppButton variant="secondary" @click="confirmingLeave = false">Cancelar</AppButton>
          </div>
        </div>
      </div>
    </section>

    <section
      v-if="isCaptain && !hasLeft && shownTeam !== null"
      class="card"
      aria-labelledby="add-title"
    >
      <h2 id="add-title" class="card__title">Invitar jugador</h2>
      <AppAlert v-if="addNotice" tone="success">{{ addNotice }}</AppAlert>
      <AppAlert v-if="!isOnline" tone="info"> Necesitas conexión para buscar jugadores. </AppAlert>
      <form class="stack" novalidate @submit.prevent="search">
        <AppTextField
          v-model="email"
          label="Correo del jugador"
          type="email"
          inputmode="email"
          hint="El mismo con el que se registró en Montana."
          required
          :error="emailError"
          @update:model-value="forgetSearch"
        />
        <AppAlert v-if="searchError" tone="error">{{ searchError }}</AppAlert>
        <AppButton type="submit" block :loading="searching">
          {{ searching ? 'Buscando…' : 'Buscar' }}
        </AppButton>
      </form>
      <template v-if="found">
        <AppAlert v-if="isListed(found.id)" tone="info">
          {{ foundSelf ? 'Ya juegas en el equipo.' : `${foundName} ya está en el equipo.` }}
        </AppAlert>
        <AppAlert v-else-if="isInvited(found.id)" tone="info">
          {{ foundName }} ya tiene una invitación sin responder.
        </AppAlert>
        <div v-else-if="foundSelf" class="confirm">
          <p>
            Es tu propio correo. ¿Jugar tú también
            {{ teamName ? `en ${teamName}` : 'en el equipo' }}?
          </p>
          <div class="confirm__actions">
            <AppButton @click="invite(found)">Sí, jugar</AppButton>
            <AppButton variant="secondary" @click="found = null">Cancelar</AppButton>
          </div>
        </div>
        <div v-else class="confirm">
          <p>
            ¿Invitar a {{ foundName }} {{ teamName ? `a ${teamName}` : 'al equipo' }}? Se unirá
            cuando acepte.
          </p>
          <div class="confirm__actions">
            <AppButton @click="invite(found)">Sí, invitar</AppButton>
            <AppButton variant="secondary" @click="found = null">Cancelar</AppButton>
          </div>
        </div>
      </template>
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

.player__who {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.player__pending {
  font-size: var(--font-size-sm);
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
