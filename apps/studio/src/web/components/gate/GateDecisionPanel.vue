<script setup lang="ts">
import type { RegenerateTarget } from '@explainer-studio/shared';
import { ref } from 'vue';
import { canRedoExternally } from '#web/lib/external-stage.ts';
import { findingLabel, type BeatIndex, type RegenerateOption } from '#web/lib/gate-view.ts';
import JsonEditBox from './JsonEditBox.vue';

/**
 * A gate's decision area: the note box (sent as the decision's notes, or a regenerate's
 * feedback) with "Also propose a style rule from this note", the action bar (Approve, Edit as
 * JSON, Regenerate, Reject, asked once more) and, while editing, the JSON edit box. Only while
 * the run waits at the gate (`canAct`). Where the API allows it (P1C.14): approve and do the
 * next stage in an external chat model (G1, G2), and redo the Researcher or Director there.
 * "Fix automatically" shows only while the gate has blocking findings (the simple-review plan,
 * step 2); when no repair could touch them it is disabled and says so in one sentence.
 */
const notes = defineModel<string>('notes', { required: true });
const proposeRule = defineModel<boolean>('proposeRule', { required: true });
const json = defineModel<string | null>('json', { required: true });
defineProps<{
  canAct: boolean;
  busy: boolean;
  regenerate: readonly RegenerateOption[];
  issues: readonly { path: string; message: string }[];
  /** Names the beats an issue's path points at; the path itself is only a tooltip. */
  beats?: BeatIndex;
  /** What Approve says ("Approve final" at G4). */
  approveLabel?: string;
  /** "Approve and do the next stage externally", where an external stage follows the gate. */
  approveExternal?: { readonly label: string; readonly title: string } | null;
  /**
   * "Fix automatically" (the simple-review plan, step 2), while something blocks the gate:
   * `reason` is set when pressing it would do nothing, and the sentence is shown instead.
   */
  fix?: { readonly label: string; readonly title: string; readonly reason: string | null } | null;
}>();
const emit = defineEmits<{
  approve: [externalNext: boolean];
  fix: [];
  reject: [];
  regenerate: [target: RegenerateTarget, external: boolean];
  openEdit: [];
  saveEdit: [value: unknown];
}>();

const confirmingReject = ref(false);

function reject() {
  confirmingReject.value = false;
  emit('reject');
}
</script>

<template>
  <section
    class="space-y-3 rounded border border-line bg-panel/60 px-4 py-3"
    data-testid="gate-decision"
  >
    <label class="block space-y-1">
      <span class="label-mono text-ink-muted">Notes · feedback for a regenerate</span>
      <textarea
        v-model="notes"
        rows="3"
        maxlength="4000"
        class="field w-full"
        placeholder="Why you approve or reject, or what the rerun should change"
        data-testid="gate-notes"
      />
    </label>
    <label class="flex items-center gap-2 text-sm text-ink-muted">
      <input
        v-model="proposeRule"
        type="checkbox"
        :disabled="!notes.trim()"
        data-testid="propose-rule"
      />
      Also propose a style rule from this note
    </label>

    <div class="flex flex-wrap items-center gap-2" data-testid="gate-actions">
      <button
        type="button"
        class="label-mono rounded-sm border border-ok/80 px-3 py-1 text-ok hover:bg-ok/10 disabled:opacity-40"
        :disabled="!canAct || busy"
        data-testid="approve"
        @click="emit('approve', false)"
      >
        {{ approveLabel ?? 'Approve' }}
      </button>
      <button
        v-if="approveExternal"
        type="button"
        class="label-mono rounded-sm border border-ok/80 px-3 py-1 text-ok hover:bg-ok/10 disabled:opacity-40"
        :disabled="!canAct || busy"
        :title="approveExternal.title"
        data-testid="approve-external"
        @click="emit('approve', true)"
      >
        {{ approveExternal.label }}
      </button>
      <button
        v-if="fix"
        type="button"
        class="label-mono rounded-sm border border-focus/80 px-3 py-1 text-focus hover:bg-focus/10 disabled:opacity-40"
        :disabled="!canAct || busy || fix.reason !== null"
        :title="fix.title"
        data-testid="fix-automatically"
        @click="emit('fix')"
      >
        {{ fix.label }}
      </button>
      <button
        type="button"
        class="label-mono rounded-sm border border-concept/80 px-3 py-1 text-concept hover:bg-concept/10 disabled:opacity-40"
        :disabled="!canAct || busy || json !== null"
        data-testid="edit-json"
        @click="emit('openEdit')"
      >
        Edit (JSON)
      </button>
      <button
        v-for="option in regenerate"
        :key="option.target"
        type="button"
        class="label-mono rounded-sm border border-focus/80 px-3 py-1 text-focus hover:bg-focus/10 disabled:opacity-40"
        :disabled="!canAct || busy"
        :data-testid="`regenerate-${option.target}`"
        @click="emit('regenerate', option.target, false)"
      >
        {{ option.label }}
      </button>
      <template v-for="option in regenerate" :key="`${option.target}-external`">
        <button
          v-if="canRedoExternally(option.target)"
          type="button"
          class="label-mono rounded-sm border border-focus/80 px-3 py-1 text-focus hover:bg-focus/10 disabled:opacity-40"
          :disabled="!canAct || busy"
          title="The rerun waits for a chat model's answer to its prompt pack, the note as feedback."
          :data-testid="`regenerate-${option.target}-external`"
          @click="emit('regenerate', option.target, true)"
        >
          Redo externally
        </button>
      </template>
      <template v-if="confirmingReject">
        <span class="text-sm text-problem">Reject cancels the run.</span>
        <button
          type="button"
          class="label-mono rounded-sm border border-problem/80 bg-problem/10 px-3 py-1 text-problem disabled:opacity-40"
          :disabled="!canAct || busy"
          data-testid="reject-confirm"
          @click="reject"
        >
          Reject and cancel
        </button>
        <button
          type="button"
          class="label-mono text-ink-muted hover:text-ink"
          @click="confirmingReject = false"
        >
          Keep
        </button>
      </template>
      <button
        v-else
        type="button"
        class="label-mono ml-auto rounded-sm border border-problem/80 px-3 py-1 text-problem hover:bg-problem/10 disabled:opacity-40"
        :disabled="!canAct || busy"
        data-testid="reject"
        @click="confirmingReject = true"
      >
        Reject
      </button>
    </div>

    <p v-if="fix?.reason" class="text-sm text-ink-muted" data-testid="fix-reason">
      {{ fix.reason }}
    </p>

    <JsonEditBox
      v-if="json !== null"
      v-model="json"
      :issues="issues"
      :beats="beats"
      :busy="busy"
      :can-save="canAct"
      @save="(value) => emit('saveEdit', value)"
      @cancel="json = null"
    />
    <ul v-else-if="issues.length" class="space-y-1 text-xs" data-testid="decision-issues">
      <li v-for="(issue, i) in issues" :key="i">
        <span class="font-mono text-problem" :title="issue.path">{{
          findingLabel(issue.path, beats)
        }}</span>
        <span class="ml-2 text-ink">{{ issue.message }}</span>
      </li>
    </ul>
  </section>
</template>
