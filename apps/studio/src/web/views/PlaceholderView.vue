<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import PageHeader from '#web/components/PageHeader.vue';

/** A page in the nav that a later Phase 1D step builds (`meta.plannedIn`). */
const route = useRoute();
const note = computed(() =>
  route.meta.plannedIn ? `Not built yet: planned in ${route.meta.plannedIn}` : 'Not built yet',
);
</script>

<template>
  <div>
    <PageHeader :title="route.meta.title" />
    <p class="label-mono text-ink-faint" data-testid="placeholder">{{ note }}</p>
  </div>
</template>
