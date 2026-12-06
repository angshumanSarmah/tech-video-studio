<script setup lang="ts">
import type { RunDto } from '@explainer-studio/shared';
import { errorSummary } from '#web/lib/readable-error.ts';
import { formatUsd, runActivity } from '#web/lib/run-list.ts';
import StatusBadge from './StatusBadge.vue';
import WatchExport from './WatchExport.vue';

/**
 * One run in the runs list; a part is indented under its video and named by its number. Its
 * error shows only while it is failed (`lastError`), as a summary of at most two lines
 * (`errorSummary`, the raw text in the tooltip) and "details": the run page, where the whole
 * message stays. The row is the link there, so "details" is drawn as one inside it.
 * A run with an export has Watch beside the row (outside its link, so it never navigates).
 */
defineProps<{ run: RunDto; isPart?: boolean }>();

const formatTime = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
</script>

<template>
  <div
    class="flex items-start border-b border-line/50 hover:bg-panel-raised/60"
    :class="isPart ? 'bg-panel/30' : ''"
  >
    <RouterLink
      :to="{ name: 'run', params: { id: run.id } }"
      class="grid min-w-0 flex-1 grid-cols-[4.5rem_minmax(0,1fr)_9rem_12rem_5.5rem_9rem] items-start gap-4 px-3 py-2.5 text-sm"
      :data-run-id="run.id"
      data-testid="run-row"
    >
      <span class="font-mono text-ink-muted">#{{ run.id }}</span>
      <span class="min-w-0" :class="isPart ? 'pl-5' : ''">
        <span v-if="isPart && run.part" class="label-mono mr-2 text-concept" data-testid="run-part">
          Part {{ run.part.index }}/{{ run.part.count }}
        </span>
        <span v-else class="block truncate text-ink" data-testid="run-topic">{{
          run.topicTitle
        }}</span>
        <span v-if="!isPart" class="label-mono mt-0.5 flex items-center gap-1.5 text-ink-faint">
          <span
            class="inline-block size-2 rounded-full"
            :style="{ backgroundColor: run.series.accentColour }"
          />
          {{ run.series.label }}
        </span>
        <span v-if="run.lastError" class="mt-1 block font-mono text-xs" :title="run.lastError">
          <span class="line-clamp-2 break-words text-problem" data-testid="run-error">{{
            errorSummary(run.lastError, run.beatIds)
          }}</span>
          <span class="text-ink-muted underline" data-testid="run-error-details">details</span>
        </span>
      </span>
      <span><StatusBadge :status="run.status" data-testid="run-status" /></span>
      <span
        class="font-mono text-xs"
        :class="run.waitingGate ? 'text-focus' : 'text-ink-muted'"
        data-testid="run-activity"
      >
        {{ runActivity(run) }}
      </span>
      <span class="text-right font-mono text-xs text-ink-muted">{{ formatUsd(run.costUsd) }}</span>
      <span class="text-xs text-ink-faint">{{ formatTime(run.createdAt) }}</span>
    </RouterLink>
    <span class="w-20 shrink-0 py-2 pr-3 text-right">
      <WatchExport v-if="run.exportId !== null" :run-id="run.id" />
    </span>
  </div>
</template>
