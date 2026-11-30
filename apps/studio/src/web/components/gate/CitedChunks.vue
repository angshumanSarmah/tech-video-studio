<script setup lang="ts">
import type { CitedChunk, ResearchSourceStat } from '@explainer-studio/shared';
import { computed } from 'vue';
import { fileUrl } from '#web/http/files.ts';
import { chunkSourceId, matchingExcerpt, sourceHref, sourceLabel } from '#web/lib/research-gate.ts';

/**
 * The chunks an item cites, each folded to one line: the sentence(s) that best match the item
 * (`matchingExcerpt`: shared words), not the chunk's opening. Open, the whole chunk with those
 * sentences marked, and a link to its source (the page, or the extracted text of an upload or
 * pasted text).
 */
const props = defineProps<{
  ids: readonly string[];
  /** The citing item's text: what the excerpt is matched on. */
  about: string;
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
    const match = chunk ? matchingExcerpt(chunk.text, props.about) : null;
    const parts =
      chunk && match
        ? {
            before: chunk.text.slice(0, match.start),
            match: chunk.text.slice(match.start, match.end),
            after: chunk.text.slice(match.end),
          }
        : null;
    return { id, chunk, source, href, match, parts };
  }),
);

/** On opening a chunk, scroll its box to the marked sentences (they may sit past the fold). */
function showMatch(event: Event) {
  const details = event.currentTarget as HTMLDetailsElement;
  if (!details.open) return;
  const box = details.querySelector<HTMLElement>('[data-testid="chunk-text"]');
  const mark = details.querySelector<HTMLElement>('[data-testid="chunk-match"]');
  if (box && mark) box.scrollTop = Math.max(0, mark.offsetTop - 8);
}
</script>

<template>
  <div class="mt-1 space-y-1">
    <details
      v-for="item in items"
      :key="item.id"
      class="group rounded-sm border border-line/60 bg-canvas/40"
      data-testid="cited-chunk"
      :data-chunk-id="item.id"
      @toggle="showMatch"
    >
      <summary class="flex cursor-pointer items-baseline gap-2 px-2 py-0.5 text-xs">
        <span class="label-mono shrink-0 text-concept">{{ item.id }}</span>
        <span class="truncate text-ink-faint" data-testid="chunk-excerpt">{{
          item.match ? item.match.text : 'not among the chunks sent'
        }}</span>
      </summary>
      <div class="space-y-1 border-t border-line/60 px-2 py-1.5">
        <p
          v-if="item.parts"
          class="relative max-h-48 overflow-y-auto text-xs whitespace-pre-line text-ink-muted"
          data-testid="chunk-text"
        >
          {{ item.parts.before
          }}<mark class="rounded-sm bg-focus/15 text-ink" data-testid="chunk-match">{{
            item.parts.match
          }}</mark
          >{{ item.parts.after }}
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
