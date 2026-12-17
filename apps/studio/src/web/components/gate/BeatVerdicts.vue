<script setup lang="ts">
import type { BeatVerdict } from '@explainer-studio/shared';
import { ref, watch } from 'vue';
import CuratorBadge from './CuratorBadge.vue';

/**
 * The plain review screen (the simple-review plan, step 4): one sentence per beat that still
 * blocks the gate after the automatic fix, in words, with no code, owner or path in it, and two
 * things to do about it — "Fix again" (the same automatic fix, on the beats that block) and, for
 * the review's judgement only, "Accept anyway": a one-line reason, then the approval. The codes,
 * owners, evidence and the Curator's own fix stay here, folded under the sentence. Advisory
 * findings are not listed: they stay as small badges on their beat.
 */
const props = defineProps<{
  verdicts: readonly BeatVerdict[];
  /** "Fix again", as the gate's own fix reports itself; null hides it, `reason` disables it. */
  fix: { readonly title: string; readonly reason: string | null } | null;
  /** Why no reason can waive what blocks; null when "Accept anyway" is allowed. */
  overrideRefusal: string | null;
  canAct: boolean;
  busy: boolean;
}>();
const emit = defineEmits<{ fix: []; accept: [reason: string] }>();

/** The beat whose reason box is open, and what is typed in it. */
const accepting = ref<string | null>(null);
const reason = ref('');

watch(
  () => props.verdicts.map((v) => v.beatId).join(),
  () => {
    accepting.value = null;
    reason.value = '';
  },
);

function open(verdict: BeatVerdict) {
  accepting.value = verdict.beatId ?? '';
  reason.value = '';
}

const key = (verdict: BeatVerdict) => verdict.beatId ?? '';
</script>

<template>
  <section
    v-if="verdicts.length"
    class="space-y-2 rounded border border-problem/50 bg-problem/10 px-4 py-3"
    data-testid="beat-verdicts"
  >
    <p class="label-mono text-problem">
      {{
        verdicts.length === 1
          ? 'One thing still needs you'
          : `${verdicts.length} things still need you`
      }}
    </p>
    <ul class="space-y-2">
      <li
        v-for="verdict in verdicts"
        :key="key(verdict)"
        class="space-y-1.5 rounded-sm border border-line bg-panel/60 px-3 py-2"
        data-testid="beat-verdict"
        :data-beat-id="key(verdict)"
        :data-waivable="verdict.waivable"
      >
        <p class="text-sm text-ink" data-testid="verdict-sentence">{{ verdict.sentence }}</p>

        <div class="flex flex-wrap items-center gap-2">
          <button
            v-if="fix"
            type="button"
            class="label-mono rounded-sm border border-focus/80 px-3 py-1 text-focus hover:bg-focus/10 disabled:opacity-40"
            :disabled="!canAct || busy || fix.reason !== null"
            :title="fix?.title"
            data-testid="verdict-fix"
            @click="emit('fix')"
          >
            Fix again
          </button>
          <button
            v-if="verdict.waivable"
            type="button"
            class="label-mono rounded-sm border border-ok/80 px-3 py-1 text-ok hover:bg-ok/10 disabled:opacity-40"
            :disabled="!canAct || busy || overrideRefusal !== null"
            :title="overrideRefusal ?? 'Approve anyway, with one line on why.'"
            data-testid="verdict-accept"
            @click="open(verdict)"
          >
            Accept anyway
          </button>
        </div>

        <div
          v-if="accepting === key(verdict)"
          class="space-y-1.5"
          data-testid="verdict-accept-reason"
        >
          <label class="block space-y-1">
            <span class="label-mono text-ink-muted">Why this ships as it is</span>
            <input
              v-model="reason"
              maxlength="400"
              class="field w-full"
              placeholder="One line: why you accept this"
              data-testid="verdict-reason"
            />
          </label>
          <div class="flex flex-wrap items-center gap-2">
            <button
              type="button"
              class="label-mono rounded-sm border border-ok/80 bg-ok/10 px-3 py-1 text-ok disabled:opacity-40"
              :disabled="!canAct || busy || reason.trim() === ''"
              data-testid="verdict-accept-confirm"
              @click="emit('accept', reason.trim())"
            >
              Accept and approve
            </button>
            <button
              type="button"
              class="label-mono text-ink-muted hover:text-ink"
              data-testid="verdict-accept-cancel"
              @click="accepting = null"
            >
              Keep reviewing
            </button>
          </div>
        </div>

        <details class="text-xs" data-testid="verdict-detail">
          <summary class="label-mono cursor-pointer text-ink-faint hover:text-ink">
            What the review said
          </summary>
          <ul class="mt-1.5 space-y-1.5">
            <CuratorBadge v-for="(badge, i) in verdict.badges" :key="i" :badge="badge" />
          </ul>
        </details>
      </li>
    </ul>

    <p v-if="fix?.reason" class="text-sm text-ink-muted" data-testid="verdict-fix-reason">
      {{ fix.reason }}
    </p>
    <p
      v-if="overrideRefusal && verdicts.some((v) => v.waivable)"
      class="text-sm text-ink-muted"
      data-testid="verdict-accept-refusal"
    >
      {{ overrideRefusal }}
    </p>
  </section>
</template>
