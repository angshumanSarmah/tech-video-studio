<script setup lang="ts">
import type {
  ExternalStage,
  PromptPackDto,
  RunDetailDto,
  StageAnswerCheckDto,
} from '@explainer-studio/shared';
import { computed, onMounted, ref } from 'vue';
import { errorMessage } from '#web/http/client.ts';
import {
  getPromptPack,
  importStageAnswer,
  rebuildPromptPack,
  setStageMode,
} from '#web/http/external.ts';
import { conflictMessage } from '#web/lib/api-errors.ts';
import {
  answerBeats,
  answerIssueRows,
  answerOutcome,
  LABEL_SUGGESTIONS,
  labelProblem,
  packAdvice,
  packFileName,
  packSizeLine,
  SOURCE_TEXT_NOTE,
  STAGE_AGENTS,
} from '#web/lib/external-stage.ts';
import ConflictNotice from './ConflictNotice.vue';

/**
 * The external stage the run waits at (P1D.11): its prompt pack (frozen on first read; size,
 * Copy, Download .txt, attach advice when long, Rebuild), the chat model's label and its pasted
 * answer, Check (issues named in words, the fix message to copy back into the chat) and Import
 * and continue (the stage's job finishes it, no model call), or Switch to in-app.
 */
const props = defineProps<{ run: RunDetailDto; stage: ExternalStage }>();
const emit = defineEmits<{ changed: [] }>();

const pack = ref<PromptPackDto | null>(null);
const label = ref(props.run.resolvedSettings.external.label ?? '');
const answer = ref('');
const result = ref<StageAnswerCheckDto | null>(null);
/** The text the result was checked on: its issues are named by that text's beats. */
const checkedText = ref('');
const busy = ref(false);
const error = ref<unknown>(null);
const copied = ref<'pack' | 'fix' | null>(null);

const agent = computed(() => STAGE_AGENTS[props.stage]);
const problem = computed(() => labelProblem(label.value));
const rows = computed(() =>
  result.value
    ? answerIssueRows(
        result.value.issues,
        answerBeats(props.stage, checkedText.value, props.run.beatIds),
      )
    : [],
);
const plainError = computed(() =>
  error.value && !conflictMessage(error.value) ? errorMessage(error.value) : null,
);

async function act<T>(action: () => Promise<T>): Promise<T | undefined> {
  busy.value = true;
  error.value = null;
  try {
    return await action();
  } catch (e) {
    error.value = e;
    return undefined;
  } finally {
    busy.value = false;
  }
}

onMounted(async () => {
  pack.value = (await act(() => getPromptPack(props.run.id, props.stage))) ?? null;
});

async function rebuild() {
  const rebuilt = await act(() => rebuildPromptPack(props.run.id, props.stage));
  if (!rebuilt) return;
  pack.value = rebuilt;
  result.value = null;
}

async function copy(text: string, what: 'pack' | 'fix') {
  await navigator.clipboard.writeText(text);
  copied.value = what;
}

function download() {
  if (!pack.value) return;
  const url = URL.createObjectURL(new Blob([pack.value.text], { type: 'text/plain' }));
  const link = Object.assign(document.createElement('a'), {
    href: url,
    download: packFileName(pack.value),
  });
  link.click();
  URL.revokeObjectURL(url);
}

async function send(checkOnly: boolean) {
  if (!pack.value || problem.value || !answer.value.trim()) return;
  const text = answer.value;
  const label_ = label.value.trim();
  const sent = await act(() =>
    importStageAnswer(props.run.id, props.stage, {
      text,
      checkOnly,
      stepId: pack.value!.stepId,
      ...(label_ ? { label: label_ } : {}),
    }),
  );
  if (!sent) return;
  result.value = sent;
  checkedText.value = text;
  copied.value = null;
  if (sent.ok && !checkOnly) emit('changed');
}

async function switchToApp() {
  const switched = await act(() => setStageMode(props.run.id, props.stage, { external: false }));
  if (switched) emit('changed');
}
</script>

<template>
  <section
    id="external-stage"
    class="space-y-3 rounded border border-focus/50 bg-panel/60 px-4 py-3"
    :data-stage="stage"
    data-testid="external-stage-panel"
  >
    <div class="flex flex-wrap items-baseline gap-3">
      <h3 class="label-mono text-focus">Do this stage externally · {{ agent }}</h3>
      <span v-if="pack" class="font-mono text-xs text-ink-muted" data-testid="pack-size">
        {{ packSizeLine(pack) }}
      </span>
    </div>

    <div v-if="pack" class="space-y-2">
      <p class="text-sm text-ink" data-testid="pack-advice">{{ packAdvice(pack) }}</p>
      <div class="flex flex-wrap items-center gap-2">
        <button
          type="button"
          class="label-mono rounded-sm border border-concept/80 px-3 py-1 text-concept hover:bg-concept/10"
          data-testid="copy-pack"
          @click="copy(pack.text, 'pack')"
        >
          {{ copied === 'pack' ? 'Copied' : 'Copy pack' }}
        </button>
        <button
          type="button"
          class="label-mono rounded-sm border border-line-strong px-3 py-1 text-ink-muted hover:text-ink"
          data-testid="download-pack"
          @click="download"
        >
          Download .txt
        </button>
        <button
          type="button"
          class="label-mono rounded-sm border border-line-strong px-3 py-1 text-ink-muted hover:text-ink disabled:opacity-40"
          :disabled="busy"
          title="Freeze a new pack from the run as it is now; answers to this one are then refused."
          data-testid="rebuild-pack"
          @click="rebuild"
        >
          Rebuild pack
        </button>
        <span class="font-mono text-xs text-ink-faint" :title="`sha ${pack.sha}`">
          frozen {{ new Date(pack.frozenAt).toLocaleString() }}
        </span>
      </div>
      <p class="text-xs text-ink-faint" data-testid="pack-note">{{ SOURCE_TEXT_NOTE }}</p>
    </div>
    <p v-else-if="!error" class="text-sm text-ink-faint">Freezing the prompt pack…</p>

    <form class="space-y-2" @submit.prevent="send(false)">
      <label class="flex flex-wrap items-center gap-3 text-sm">
        <span class="text-ink-muted">Answered by</span>
        <input
          v-model="label"
          list="external-labels"
          class="field w-40 font-mono"
          placeholder="external"
          data-testid="external-label"
        />
        <datalist id="external-labels">
          <option v-for="l in LABEL_SUGGESTIONS" :key="l" :value="l" />
        </datalist>
        <span v-if="problem" class="text-xs text-problem" data-testid="label-problem">
          {{ problem }}
        </span>
      </label>
      <textarea
        v-model="answer"
        rows="8"
        class="field w-full font-mono text-xs"
        :placeholder="`Paste the chat model's whole reply: the JSON, fenced or not.`"
        data-testid="answer-box"
      />
      <div class="flex flex-wrap items-center gap-2">
        <button
          type="button"
          class="label-mono rounded-sm border border-concept/80 px-3 py-1 text-concept hover:bg-concept/10 disabled:opacity-40"
          :disabled="busy || !pack || !answer.trim() || problem !== null"
          data-testid="check-answer"
          @click="send(true)"
        >
          Check
        </button>
        <button
          type="submit"
          class="label-mono rounded-sm border border-ok/80 px-3 py-1 text-ok hover:bg-ok/10 disabled:opacity-40"
          :disabled="busy || !pack || !answer.trim() || problem !== null"
          data-testid="import-answer"
        >
          Import and continue
        </button>
        <button
          type="button"
          class="label-mono ml-auto rounded-sm border border-line-strong px-3 py-1 text-ink-muted hover:text-ink disabled:opacity-40"
          :disabled="busy"
          :title="`The in-app ${agent} answers this step instead.`"
          data-testid="switch-in-app"
          @click="switchToApp"
        >
          Switch to in-app
        </button>
      </div>
    </form>

    <div v-if="result" class="space-y-2" data-testid="answer-result" :data-ok="result.ok">
      <p
        class="text-sm"
        :class="result.ok ? 'text-ok' : 'text-problem'"
        data-testid="answer-outcome"
      >
        {{ answerOutcome(result) }}
      </p>
      <ul v-if="result.fixes.length" class="space-y-0.5 text-xs text-ink-muted">
        <li v-for="(fix, i) in result.fixes" :key="i">fixed: {{ fix.message }}</li>
      </ul>
      <ul v-if="rows.length" class="space-y-1 text-xs">
        <li v-for="(row, i) in rows" :key="i" data-testid="answer-issue">
          <span
            class="font-mono"
            :class="row.advisory ? 'text-focus' : 'text-problem'"
            :title="row.path"
          >
            {{ row.label }}<template v-if="row.advisory"> (advisory)</template>
          </span>
          <span class="ml-2 text-ink">{{ row.message }}</span>
        </li>
      </ul>
      <button
        v-if="result.fixMessage"
        type="button"
        class="label-mono rounded-sm border border-focus/80 px-3 py-1 text-focus hover:bg-focus/10"
        data-testid="copy-fix"
        @click="copy(result.fixMessage, 'fix')"
      >
        {{ copied === 'fix' ? 'Copied' : 'Copy fix message' }}
      </button>
    </div>

    <ConflictNotice :error="error" :run-id="run.id" @reload="emit('changed')" />
    <p v-if="plainError" class="font-mono text-xs text-problem" data-testid="external-error">
      {{ plainError }}
    </p>
  </section>
</template>
