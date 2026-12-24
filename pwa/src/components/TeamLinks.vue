<script setup lang="ts">
import { RouterLink } from 'vue-router'
import { branchName } from '@/api/branches'
import { sportName } from '@/api/sports'
import type { ListedTeam, TeamBeingCreated } from '@/api/teams'
import { formatDate } from '@/lib/format'

/**
 * A list of teams, each row opening the team's page; a changed team is
 * marked until the API has the change. Teams still waiting to be created
 * follow, marked too: they have no page until the API creates them.
 */
withDefaults(defineProps<{ teams: ListedTeam[]; pending?: TeamBeingCreated[] }>(), {
  pending: () => [],
})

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
          <span v-if="sportName(team.sport)" class="muted">{{ sportName(team.sport) }}</span>
          <span v-if="branchName(team.branch)" class="muted">{{ branchName(team.branch) }}</span>
          <span v-if="foundedOn(team.foundation_date)" class="muted">
            {{ foundedOn(team.foundation_date) }}
          </span>
          <span v-if="team.pending" class="muted">Por enviar</span>
        </span>
      </RouterLink>
    </li>
    <li v-for="team in pending" :key="team.key" class="list__item">
      <span class="team">
        <strong>{{ team.team_name }}</strong>
        <span v-if="sportName(team.sport)" class="muted">{{ sportName(team.sport) }}</span>
        <span v-if="branchName(team.branch)" class="muted">{{ branchName(team.branch) }}</span>
        <span class="muted">Por enviar</span>
      </span>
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
