<script setup lang="ts">
import { onMounted } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { fetchTeam, fetchTeamMembers, playerName, type TeamMember } from '@/api/teams'
import DataFreshness from '@/components/DataFreshness.vue'
import ResourceBlock from '@/components/ResourceBlock.vue'
import { useAccountResource } from '@/composables/useAccountResource'
import { formatDate } from '@/lib/format'

const teamId = Number(useRoute().params.id)

const team = useAccountResource(`team:${teamId}`, (token) => fetchTeam(token, teamId))
const members = useAccountResource(`team-members:${teamId}`, (token) =>
  fetchTeamMembers(token, teamId),
)

onMounted(() => {
  void team.load()
  void members.load()
})

const collator = new Intl.Collator('es-MX', { sensitivity: 'base' })

function roster(players: TeamMember[]): { id: number; name: string }[] {
  return players
    .map((member) => ({ id: member.id, name: playerName(member) }))
    .sort((a, b) => collator.compare(a.name, b.name))
}

function playerCount(players: TeamMember[]): string {
  return players.length === 1 ? '1 jugador' : `${players.length} jugadores`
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

    <DataFreshness :resources="[team, members]" />

    <section class="card" aria-labelledby="players-title">
      <h2 id="players-title" class="card__title">Jugadores</h2>
      <ResourceBlock
        :resource="members"
        loading-text="Cargando los jugadores…"
        empty-text="Este equipo todavía no tiene jugadores."
      >
        <template #default="{ data }">
          <p class="muted">{{ playerCount(data) }}</p>
          <ul class="list">
            <li v-for="player in roster(data)" :key="player.id" class="list__item">
              {{ player.name }}
            </li>
          </ul>
        </template>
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
</style>
