<script setup lang="ts">
import type { AssetDetailDto } from '@explainer-studio/shared';
import { computed, ref } from 'vue';
import { RouterLink } from 'vue-router';
import { approveDraft, regenerateDraft, rejectDraft } from '#web/http/assets.ts';
import { errorMessage } from '#web/http/client.ts';
import { fileUrl } from '#web/http/files.ts';
import {
  canApprove,
  draftStateLine,
  listFromText,
  listToText,
  requestLines,
  requestRunIds,
  shownDraftVariants,
} from '#web/lib/assets-page.ts';

/**
 * One draft in the queue: its state, who asked for it, every variant (newest round first; the
 * ones the sanitizer refused with their problems), the picked variant and a checkbox for bulk
 * approve; approve the picked variant with tags, regenerate with a note, or reject with a note.
 */
const props = defineProps<{ draft: AssetDetailDto; selected: boolean; picked: number | null }>();
const emit = defineEmits<{ toggle: []; pick: [variant: number]; changed: [line: string] }>();

const tags = ref(listToText(props.draft.tags));
const note = ref('');
const busy = ref(false);
const error = ref<string | null>(null);

const variants = computed(() => shownDraftVariants(props.draft));
const approvable = computed(() => canApprove(props.draft));
const busyDrawing = computed(() => props.draft.jobId !== null);
const lastNote = computed(() => props.draft.notes.at(-1) ?? null);

async function act(run: () => Promise<string>) {
  busy.value = true;
  error.value = null;
  try {
    emit('changed', await run());
  } catch (e) {
    error.value = errorMessage(e);
  } finally {
    busy.value = false;
  }
}

const approve = () =>
  act(async () => {
    const variant = props.picked!;
    await approveDraft(props.draft.id, { variant, tags: listFromText(tags.value.toLowerCase()) });
    return `${props.draft.id}: variant ${variant} approved.`;
  });
const regenerate = () =>
  act(async () => {
    await regenerateDraft(props.draft.id, note.value.trim());
    note.value = '';
    return `${props.draft.id}: drawn again with your note.`;
  });
const reject = () =>
  act(async () => {
    await rejectDraft(props.draft.id, note.value.trim());
    note.value = '';
    return `${props.draft.id}: rejected.`;
  });
</script>

<template>
  <article
    class="space-y-3 rounded border px-3 py-3"
    :class="selected ? 'border-concept/70 bg-concept/5' : 'border-line bg-panel'"
    data-testid="draft-card"
    :data-asset-id="draft.id"
    :data-state="draft.state"
  >
    <header class="flex items-start gap-3">
      <input
        type="checkbox"
        class="mt-1"
        :checked="selected"
        :disabled="!approvable"
        :aria-label="`Select ${draft.id}`"
        data-testid="draft-select"
        @change="emit('toggle')"
      />
      <div class="min-w-0 flex-1">
        <h3 class="font-mono text-sm text-ink">
          {{ draft.id }}
          <span class="label-mono ml-2 text-ink-faint">{{ draft.family }}</span>
        </h3>
        <p class="text-xs text-ink-muted">{{ draft.description }}</p>
        <p
          class="mt-1 text-xs"
          :class="draft.state === 'failed' ? 'text-problem' : 'text-ink-faint'"
          data-testid="draft-state"
        >
          {{ draftStateLine(draft) }}
        </p>
      </div>
      <div class="text-right text-xs text-ink-faint" data-testid="draft-requests">
        <p v-for="line in requestLines(draft)" :key="line">{{ line }}</p>
        <RouterLink
          v-for="runId in requestRunIds(draft)"
          :key="runId"
          :to="`/runs/${runId}`"
          class="label-mono text-concept hover:underline"
        >
          run #{{ runId }}
        </RouterLink>
      </div>
    </header>

    <ul v-if="variants.length" class="flex flex-wrap gap-2">
      <li v-for="v in variants" :key="v.number">
        <label
          class="flex w-32 cursor-pointer flex-col items-center gap-1 rounded-sm border px-1 py-1.5"
          :class="[
            picked === v.number ? 'border-ok/80' : 'border-line-strong',
            v.svgPath ? '' : 'cursor-not-allowed opacity-60',
          ]"
          data-testid="draft-variant"
          :data-variant="v.number"
        >
          <span class="inline-flex size-16 items-center justify-center rounded-sm bg-tile p-2">
            <img v-if="v.svgPath" :src="fileUrl(v.svgPath)" :alt="v.concept" class="size-full" />
            <span v-else class="label-mono text-problem">✗</span>
          </span>
          <span class="flex items-center gap-1 text-xs text-ink">
            <input
              type="radio"
              :name="`variant-${draft.id}`"
              :checked="picked === v.number"
              :disabled="!v.svgPath || busyDrawing"
              data-testid="variant-pick"
              @change="emit('pick', v.number)"
            />
            v{{ v.number }} · r{{ v.round }}
          </span>
          <span class="line-clamp-2 text-center text-[11px] text-ink-faint">{{ v.concept }}</span>
          <span
            v-if="!v.svgPath"
            class="line-clamp-2 text-center text-[11px] text-problem"
            :title="v.problems.join(' ')"
          >
            {{ v.problems[0] }}
          </span>
        </label>
      </li>
    </ul>
    <details v-if="draft.sheetPath" class="text-xs">
      <summary class="label-mono cursor-pointer text-ink-muted">Preview sheet</summary>
      <img
        :src="fileUrl(draft.sheetPath)"
        alt="Preview sheet"
        class="mt-2 max-w-full rounded-sm"
        data-testid="draft-sheet"
      />
    </details>
    <p v-if="lastNote" class="text-xs text-ink-faint">
      Last note ({{ lastNote.kind }}): {{ lastNote.text }}
    </p>

    <div class="flex flex-wrap items-center gap-2">
      <input
        v-model="tags"
        placeholder="tags, comma separated"
        class="w-56 rounded-sm border border-line-strong bg-canvas px-2 py-1 text-xs"
        data-testid="draft-tags"
      />
      <button
        type="button"
        class="label-mono rounded-sm border border-ok/80 px-2 py-1 text-ok hover:bg-ok/10 disabled:opacity-40"
        :disabled="busy || !approvable || picked === null"
        data-testid="draft-approve"
        @click="approve"
      >
        Approve v{{ picked ?? '–' }}
      </button>
      <input
        v-model="note"
        placeholder="note for regenerate or reject"
        class="min-w-48 flex-1 rounded-sm border border-line-strong bg-canvas px-2 py-1 text-xs"
        data-testid="draft-note"
      />
      <button
        type="button"
        class="label-mono rounded-sm border border-line-strong px-2 py-1 text-ink-muted hover:text-ink disabled:opacity-40"
        :disabled="busy || busyDrawing || !note.trim()"
        data-testid="draft-regenerate"
        @click="regenerate"
      >
        Regenerate
      </button>
      <button
        type="button"
        class="label-mono rounded-sm border border-problem/80 px-2 py-1 text-problem hover:bg-problem/10 disabled:opacity-40"
        :disabled="busy || busyDrawing || !note.trim() || draft.status !== 'draft'"
        data-testid="draft-reject"
        @click="reject"
      >
        Reject
      </button>
      <span class="label-mono text-ink-faint">${{ draft.costUsd.toFixed(4) }}</span>
    </div>
    <p v-if="error" class="font-mono text-xs text-problem" data-testid="draft-error">{{ error }}</p>
  </article>
</template>
