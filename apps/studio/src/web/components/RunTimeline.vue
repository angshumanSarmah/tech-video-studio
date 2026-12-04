<script setup lang="ts">
import type { RunDetailDto, TimelineStep } from '@explainer-studio/shared';
import { ref } from 'vue';
import { externalBadge } from '#web/lib/external-stage.ts';
import { readableError } from '#web/lib/readable-error.ts';
import { stepAgent, stepLabel, visitTime, visitsLabel } from '#web/lib/run-page.ts';
import JobDetail from './JobDetail.vue';
import StatusBadge from './StatusBadge.vue';

/**
 * The pipeline timeline: each step the run entered (its latest visit, how long it took, "ran 3×"
 * when revisited), then the usual steps still ahead. A job step expands to its log and LLM calls;
 * a revisited one lists every visit, and an earlier visit that failed shows its error when open
 * (the runs list shows an error only while the run is failed). Errors name paths in words.
 */
const props = defineProps<{
  run: RunDetailDto;
  /** Latest progress per running job, from the page's stream. */
  progress: Readonly<Record<number, { pct: number; message?: string | undefined }>>;
  /** Ticks while the run is active, so running steps' times move. */
  now: number;
}>();

/** The open step and which of its visits (index) is shown. */
const open = ref<{ step: TimelineStep['step']; visit: number } | null>(null);

function toggle(step: TimelineStep) {
  const latest = step.attempts.length - 1;
  if (step.attempts.every((a) => a.jobId === null)) return;
  open.value = open.value?.step === step.step ? null : { step: step.step, visit: latest };
}

function elapsed(step: TimelineStep, visit = step.attempts.length - 1): string {
  return visitTime(step.kind, step.attempts[visit]!, props.now);
}

const latest = (step: TimelineStep) => step.attempts.at(-1)!;
/** The open visit's error when it is not the latest one (whose error the row already shows). */
const openVisitError = (step: TimelineStep): string | null => {
  const visit = open.value?.step === step.step ? open.value.visit : null;
  if (visit === null || visit === step.attempts.length - 1) return null;
  return step.attempts[visit]?.error ?? null;
};
const shown = (error: string) => readableError(error, props.run.beatIds);
const openJob = (step: TimelineStep) =>
  open.value?.step === step.step ? (step.attempts[open.value.visit]?.jobId ?? null) : null;
</script>

<template>
  <section class="rounded border border-line bg-panel/60" data-testid="timeline">
    <h3 class="label-mono border-b border-line px-4 py-2 text-ink-muted">Pipeline</h3>
    <ol>
      <li
        v-for="step in run.timeline"
        :key="step.step"
        class="border-b border-line/50 last:border-b-0"
        :data-step="step.step"
        data-testid="timeline-step"
      >
        <button
          type="button"
          class="grid w-full grid-cols-[minmax(0,1fr)_7.5rem_5rem_4.5rem] items-center gap-3 px-4 py-2 text-left text-sm"
          :class="[
            step.current ? 'bg-panel-raised/70' : '',
            step.attempts.some((a) => a.jobId !== null)
              ? 'hover:bg-panel-raised/60'
              : 'cursor-default',
            step.stale ? 'opacity-50' : '',
          ]"
          :aria-expanded="open?.step === step.step"
          data-testid="timeline-toggle"
          @click="toggle(step)"
        >
          <span class="min-w-0">
            <span class="text-ink" :class="step.kind === 'gate' ? 'text-focus' : ''">
              {{ stepLabel(step.step) }}
            </span>
            <span v-if="stepAgent(step.step)" class="label-mono ml-2 text-ink-faint">
              {{ stepAgent(step.step) }}
            </span>
            <span
              v-if="step.externalLabel"
              class="label-mono ml-2 rounded-sm border border-focus/80 px-1 text-focus"
              title="Answered by an external chat model, pasted back and checked"
              data-testid="step-external"
              >{{ externalBadge(step.externalLabel) }}</span
            >
            <span v-if="step.stale" class="label-mono ml-2 text-ink-faint" data-testid="step-stale">
              earlier visit
            </span>
            <span
              v-if="
                latest(step).jobId !== null &&
                progress[latest(step).jobId!] &&
                latest(step).status === 'running'
              "
              class="mt-1 block"
              data-testid="step-progress"
            >
              <span class="block h-1 overflow-hidden rounded-full bg-canvas">
                <span
                  class="block h-full bg-concept transition-[width] duration-500"
                  :style="{ width: `${progress[latest(step).jobId!]!.pct}%` }"
                />
              </span>
              <span class="mt-0.5 block font-mono text-xs text-ink-faint">
                {{ Math.round(progress[latest(step).jobId!]!.pct) }}%
                {{ progress[latest(step).jobId!]!.message ?? '' }}
              </span>
            </span>
            <span
              v-if="latest(step).error"
              class="mt-1 block font-mono text-xs break-words whitespace-pre-line text-problem"
              :title="latest(step).error!"
              data-testid="step-error"
            >
              {{ shown(latest(step).error!) }}
            </span>
          </span>
          <span><StatusBadge :status="latest(step).status" data-testid="step-status" /></span>
          <span class="text-right font-mono text-xs text-ink-muted" data-testid="step-elapsed">
            {{ elapsed(step) }}
          </span>
          <span class="text-right font-mono text-xs text-concept" data-testid="step-visits">
            {{ visitsLabel(step.attempts.length) }}
          </span>
        </button>
        <div v-if="open?.step === step.step">
          <div
            v-if="step.attempts.length > 1"
            class="flex flex-wrap gap-2 px-4 pb-2"
            data-testid="step-visit-list"
          >
            <button
              v-for="(attempt, i) in step.attempts"
              :key="i"
              type="button"
              class="label-mono rounded-sm border px-2 py-0.5"
              :class="
                open.visit === i
                  ? 'border-concept text-concept'
                  : 'border-line-strong text-ink-muted'
              "
              :disabled="attempt.jobId === null"
              @click="open = { step: step.step, visit: i }"
            >
              visit {{ i + 1 }} · {{ attempt.status }} {{ elapsed(step, i) }}
            </button>
          </div>
          <p
            v-if="openVisitError(step)"
            class="px-4 pb-2 font-mono text-xs break-words whitespace-pre-line text-problem"
            :title="openVisitError(step)!"
            data-testid="visit-error"
          >
            {{ shown(openVisitError(step)!) }}
          </p>
          <JobDetail
            v-if="openJob(step) !== null"
            :run-id="run.id"
            :job-id="openJob(step)!"
            :beat-ids="run.beatIds"
            :refresh-key="run.lastEventId"
          />
        </div>
      </li>
      <li
        v-for="step in run.upcoming"
        :key="step"
        class="border-b border-line/30 px-4 py-1.5 text-sm text-ink-faint last:border-b-0"
        data-testid="timeline-upcoming"
      >
        {{ stepLabel(step) }}
      </li>
    </ol>
  </section>
</template>
