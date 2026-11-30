<script setup lang="ts">
import type { RegenerateTarget } from '@explainer-studio/shared';
import { ref } from 'vue';
import { findingLabel, type BeatIndex, type RegenerateOption } from '#web/lib/gate-view.ts';
import JsonEditBox from './JsonEditBox.vue';

/**
 * A gate's decision area: the note box (sent as the decision's notes, or a regenerate's
 * feedback) with "Also propose a style rule from this note", the action bar (Approve, Edit as
 * JSON, Regenerate, Reject, asked once more) and, while editing, the JSON edit box. Only while
 * the run waits at the gate (`canAct`).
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
}>();
const emit = defineEmits<{
  approve: [];
  reject: [];
  regenerate: [target: RegenerateTarget];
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
        class="label-mono rounded-sm border border-ok/60 px-3 py-1 text-ok hover:bg-ok/10 disabled:opacity-40"
        :disabled="!canAct || busy"
        data-testid="approve"
        @click="emit('approve')"
      >
        {{ approveLabel ?? 'Approve' }}
      </button>
      <button
        type="button"
        class="label-mono rounded-sm border border-concept/60 px-3 py-1 text-concept hover:bg-concept/10 disabled:opacity-40"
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
        class="label-mono rounded-sm border border-focus/60 px-3 py-1 text-focus hover:bg-focus/10 disabled:opacity-40"
        :disabled="!canAct || busy"
        :data-testid="`regenerate-${option.target}`"
        @click="emit('regenerate', option.target)"
      >
        {{ option.label }}
      </button>
      <template v-if="confirmingReject">
        <span class="text-sm text-problem">Reject cancels the run.</span>
        <button
          type="button"
          class="label-mono rounded-sm border border-problem/60 bg-problem/10 px-3 py-1 text-problem disabled:opacity-40"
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
        class="label-mono ml-auto rounded-sm border border-problem/50 px-3 py-1 text-problem hover:bg-problem/10 disabled:opacity-40"
        :disabled="!canAct || busy"
        data-testid="reject"
        @click="confirmingReject = true"
      >
        Reject
      </button>
    </div>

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
