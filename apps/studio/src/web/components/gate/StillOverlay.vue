<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue';

/** A still at full size over the page; Esc or a click anywhere closes it. */
defineProps<{ src: string; label: string }>();
const emit = defineEmits<{ close: [] }>();

function onKey(event: KeyboardEvent) {
  if (event.key === 'Escape') emit('close');
}
onMounted(() => window.addEventListener('keydown', onKey));
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));
</script>

<template>
  <Teleport to="body">
    <div
      class="fixed inset-0 z-50 flex cursor-zoom-out items-center justify-center bg-canvas/90 p-4"
      role="dialog"
      aria-modal="true"
      :aria-label="label"
      data-testid="still-overlay"
      @click="emit('close')"
    >
      <img :src="src" :alt="label" class="max-h-full max-w-full rounded-sm border border-line" />
      <p class="label-mono absolute top-3 right-4 text-ink-muted">{{ label }} · Esc to close</p>
    </div>
  </Teleport>
</template>
