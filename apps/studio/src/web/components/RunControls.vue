<script setup lang="ts">
import type { RerunStep, RunDetailDto } from '@explainer-studio/shared';
import { computed, ref, watch } from 'vue';
import { errorMessage } from '#web/http/client.ts';
import { cancelRun, rerunRun } from '#web/http/runs.ts';
import { conflictMessage } from '#web/lib/api-errors.ts';
import { cancelQuestion, stepLabel } from '#web/lib/run-page.ts';
import ConflictNotice from './ConflictNotice.vue';

/**
 * Cancel (asked once more before it is sent) and, under Advanced, Rerun from a step: only the
 * steps the run can go back to now are offered; the others say why not.
 */
const props = defineProps<{ run: RunDetailDto }>();
const emit = defineEmits<{ changed: [] }>();

const TERMINAL = ['done', 'failed', 'cancelled'];
const canCancel = computed(() => !TERMINAL.includes(props.run.status));
const confirming = ref(false);
const busy = ref(false);
const error = ref<unknown>(null);

const allowed = computed(() => props.run.rerun.filter((o) => o.refusal === null));
/** Why the other steps cannot rerun now, one line per reason (a busy run gives one). */
const refused = computed(() => {
  const byReason = new Map<string, RerunStep[]>();
  for (const o of props.run.rerun) {
    if (o.refusal !== null) byReason.set(o.refusal, [...(byReason.get(o.refusal) ?? []), o.step]);
  }
  return [...byReason].map(([reason, steps]) => ({ reason, steps }));
});
const from = ref<RerunStep | null>(null);
const only = ref(false);
watch(
  allowed,
  (options) => {
    if (!options.some((o) => o.step === from.value)) from.value = options.at(-1)?.step ?? null;
  },
  { immediate: true },
);

async function act(action: () => Promise<unknown>) {
  busy.value = true;
  error.value = null;
  try {
    await action();
    confirming.value = false;
    emit('changed');
  } catch (e) {
    error.value = e;
  } finally {
    busy.value = false;
  }
}

function rerun() {
  const step = from.value;
  if (step) void act(() => rerunRun(props.run.id, { from: step, only: only.value }));
}

const plainError = computed(() =>
  error.value && !conflictMessage(error.value) ? errorMessage(error.value) : null,
);
</script>

<template>
  <section class="space-y-3" data-testid="run-controls">
    <div v-if="canCancel" class="flex flex-wrap items-center gap-3">
      <button
        v-if="!confirming"
        type="button"
        class="label-mono rounded-sm border border-line-strong px-3 py-1 text-ink-muted hover:border-problem/80 hover:text-problem"
        data-testid="cancel"
        @click="confirming = true"
      >
        Cancel run
      </button>
      <template v-else>
        <span class="text-sm text-ink" data-testid="cancel-question">{{
          cancelQuestion(run)
        }}</span>
        <button
          type="button"
          class="label-mono rounded-sm border border-problem/80 px-3 py-1 text-problem hover:bg-problem/10 disabled:opacity-50"
          :disabled="busy"
          data-testid="cancel-confirm"
          @click="act(() => cancelRun(run.id))"
        >
          Yes, cancel
        </button>
        <button
          type="button"
          class="label-mono text-ink-muted hover:text-ink"
          data-testid="cancel-keep"
          @click="confirming = false"
        >
          Keep it running
        </button>
      </template>
    </div>

    <details class="rounded border border-line/60 bg-panel/40" data-testid="advanced">
      <summary class="label-mono cursor-pointer px-4 py-2 text-ink-muted">Advanced</summary>
      <form class="space-y-2 border-t border-line/50 px-4 py-3" @submit.prevent="rerun">
        <div class="flex flex-wrap items-center gap-3">
          <label class="text-sm text-ink-muted" for="rerun-from">Rerun from</label>
          <select
            id="rerun-from"
            v-model="from"
            class="field"
            :disabled="allowed.length === 0"
            data-testid="rerun-from"
          >
            <option v-for="o in allowed" :key="o.step" :value="o.step">
              {{ stepLabel(o.step) }}
            </option>
          </select>
          <label class="flex items-center gap-2 text-sm text-ink-muted">
            <input v-model="only" type="checkbox" data-testid="rerun-only" />
            only that step, then hold the next gate for review
          </label>
          <button
            type="submit"
            class="label-mono rounded-sm border border-concept/80 px-3 py-1 text-concept hover:bg-concept/10 disabled:opacity-50"
            :disabled="busy || from === null"
            data-testid="rerun"
          >
            Rerun
          </button>
        </div>
        <p class="text-xs text-ink-faint">
          Every gate after the step is reviewed again; gates before it keep their approvals.
        </p>
        <ul v-if="refused.length" class="space-y-0.5 font-mono text-xs text-ink-faint">
          <li v-for="r in refused" :key="r.reason" data-testid="rerun-refused">
            {{ r.steps.map(stepLabel).join(', ') }}: {{ r.reason }}
          </li>
        </ul>
      </form>
    </details>

    <ConflictNotice :error="error" @reload="emit('changed')" />
    <p v-if="plainError" class="font-mono text-xs text-problem" data-testid="controls-error">
      {{ plainError }}
    </p>
  </section>
</template>
