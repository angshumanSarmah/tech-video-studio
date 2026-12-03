<script setup lang="ts">
import { useColorMode } from '#web/composables/useColorMode.ts';
import { COLOR_MODE_LABELS, COLOR_MODES } from '#web/lib/color-mode.ts';

/** System / Light / Dark for the Studio UI (the video themes are not affected). */
const { mode, setMode } = useColorMode();
</script>

<template>
  <div
    class="flex items-center gap-2 border-t border-line px-5 py-3"
    role="radiogroup"
    aria-label="Colour mode"
    data-testid="color-mode"
  >
    <div class="flex w-full rounded-sm border border-line-strong">
      <button
        v-for="m in COLOR_MODES"
        :key="m"
        type="button"
        role="radio"
        :aria-checked="mode === m"
        class="label-mono flex-1 px-1.5 py-1"
        :class="mode === m ? 'bg-concept/10 text-ink' : 'text-ink-muted hover:text-ink'"
        :data-testid="`color-mode-${m}`"
        @click="setMode(m)"
      >
        {{ COLOR_MODE_LABELS[m] }}
      </button>
    </div>
  </div>
</template>
