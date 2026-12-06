<script setup lang="ts">
import type { RunDetailDto } from '@explainer-studio/shared';
import { computed, ref, watch } from 'vue';
import { errorMessage } from '#web/http/client.ts';
import { resumeRun, updateRunSettings } from '#web/http/runs.ts';
import { conflictMessage } from '#web/lib/api-errors.ts';
import { formatUsd, gateLabel } from '#web/lib/run-list.ts';
import { STAGE_AGENTS } from '#web/lib/external-stage.ts';
import { capProblem, runBanner, suggestedCap } from '#web/lib/run-page.ts';
import ConflictNotice from './ConflictNotice.vue';

/**
 * What the run needs from you, at the top of its page: a gate to review (opens it), an external
 * chat model's answer to paste (the run page's external stage panel takes it), the cost cap
 * to raise (sent to the run that holds the cap: a part's parent), a failure to resume, or a
 * cancellation. Nothing for a run that is moving or done.
 */
const props = defineProps<{ run: RunDetailDto }>();
const emit = defineEmits<{ changed: [] }>();

const banner = computed(() => runBanner(props.run));
const cap = ref(0);
const busy = ref(false);
const error = ref<unknown>(null);

watch(
  banner,
  (b) => {
    if (b?.kind === 'paused') cap.value = suggestedCap(b.capUsd, b.spentUsd);
  },
  { immediate: true },
);

const problem = computed(() =>
  banner.value?.kind === 'paused' ? capProblem(cap.value, banner.value.spentUsd) : null,
);

async function act(action: () => Promise<unknown>) {
  busy.value = true;
  error.value = null;
  try {
    await action();
    emit('changed');
  } catch (e) {
    error.value = e;
  } finally {
    busy.value = false;
  }
}

function raiseCap() {
  const b = banner.value;
  if (b?.kind !== 'paused' || problem.value) return;
  void act(() => updateRunSettings(b.capRunId, { budget: { maxRunUsd: cap.value } }));
}

const plainError = computed(() =>
  error.value && !conflictMessage(error.value) ? errorMessage(error.value) : null,
);
</script>

<template>
  <div v-if="banner" class="space-y-2" data-testid="run-banner" :data-kind="banner.kind">
    <div
      v-if="banner.kind === 'gate'"
      class="flex flex-wrap items-center gap-3 rounded border border-focus/50 bg-focus/10 px-4 py-3"
    >
      <p class="flex-1 text-sm text-ink">
        Waiting for your review at <span class="text-focus">{{ gateLabel(banner.gate) }}</span>.
      </p>
      <RouterLink
        :to="{ name: 'gate', params: { id: run.id, gate: banner.gate } }"
        class="label-mono rounded-sm border border-focus/80 px-3 py-1 text-focus hover:bg-focus/10"
        data-testid="open-gate"
      >
        Open {{ gateLabel(banner.gate) }}
      </RouterLink>
    </div>

    <div
      v-else-if="banner.kind === 'input'"
      class="flex flex-wrap items-center gap-3 rounded border border-focus/50 bg-focus/10 px-4 py-3"
    >
      <p class="flex-1 text-sm text-ink">
        Waiting for the
        <span class="text-focus">{{ STAGE_AGENTS[banner.stage] }}'s</span> answer from an external
        chat model: give it the prompt pack, then paste its answer back.
      </p>
      <RouterLink
        :to="{ name: 'run', params: { id: run.id }, hash: '#external-stage' }"
        class="label-mono rounded-sm border border-focus/80 px-3 py-1 text-focus hover:bg-focus/10"
        data-testid="open-external"
      >
        Open the prompt pack
      </RouterLink>
    </div>

    <form
      v-else-if="banner.kind === 'paused'"
      class="flex flex-wrap items-center gap-3 rounded border border-focus/50 bg-focus/10 px-4 py-3"
      @submit.prevent="raiseCap"
    >
      <p class="min-w-0 flex-1 text-sm text-ink">
        Paused at the cost cap: the video has spent
        <span class="font-mono">{{ formatUsd(banner.spentUsd) }}</span> of
        <span class="font-mono">{{ formatUsd(banner.capUsd) }}</span>.
        <span v-if="banner.capRunId !== run.id" class="text-ink-muted">
          The cap is the whole video's, set on run #{{ banner.capRunId }}.
        </span>
      </p>
      <label class="flex items-center gap-2 font-mono text-sm">
        $<input
          v-model.number="cap"
          type="number"
          min="0"
          step="any"
          class="field w-24"
          data-testid="cap-input"
        />
      </label>
      <button
        type="submit"
        class="label-mono rounded-sm border border-focus/80 px-3 py-1 text-focus hover:bg-focus/10 disabled:opacity-50"
        :disabled="busy || problem !== null"
        data-testid="raise-cap"
      >
        Raise to ${{ cap.toFixed(2) }} and resume
      </button>
      <p v-if="problem" class="basis-full font-mono text-xs text-problem" data-testid="cap-problem">
        {{ problem }}
      </p>
    </form>

    <div
      v-else-if="banner.kind === 'failed'"
      class="flex flex-wrap items-center gap-3 rounded border border-problem/50 bg-problem/10 px-4 py-3"
    >
      <p class="min-w-0 flex-1 text-sm text-ink">
        Failed<template v-if="banner.error"
          >:
          <span
            class="font-mono text-xs break-words whitespace-pre-line text-problem"
            data-testid="banner-error"
            >{{ banner.error }}</span
          ></template
        >
      </p>
      <button
        type="button"
        class="label-mono rounded-sm border border-problem/80 px-3 py-1 text-problem hover:bg-problem/10 disabled:opacity-50"
        :disabled="busy"
        data-testid="resume"
        @click="act(() => resumeRun(run.id))"
      >
        Resume
      </button>
    </div>

    <div
      v-else
      class="flex flex-wrap items-center gap-3 rounded border border-line bg-panel/60 px-4 py-3"
    >
      <p class="flex-1 text-sm text-ink-muted">This run was cancelled.</p>
      <RouterLink :to="{ name: 'new-run' }" class="label-mono text-ink-muted hover:text-ink">
        Start a new run
      </RouterLink>
    </div>

    <ConflictNotice :error="error" @reload="emit('changed')" />
    <p v-if="plainError" class="font-mono text-xs text-problem" data-testid="banner-action-error">
      {{ plainError }}
    </p>
  </div>
</template>
