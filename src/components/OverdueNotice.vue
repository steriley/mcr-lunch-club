<template>
  <FieldPanel title="Overdue Sovereign Inspection">
    <template #icon>
      <Icon name="warning" class="field-icon is-gold" />
    </template>
    <template #badge>
      <span class="decree-badge">{{ venues.length }} Overdue</span>
    </template>
    <p class="deliberation-quote">
      <template v-for="(overdue, index) in venues" :key="overdue.href">
        <template v-if="index > 0"> and </template>
        <a class="overdue-venue" :href="overdue.href">{{ overdue.name }}</a>
        (last seen {{ overdue.lastSeen }})
      </template>
      {{ venues.length === 1 ? 'has' : 'have' }} languished without executive oversight for months.
      Prioritising {{ venues.length === 1 ? 'it' : 'them' }} satisfies your civic obligation.
    </p>
    <template #footer>
      <span>By Order of the Lunch Club Chairs</span>
      <a href="/manifesto">Read Codex <span aria-hidden="true">→</span></a>
    </template>
  </FieldPanel>
</template>

<script setup lang="ts">
/**
 * The home page's Overdue Sovereign Inspection Notice, in the Chairs' Deliberation's
 * place while any Approved venue is overdue. Rendered with the page (no island).
 */
import Icon from '@/components/Icon.vue';
import FieldPanel from '@/components/FieldPanel.vue';
import type { OverdueVenue } from '@/lib/overdue-inspections';

defineProps<{ venues: OverdueVenue[] }>();
</script>
