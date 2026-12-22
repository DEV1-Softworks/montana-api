<script setup lang="ts">
import { suspensionInWords, type ListedSuspension } from '@/api/suspensions'
import { playerName } from '@/api/teams'

/**
 * The players who miss their team's next match in a tournament, each with
 * their team, how many matches and why. Only ever of a sport with cards.
 */
defineProps<{ suspended: ListedSuspension[] }>()
</script>

<template>
  <ul class="list">
    <li
      v-for="(row, index) in suspended"
      :key="`${row.team.id}:${index}`"
      class="list__item suspended"
    >
      <strong class="suspended__name">{{ playerName({ user: row.player }) }}</strong>
      <span class="muted">{{ row.team.team_name }}</span>
      <span class="suspended-note">{{ suspensionInWords(row) }}</span>
    </li>
  </ul>
</template>

<style scoped>
.suspended {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-1);
}

.suspended__name {
  overflow-wrap: anywhere;
}
</style>
