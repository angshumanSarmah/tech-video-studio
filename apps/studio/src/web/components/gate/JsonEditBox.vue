<script setup lang="ts">
import { computed } from 'vue';
import { findingLabel, type BeatIndex } from '#web/lib/gate-view.ts';
import { parseJsonDraft } from '#web/lib/json-draft.ts';

/**
 * The JSON edit: a plain textarea over the whole subject. It is parsed as it is typed and says
 * where it breaks (line, column and that line); the server's schema issues are listed by JSON
 * path beside it, so nothing typed is lost on a refused save.
 */
const text = defineModel<string>({ required: true });
defineProps<{
  issues: readonly { path: string; message: string }[];
  busy: boolean;
  canSave: boolean;
  /** Names the beats a path points at ("Beat b4"); the path itself is only a tooltip. */
  beats?: BeatIndex;
}>();
const emit = defineEmits<{ save: [value: unknown]; cancel: [] }>();

const parsed = computed(() => parseJsonDraft(text.value));
const brokenLine = computed(() => {
  const p = parsed.value;
  return !p.ok && p.line !== null ? (text.value.split('\n')[p.line - 1] ?? '') : null;
});

function save() {
  const p = parsed.value;
  if (p.ok) emit('save', p.value);
}
</script>

<template>
  <div class="space-y-2" data-testid="json-edit">
    <div class="grid gap-3" :class="issues.length ? 'lg:grid-cols-[minmax(0,1fr)_22rem]' : ''">
      <textarea
        v-model="text"
        spellcheck="false"
        class="field h-[28rem] w-full font-mono text-xs leading-relaxed"
        data-testid="json-text"
      />
      <ul
        v-if="issues.length"
        class="max-h-[28rem] space-y-1.5 overflow-y-auto rounded border border-problem/50 bg-problem/10 px-3 py-2"
        data-testid="json-issues"
      >
        <li class="label-mono text-problem">Not saved: fix these</li>
        <li v-for="(issue, i) in issues" :key="i" class="text-xs" data-testid="json-issue">
          <span class="block font-mono text-problem" :title="issue.path">{{
            findingLabel(issue.path, beats)
          }}</span>
          <span class="text-ink">{{ issue.message }}</span>
        </li>
      </ul>
    </div>
    <p v-if="!parsed.ok" class="font-mono text-xs text-problem" data-testid="json-parse-error">
      <template v-if="parsed.line !== null"
        >Line {{ parsed.line }}, column {{ parsed.column }}: </template
      >{{ parsed.message }}
      <span v-if="brokenLine !== null" class="mt-1 block whitespace-pre text-ink-muted">{{
        brokenLine
      }}</span>
    </p>
    <div class="flex gap-2">
      <button
        type="button"
        class="label-mono rounded-sm border border-concept/80 px-3 py-1 text-concept hover:bg-concept/10 disabled:opacity-50"
        :disabled="!parsed.ok || busy || !canSave"
        data-testid="json-save"
        @click="save"
      >
        Save edit
      </button>
      <button
        type="button"
        class="label-mono rounded-sm border border-line-strong px-3 py-1 text-ink-muted hover:text-ink"
        data-testid="json-cancel"
        @click="emit('cancel')"
      >
        Close without saving
      </button>
    </div>
  </div>
</template>
