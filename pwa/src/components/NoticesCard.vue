<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { fixtureName, matchName, pendingFixtureChanges, whenAndWhere } from '@/api/fixtures'
import { markMoveSeen, moveNotices, readSeenMoves, type MoveNotice } from '@/api/movedFixtures'
import {
  isOwnSuspension,
  markSuspensionSeen,
  matchesToMissInWords,
  pendingSuspensionChanges,
  readSeenSuspensions,
  suspensionInWords,
  suspensionKey,
  suspensionNotices,
  type MySuspension,
} from '@/api/suspensions'
import type { TeamFixture } from '@/api/teamFixtures'
import { playerName } from '@/api/teams'
import type { CachedResource } from '@/lib/cache'
import { pendingEntries } from '@/lib/outbox'
import AppButton from './AppButton.vue'

/**
 * What the user has to find out as soon as they open the app: the matches
 * they have to miss because of their cards, the ones the players of the
 * teams they captain do, and the matches of their teams that were moved or
 * postponed. Each stays until they say they saw it, on this device. With
 * nothing to tell, the card isn't there.
 */
const props = defineProps<{
  fixtures: CachedResource<TeamFixture[]>
  suspensions: CachedResource<MySuspension[]>
}>()

/** Null until read from the device, so a notice already seen never flashes. */
const seen = ref<string[] | null>(null)
const seenSuspensions = ref<string[] | null>(null)

onMounted(async () => {
  ;[seen.value, seenSuspensions.value] = await Promise.all([readSeenMoves(), readSeenSuspensions()])
})

const notices = computed(() =>
  seen.value === null ? [] : moveNotices(props.fixtures.data.value ?? [], seen.value),
)

const unseenSuspensions = computed(() =>
  seenSuspensions.value === null
    ? []
    : suspensionNotices(props.suspensions.data.value ?? [], seenSuspensions.value),
)
/** The user's own. */
const suspended = computed(() => unseenSuspensions.value.filter(isOwnSuspension))
/** Those of the players of the teams they captain: who they can't field. */
const suspendedPlayers = computed(() =>
  unseenSuspensions.value.filter((suspension) => !isOwnSuspension(suspension)),
)

async function dismiss(notice: MoveNotice): Promise<void> {
  seen.value = await markMoveSeen(notice.key, props.fixtures.data.value ?? [])
}

async function dismissSuspension(suspension: MySuspension): Promise<void> {
  seenSuspensions.value = await markSuspensionSeen(
    suspensionKey(suspension),
    props.suspensions.data.value ?? [],
  )
}

// Only the API says which matches moved. When the user's own changes to
// matches are sent, it is asked again.
const waiting = computed(() => pendingFixtureChanges(pendingEntries.value))

watch(waiting, (now, before) => {
  if (now < before) {
    void props.fixtures.refresh()
  }
})

// And only the API works the suspensions out: it is asked again when the
// cards or results the user noted are sent.
const waitingCards = computed(() => pendingSuspensionChanges(pendingEntries.value))

watch(waitingCards, (now, before) => {
  if (now < before) {
    void props.suspensions.refresh()
  }
})

/** The tournament's schedule, where the match is listed with the rest of its round. */
function schedule(fixture: TeamFixture) {
  return {
    name: 'fixtures',
    params: { id: fixture.tournament.league_id, tournamentId: fixture.tournament.id },
  }
}

/** Who a captain is told of: a copy without the player says "Jugador". */
function nameOf(suspension: MySuspension): string {
  return suspension.player ? playerName({ user: suspension.player }) : 'Jugador'
}

/** The tournament's lists, where its rule and everyone suspended in it are. */
function lists(suspension: MySuspension) {
  return {
    name: 'tournament-stats',
    params: { id: suspension.tournament.league_id, tournamentId: suspension.tournament.id },
  }
}
</script>

<template>
  <section
    v-if="suspended.length + suspendedPlayers.length + notices.length > 0"
    class="card"
    aria-labelledby="notices-title"
  >
    <h2 id="notices-title" class="card__title">Avisos</h2>
    <template v-if="suspended.length > 0">
      <p class="muted">
        {{
          suspended.length === 1
            ? 'Tienes una suspensión por tus tarjetas.'
            : 'Tienes suspensiones por tus tarjetas.'
        }}
      </p>
      <ul class="list">
        <li
          v-for="suspension in suspended"
          :key="suspensionKey(suspension)"
          class="list__item notice"
        >
          <strong class="notice__teams">{{ suspension.team.team_name }}</strong>
          <span class="suspended-note">Suspensión: {{ suspensionInWords(suspension) }}</span>
          <span>{{ matchesToMissInWords(suspension) }}</span>
          <RouterLink :to="lists(suspension)">
            {{ suspension.tournament.tournament_name }}
          </RouterLink>
          <AppButton
            variant="secondary"
            :aria-label="`Entendido: suspensión con ${suspension.team.team_name} en ${suspension.tournament.tournament_name}`"
            @click="dismissSuspension(suspension)"
          >
            Entendido
          </AppButton>
        </li>
      </ul>
    </template>
    <template v-if="suspendedPlayers.length > 0">
      <p class="muted">
        {{
          suspendedPlayers.length === 1
            ? 'Hay una suspensión en los equipos que capitaneas.'
            : 'Hay suspensiones en los equipos que capitaneas.'
        }}
      </p>
      <ul class="list">
        <li
          v-for="suspension in suspendedPlayers"
          :key="suspensionKey(suspension)"
          class="list__item notice"
        >
          <strong class="notice__teams">{{ nameOf(suspension) }}</strong>
          <span class="suspended-note">Suspensión: {{ suspensionInWords(suspension) }}</span>
          <span>{{ matchesToMissInWords(suspension) }}</span>
          <RouterLink :to="lists(suspension)">
            {{ suspension.tournament.tournament_name }}
          </RouterLink>
          <AppButton
            variant="secondary"
            :aria-label="`Entendido: suspensión de ${nameOf(suspension)} con ${suspension.team.team_name} en ${suspension.tournament.tournament_name}`"
            @click="dismissSuspension(suspension)"
          >
            Entendido
          </AppButton>
        </li>
      </ul>
    </template>
    <template v-if="notices.length > 0">
      <p class="muted">
        {{
          notices.length === 1
            ? 'Un partido de tus equipos cambió.'
            : 'Partidos de tus equipos que cambiaron.'
        }}
      </p>
      <ul class="list">
        <li v-for="notice in notices" :key="notice.key" class="list__item notice">
          <strong class="notice__teams">{{ fixtureName(notice.fixture) }}</strong>
          <span class="moved-note">{{ notice.move.summary }}</span>
          <span>Ahora: {{ whenAndWhere(notice.fixture) }}</span>
          <span class="muted">Antes: {{ notice.move.before }}</span>
          <RouterLink :to="schedule(notice.fixture)">
            {{ matchName(notice.fixture) }} · {{ notice.fixture.tournament.tournament_name }}
          </RouterLink>
          <AppButton
            variant="secondary"
            :aria-label="`Entendido: ${fixtureName(notice.fixture)}`"
            @click="dismiss(notice)"
          >
            Entendido
          </AppButton>
        </li>
      </ul>
    </template>
  </section>
</template>

<style scoped>
.notice {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-1);
}

.notice__teams {
  overflow-wrap: anywhere;
}
</style>
