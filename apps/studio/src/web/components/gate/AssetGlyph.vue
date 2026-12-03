<script setup lang="ts">
import { computed } from 'vue';
import { fileUrl } from '#web/http/files.ts';

/**
 * An asset's SVG drawn as an image on a light tile. House SVGs stroke in `currentColor`, which is
 * black inside an `<img>`, so the tile is light in the dark UI. Never inlined: the file route
 * serves it with a sandboxing CSP, and an image cannot run anything.
 */
const props = defineProps<{ path: string | null; label: string; size?: 'sm' | 'md' }>();

const src = computed(() => (props.path ? fileUrl(props.path) : null));
</script>

<template>
  <span
    class="inline-flex shrink-0 items-center justify-center rounded-sm border border-line bg-tile"
    :class="size === 'sm' ? 'size-8 p-1' : 'size-14 p-2'"
    data-testid="asset-glyph"
  >
    <img v-if="src" :src="src" :alt="label" class="size-full object-contain" />
    <span v-else class="label-mono text-tile-ink">?</span>
  </span>
</template>
