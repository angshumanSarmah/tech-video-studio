<script setup lang="ts">
import type { RunDto } from '@explainer-studio/shared';
import { readableError } from '#web/lib/readable-error.ts';
import { formatUsd, runActivity } from '#web/lib/run-list.ts';
import StatusBadge from './StatusBadge.vue';

/**
 * One run in the runs list; a part is indented under its video and named by its number. Its
 * error shows only while it is failed (`lastError`), its paths named in words (raw in the tooltip).
 */
defineProps<{ run: RunDto; isPart?: boolean }>();

const formatTime = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
</script>

<template>
  <RouterLink
    :to="{ name: 'run', params: { id: run.id } }"
    class="grid grid-cols-[4.5rem_minmax(0,1fr)_9rem_12rem_5.5rem_9rem] items-start gap-4 border-b border-line/50 px-3 py-2.5 text-sm hover:bg-panel-raised/60"
    :class="isPart ? 'bg-panel/30' : ''"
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
      <span
        v-if="run.lastError"
        class="mt-1 block font-mono text-xs break-words whitespace-pre-line text-problem"
        :title="run.lastError"
        data-testid="run-error"
      >
        {{ readableError(run.lastError, run.beatIds) }}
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
</template>
