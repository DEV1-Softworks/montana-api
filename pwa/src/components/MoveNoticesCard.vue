<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { fixtureName, matchName, pendingFixtureChanges, whenAndWhere } from '@/api/fixtures'
import { markMoveSeen, moveNotices, readSeenMoves, type MoveNotice } from '@/api/movedFixtures'
import type { TeamFixture } from '@/api/teamFixtures'
import type { CachedResource } from '@/lib/cache'
import { pendingEntries } from '@/lib/outbox'
import AppButton from './AppButton.vue'

/**
 * The matches of the user's teams that were moved or postponed, for them to
 * find out as soon as they open the app. Each stays until they say they saw it, on
 * this device. With nothing to tell, the card isn't there.
 */
const props = defineProps<{ fixtures: CachedResource<TeamFixture[]> }>()

/** Null until read from the device, so a notice already seen never flashes. */
const seen = ref<string[] | null>(null)

onMounted(async () => {
  seen.value = await readSeenMoves()
})

const notices = computed(() =>
  seen.value === null ? [] : moveNotices(props.fixtures.data.value ?? [], seen.value),
)

async function dismiss(notice: MoveNotice): Promise<void> {
  seen.value = await markMoveSeen(notice.key, props.fixtures.data.value ?? [])
}

// Only the API says which matches moved. When the user's own changes to
// matches are sent, it is asked again.
const waiting = computed(() => pendingFixtureChanges(pendingEntries.value))

watch(waiting, (now, before) => {
  if (now < before) {
    void props.fixtures.refresh()
  }
})

/** The tournament's schedule, where the match is listed with the rest of its round. */
function schedule(fixture: TeamFixture) {
  return {
    name: 'fixtures',
    params: { id: fixture.tournament.league_id, tournamentId: fixture.tournament.id },
  }
}
</script>

<template>
  <section v-if="notices.length > 0" class="card" aria-labelledby="notices-title">
    <h2 id="notices-title" class="card__title">Avisos</h2>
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
