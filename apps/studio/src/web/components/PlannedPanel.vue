<script setup lang="ts">
/** A panel the design plans but that depends on a stage not built yet: shown, never active. */
defineProps<{ title: string; note: string }>();
</script>

<template>
  <section
    class="rounded border border-dashed border-line bg-panel/40 px-4 py-3"
    data-testid="planned-panel"
  >
    <h3 class="label-mono text-ink-muted">{{ title }}</h3>
    <p class="mt-1 text-sm text-ink-faint">{{ note }}</p>
  </section>
</template>
