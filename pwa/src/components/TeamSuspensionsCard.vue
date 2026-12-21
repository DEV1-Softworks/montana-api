<script setup lang="ts">
import { RouterLink } from 'vue-router'
import { suspensionInWords, type TeamSuspension } from '@/api/suspensions'
import { playerName } from '@/api/teams'
import type { CachedResource } from '@/lib/cache'

/**
 * The players of a team who have to miss its next match in a tournament
 * because of their cards, for its captain to know before it. With nobody
 * suspended, the card isn't there. Only for teams of a sport with cards.
 */
defineProps<{ suspensions: CachedResource<TeamSuspension[]> }>()

/** The tournament's lists, where everyone suspended in it is. */
function lists(suspension: TeamSuspension) {
  return {
    name: 'tournament-stats',
    params: { id: suspension.tournament.league_id, tournamentId: suspension.tournament.id },
  }
}
</script>

<template>
  <section
    v-if="(suspensions.data.value ?? []).length > 0"
    class="card"
    aria-labelledby="suspended-title"
  >
    <h2 id="suspended-title" class="card__title">Suspendidos</h2>
    <p class="muted">Se pierden el próximo partido del equipo en su torneo, por sus tarjetas.</p>
    <ul class="list">
      <li
        v-for="suspension in suspensions.data.value"
        :key="`${suspension.tournament.id}:${suspension.player.id}`"
        class="list__item suspension"
      >
        <strong class="suspension__name">{{ playerName({ user: suspension.player }) }}</strong>
        <span class="suspended-note">{{ suspensionInWords(suspension) }}</span>
        <RouterLink :to="lists(suspension)">{{ suspension.tournament.tournament_name }}</RouterLink>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.suspension {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-1);
}

.suspension__name {
  overflow-wrap: anywhere;
}
</style>
