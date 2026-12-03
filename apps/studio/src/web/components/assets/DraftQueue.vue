<script setup lang="ts">
import type { AssetDetailDto, BulkApproveResponse } from '@explainer-studio/shared';
import { computed, ref, watch } from 'vue';
import { bulkApprove } from '#web/http/assets.ts';
import { errorMessage } from '#web/http/client.ts';
import { bulkItems, chosenVariant, selectableIds } from '#web/lib/assets-page.ts';
import DraftCard from './DraftCard.vue';

/**
 * Pending drafts (from runs' requests and by hand): each with its variants and actions, and a
 * bulk bar to approve the selected drafts at once, each with its picked variant (the newest
 * round's first that passed, until another is picked). The result names any draft that could
 * not be approved, and why.
 */
const props = defineProps<{ drafts: readonly AssetDetailDto[] }>();
const emit = defineEmits<{ changed: [] }>();

const selected = ref<Set<string>>(new Set());
const picks = ref<Record<string, number>>({});
const busy = ref(false);
const error = ref<string | null>(null);
const result = ref<BulkApproveResponse | null>(null);
const line = ref<string | null>(null);

// A draft that left the queue (approved, rejected) or can no longer be approved leaves the selection.
watch(
  () => props.drafts,
  (drafts) => {
    const ok = new Set(selectableIds(drafts));
    selected.value = new Set([...selected.value].filter((id) => ok.has(id)));
  },
);

const items = computed(() => bulkItems(props.drafts, selected.value, picks.value));
const selectable = computed(() => selectableIds(props.drafts));
const allSelected = computed(
  () => selectable.value.length > 0 && selectable.value.every((id) => selected.value.has(id)),
);

function toggle(id: string) {
  const next = new Set(selected.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  selected.value = next;
}

function toggleAll() {
  selected.value = allSelected.value ? new Set() : new Set(selectable.value);
}

async function approveSelected() {
  busy.value = true;
  error.value = null;
  line.value = null;
  try {
    result.value = await bulkApprove({ items: items.value });
    selected.value = new Set();
    emit('changed');
  } catch (e) {
    error.value = errorMessage(e);
  } finally {
    busy.value = false;
  }
}

function changed(text: string) {
  line.value = text;
  result.value = null;
  emit('changed');
}
</script>

<template>
  <div class="space-y-4" data-testid="draft-queue">
    <div
      class="sticky top-0 z-10 flex flex-wrap items-center gap-3 rounded border border-line bg-canvas/95 px-3 py-2"
      data-testid="bulk-bar"
    >
      <label class="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          :checked="allSelected"
          :disabled="selectable.length === 0"
          data-testid="select-all"
          @change="toggleAll"
        />
        Select all ready ({{ selectable.length }})
      </label>
      <button
        type="button"
        class="label-mono rounded-sm border border-ok/80 px-3 py-1 text-ok hover:bg-ok/10 disabled:opacity-40"
        :disabled="busy || items.length === 0"
        data-testid="bulk-approve"
        @click="approveSelected"
      >
        {{ busy ? 'Approving…' : `Approve selected (${items.length})` }}
      </button>
      <span v-if="result" class="text-xs" data-testid="bulk-result">
        <span class="text-ok">{{ result.approved.length }} approved</span>
        <span v-if="result.failed.length" class="text-problem">
          · {{ result.failed.length }} not approved</span
        >
        <span v-if="result.refreshed.length" class="text-ink-faint">
          · runs {{ result.refreshed.map((id) => `#${id}`).join(', ') }} render again
        </span>
      </span>
      <span v-else-if="line" class="text-xs text-ink-faint" data-testid="draft-line">{{
        line
      }}</span>
    </div>
    <ul
      v-if="result?.failed.length"
      class="space-y-0.5 font-mono text-xs text-problem"
      data-testid="bulk-failed"
    >
      <li v-for="f in result.failed" :key="f.id">{{ f.id }}: {{ f.message }}</li>
    </ul>
    <p v-if="error" class="font-mono text-xs text-problem">{{ error }}</p>

    <p v-if="drafts.length === 0" class="text-sm text-ink-faint" data-testid="drafts-empty">
      No drafts are waiting for review.
    </p>
    <DraftCard
      v-for="draft in drafts"
      :key="draft.id"
      :draft="draft"
      :selected="selected.has(draft.id)"
      :picked="chosenVariant(draft, picks)"
      @toggle="toggle(draft.id)"
      @pick="picks = { ...picks, [draft.id]: $event }"
      @changed="changed"
    />
  </div>
</template>
