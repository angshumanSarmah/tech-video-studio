<script setup lang="ts">
import type { AngleTag, CitedChunk, ResearchSourceStat } from '@explainer-studio/shared';
import CitedChunks from './CitedChunks.vue';

/**
 * One item of the notes: its text, any detail lines, its angle tag and confidence, and the
 * chunks it cites. `anchor` is the id a finding's path jumps to (`issueAnchorId`).
 */
defineProps<{
  anchor: string;
  text: string;
  details?: readonly (string | null | undefined)[];
  angle?: AngleTag | undefined;
  badge?: string | null;
  chunkIds: readonly string[];
  chunks: ReadonlyMap<string, CitedChunk>;
  sources: readonly ResearchSourceStat[];
}>();

const ANGLE_CLASSES: Record<AngleTag, string> = {
  serves: 'text-ok border-ok/40',
  background: 'text-ink-muted border-line',
  off: 'text-problem border-problem/40',
};
</script>

<template>
  <li
    :id="anchor"
    class="scroll-mt-24 rounded-sm px-2 py-1.5 data-[flash]:bg-focus/15"
    data-testid="note-item"
  >
    <div class="flex items-start gap-2">
      <p class="min-w-0 flex-1 text-sm text-ink"><slot name="lead" />{{ text }}</p>
      <span v-if="badge" class="label-mono shrink-0 text-ink-faint">{{ badge }}</span>
      <span
        v-if="angle"
        class="label-mono shrink-0 rounded-sm border px-1"
        :class="ANGLE_CLASSES[angle]"
        data-testid="angle-tag"
        >{{ angle }}</span
      >
    </div>
    <template v-for="(line, i) in details ?? []" :key="i">
      <p v-if="line" class="text-xs text-ink-muted">{{ line }}</p>
    </template>
    <CitedChunks
      v-if="chunkIds.length"
      :ids="chunkIds"
      :about="[text, ...(details ?? [])].filter(Boolean).join(' ')"
      :chunks="chunks"
      :sources="sources"
    />
  </li>
</template>
