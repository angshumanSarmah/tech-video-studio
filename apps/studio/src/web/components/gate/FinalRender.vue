<script setup lang="ts">
import type { ExportDto, RunDetailDto } from '@explainer-studio/shared';
import { computed } from 'vue';
import ExportMetadata from '#web/components/ExportMetadata.vue';
import { fileUrl } from '#web/http/files.ts';
import { finalState, formatClock } from '#web/lib/draft-gate.ts';
import { readableError } from '#web/lib/readable-error.ts';

/**
 * After G4 is approved: the final render as it runs (its job's progress, from the page's event
 * stream), then the export it wrote, with its poster, downloads, a link to Exports and its upload
 * metadata (`ExportMetadata`). A failed
 * final is the run banner's to resume.
 */
const props = defineProps<{
  run: RunDetailDto;
  /** Progress events of the run's jobs, by job id. */
  progress: Readonly<Record<number, { pct: number; message?: string | undefined }>>;
  /** The run's exports (newest first). */
  exports: readonly ExportDto[];
}>();

const state = computed(() => finalState(props.run));
const pct = computed(() => {
  const s = state.value;
  return s.kind === 'rendering' && s.jobId !== null ? props.progress[s.jobId] : undefined;
});
const exported = computed(() => props.exports[0] ?? null);
</script>

<template>
  <section
    v-if="state.kind !== 'waiting'"
    class="space-y-3 rounded border border-line bg-panel/60 px-4 py-3"
    data-testid="final-render"
    :data-state="state.kind"
  >
    <p class="label-mono text-ink-muted">Final render</p>
    <template v-if="state.kind === 'rendering'">
      <p class="text-sm text-ink" data-testid="final-progress">
        Rendering the final{{ pct ? `: ${Math.round(pct.pct)}%` : '…' }}
        <span v-if="pct?.message" class="text-ink-faint">({{ pct.message }})</span>
      </p>
      <div class="h-1.5 overflow-hidden rounded-full bg-canvas">
        <div class="h-full bg-concept transition-all" :style="{ width: `${pct?.pct ?? 2}%` }" />
      </div>
    </template>
    <p v-else-if="state.kind === 'failed'" class="text-sm text-problem" data-testid="final-failed">
      The final render failed{{
        state.error ? `: ${readableError(state.error, run.beatIds).split('\n')[0]}` : ''
      }}.
    </p>
    <p v-else-if="state.kind === 'stopped'" class="text-sm text-ink-muted">
      The run stopped before the final finished.
    </p>
    <div v-else-if="exported" class="flex gap-3" data-testid="final-export">
      <img
        v-if="exported.thumbnailPath"
        :src="fileUrl(exported.thumbnailPath, { version: exported.createdAt })"
        alt="Poster of the export"
        class="aspect-[9/16] w-20 shrink-0 rounded-sm border border-line bg-canvas object-contain"
      />
      <div class="min-w-0 space-y-1.5 text-sm">
        <p class="text-ok">Exported: {{ exported.title ?? exported.topicTitle }}</p>
        <p class="label-mono text-ink-faint">{{ formatClock(exported.durationSec) }}</p>
        <div class="flex flex-wrap gap-3">
          <RouterLink
            :to="{ name: 'exports', hash: `#export-${exported.id}` }"
            class="label-mono text-concept hover:underline"
            data-testid="final-export-link"
            >Open in Exports</RouterLink
          >
          <a
            :href="fileUrl(exported.mp4Path, { download: true })"
            class="label-mono text-ink-muted hover:text-ink"
            >MP4</a
          >
          <a
            :href="fileUrl(exported.srtPath, { download: true })"
            class="label-mono text-ink-muted hover:text-ink"
            >SRT</a
          >
        </div>
      </div>
    </div>
    <ExportMetadata
      v-if="state.kind === 'done' && exported?.metadata"
      :key="exported.id"
      :item="exported"
    />
    <p v-else-if="state.kind === 'done' && !exported" class="text-sm text-ink-muted">
      Done; reading the export…
    </p>
  </section>
</template>
