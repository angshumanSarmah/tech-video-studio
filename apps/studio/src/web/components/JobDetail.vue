<script setup lang="ts">
import type { LlmCallSummaryDto } from '@explainer-studio/shared';
import { computed, ref, watch } from 'vue';
import { useJobEvents } from '#web/composables/useJobEvents.ts';
import { errorMessage } from '#web/http/client.ts';
import { listRunLlmCalls } from '#web/http/runs.ts';
import { readableError } from '#web/lib/readable-error.ts';
import { formatUsd } from '#web/lib/run-list.ts';
import { formatElapsed } from '#web/lib/run-page.ts';
import LlmCallViewer from './LlmCallViewer.vue';

/**
 * One job, expanded under its step: its log (a full replay of the job's events, closed once the
 * job ends) and the LLM calls it made, each opening in the call viewer.
 */
const props = defineProps<{
  runId: number;
  jobId: number;
  /** Changes when the run's snapshot does: the call list is read again while the job runs. */
  refreshKey: number;
  /** The run's plan beat ids: log lines name JSON paths in words with them. */
  beatIds: readonly string[];
}>();

const stream = useJobEvents(() => props.jobId);
const shown = (text: string) => readableError(text, props.beatIds);
const log = computed(() =>
  stream.events.value.flatMap((e) =>
    e.type === 'log'
      ? [{ id: e.id, at: e.createdAt, level: e.payload.level, text: shown(e.payload.message) }]
      : e.type === 'job_status'
        ? [
            {
              id: e.id,
              at: e.createdAt,
              level: e.payload.status === 'failed' ? 'error' : 'status',
              text: e.payload.error
                ? `${e.payload.status}: ${shown(e.payload.error)}`
                : e.payload.status,
            },
          ]
        : [],
  ),
);

const calls = ref<LlmCallSummaryDto[]>([]);
const callsError = ref<string | null>(null);
const openCall = ref<number | null>(null);

async function loadCalls() {
  try {
    calls.value = (await listRunLlmCalls(props.runId)).filter((c) => c.jobId === props.jobId);
    callsError.value = null;
  } catch (e) {
    callsError.value = errorMessage(e);
  }
}
watch(() => [props.jobId, props.refreshKey], loadCalls, { immediate: true });

const LEVEL_CLASSES: Record<string, string> = {
  info: 'text-ink-muted',
  status: 'text-ink-faint',
  warn: 'text-focus',
  error: 'text-problem',
};
const formatTime = (iso: string) => new Date(iso).toLocaleTimeString();
</script>

<template>
  <div class="space-y-4 border-t border-line/50 bg-canvas/40 px-4 py-3" data-testid="job-detail">
    <div>
      <h4 class="label-mono text-ink-faint">Job #{{ jobId }} log</h4>
      <ol class="mt-1 max-h-64 space-y-0.5 overflow-auto font-mono text-xs" data-testid="job-log">
        <li v-for="line in log" :key="line.id" class="flex gap-3" data-testid="job-log-line">
          <span class="shrink-0 text-ink-faint">{{ formatTime(line.at) }}</span>
          <span class="break-words" :class="LEVEL_CLASSES[line.level]">{{ line.text }}</span>
        </li>
        <li v-if="log.length === 0" class="text-ink-faint">Nothing logged yet.</li>
      </ol>
    </div>

    <div>
      <h4 class="label-mono text-ink-faint">LLM calls</h4>
      <p v-if="callsError" class="font-mono text-xs text-problem">{{ callsError }}</p>
      <p v-else-if="calls.length === 0" class="mt-1 font-mono text-xs text-ink-faint">
        None in this job.
      </p>
      <table v-else class="mt-1 w-full font-mono text-xs" data-testid="llm-calls">
        <tbody>
          <tr
            v-for="call in calls"
            :key="call.id"
            class="cursor-pointer border-b border-line/40 hover:bg-panel-raised/60"
            :class="openCall === call.id ? 'bg-panel-raised/60' : ''"
            data-testid="llm-call-row"
            @click="openCall = openCall === call.id ? null : call.id"
          >
            <td class="py-1 pr-3 text-ink">#{{ call.id }} {{ call.role }}</td>
            <td class="pr-3 text-ink-muted">
              {{ call.attempt === 0 ? 'first' : `repair ${call.attempt}` }}
            </td>
            <td class="pr-3 text-ink-muted">{{ call.model }}</td>
            <td class="pr-3 text-right text-ink-muted">
              {{ (call.tokensInCached + call.tokensInUncached).toLocaleString('en-US') }} in ·
              {{ call.tokensOut.toLocaleString('en-US') }} out
            </td>
            <td class="pr-3 text-right text-ink-muted">
              {{ call.durationMs === null ? '' : formatElapsed(call.durationMs) }}
            </td>
            <td class="text-right text-ink">{{ formatUsd(call.costUsd) }}</td>
            <td class="pl-3 text-problem">{{ call.error ? 'error' : '' }}</td>
          </tr>
        </tbody>
      </table>
      <LlmCallViewer
        v-if="openCall !== null"
        :call-id="openCall"
        class="mt-3"
        @close="openCall = null"
      />
    </div>
  </div>
</template>
