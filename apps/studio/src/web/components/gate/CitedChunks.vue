<script setup lang="ts">
import type { CitedChunk, ResearchSourceStat } from '@explainer-studio/shared';
import { computed } from 'vue';
import { fileUrl } from '#web/http/files.ts';
import { chunkSourceId, excerpt, sourceHref, sourceLabel } from '#web/lib/research-gate.ts';

/**
 * The chunks an item cites, each folded to its id and first words; open, the chunk's text and a
 * link to its source (the page, or the extracted text of an upload or pasted text).
 */
const props = defineProps<{
  ids: readonly string[];
  chunks: ReadonlyMap<string, CitedChunk>;
  sources: readonly ResearchSourceStat[];
}>();

const items = computed(() =>
  props.ids.map((id) => {
    const chunk = props.chunks.get(id);
    const source = props.sources.find((s) => s.sourceId === chunkSourceId(id));
    const href = source
      ? (sourceHref(source) ?? (source.read ? fileUrl(source.read.textPath) : null))
      : null;
    return { id, chunk, source, href };
  }),
);
</script>

<template>
  <div class="mt-1 space-y-1">
    <details
      v-for="item in items"
      :key="item.id"
      class="group rounded-sm border border-line/60 bg-canvas/40"
      data-testid="cited-chunk"
      :data-chunk-id="item.id"
    >
      <summary class="flex cursor-pointer items-baseline gap-2 px-2 py-0.5 text-xs">
        <span class="label-mono shrink-0 text-concept">{{ item.id }}</span>
        <span class="truncate text-ink-faint">{{
          item.chunk ? excerpt(item.chunk.text, 90) : 'not among the chunks sent'
        }}</span>
      </summary>
      <div class="space-y-1 border-t border-line/60 px-2 py-1.5">
        <p
          v-if="item.chunk"
          class="max-h-48 overflow-y-auto text-xs whitespace-pre-line text-ink-muted"
          data-testid="chunk-text"
        >
          {{ item.chunk.text }}
        </p>
        <p class="label-mono text-ink-faint">
          <a
            v-if="item.href"
            :href="item.href"
            target="_blank"
            rel="noreferrer noopener"
            class="hover:text-ink"
            data-testid="chunk-source-link"
            >{{ item.source ? sourceLabel(item.source) : item.id }} ↗</a
          >
          <span v-else>{{ item.source ? sourceLabel(item.source) : 'unknown source' }}</span>
        </p>
      </div>
    </details>
  </div>
</template>
