<script setup lang="ts">
/** A titled list of the notes (`item-<key>`, the id a finding on the whole list jumps to). */
defineProps<{ title: string; anchor: string; count?: number }>();
</script>

<template>
  <section
    :id="anchor"
    class="scroll-mt-24 rounded border border-line bg-panel/60"
    :data-testid="anchor"
  >
    <h3 class="label-mono flex gap-2 border-b border-line px-4 py-2 text-ink-muted">
      {{ title }}<span v-if="count !== undefined" class="text-ink-faint">{{ count }}</span>
    </h3>
    <ul class="divide-y divide-line/40 px-2 py-1">
      <slot />
    </ul>
  </section>
</template>
