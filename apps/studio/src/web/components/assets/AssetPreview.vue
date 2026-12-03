<script setup lang="ts">
import { PREVIEW_SIZES } from '#web/lib/assets-page.ts';

/**
 * An asset at the sizes the renderer draws it (icon, card, hero), each on a light tile: house
 * SVGs stroke in `currentColor`, which is black inside an `<img>`, as on the default video theme's
 * paper. `src` is a served file or an object URL of unsaved text.
 */
defineProps<{ src: string | null; label: string }>();
</script>

<template>
  <div class="flex items-end gap-3" data-testid="asset-preview">
    <figure v-for="size in PREVIEW_SIZES" :key="size.label" class="space-y-1 text-center">
      <span
        class="inline-flex items-center justify-center rounded-sm border border-line bg-tile"
        :style="{ width: `${size.px + 16}px`, height: `${size.px + 16}px` }"
      >
        <img
          v-if="src"
          :src="src"
          :alt="`${label} at ${size.px} px`"
          :style="{ width: `${size.px}px`, height: `${size.px}px` }"
          :data-testid="`preview-${size.label}`"
        />
        <span v-else class="label-mono text-tile-ink">?</span>
      </span>
      <figcaption class="label-mono text-ink-faint">{{ size.label }} {{ size.px }}</figcaption>
    </figure>
  </div>
</template>
