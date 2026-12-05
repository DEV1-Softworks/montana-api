<script setup lang="ts">
import { RouterLink } from 'vue-router'
import type { Team } from '@/api/teams'
import { formatDate } from '@/lib/format'

/** A list of teams, each row opening the team's page. */
defineProps<{ teams: Team[] }>()

function foundedOn(date: string): string | null {
  const formatted = formatDate(date)

  return formatted ? `Fundado el ${formatted}` : null
}
</script>

<template>
  <ul class="list">
    <li v-for="team in teams" :key="team.id">
      <RouterLink :to="{ name: 'team', params: { id: team.id } }" class="list__link">
        <span class="team">
          <strong>{{ team.team_name }}</strong>
          <span v-if="foundedOn(team.foundation_date)" class="muted">
            {{ foundedOn(team.foundation_date) }}
          </span>
        </span>
      </RouterLink>
    </li>
  </ul>
</template>

<style scoped>
.team {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}
</style>
