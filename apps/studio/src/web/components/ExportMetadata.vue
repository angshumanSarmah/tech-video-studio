<script setup lang="ts">
import type { ExportDto, ExportMetadataDto, GateIssue } from '@explainer-studio/shared';
import { computed, ref, shallowRef, watch } from 'vue';
import { errorMessage } from '#web/http/client.ts';
import { regenerateExportMetadata, saveExportMetadata } from '#web/http/exports.ts';
import {
  copiedDescription,
  copiedTitle,
  draftChanged,
  metadataDraft,
  metadataRequest,
  metadataStateLine,
  titleCount,
  warningLine,
  type MetadataDraft,
} from '#web/lib/export-metadata.ts';

/**
 * An export's metadata (P1D.9): its 3 title options (pick one), description and hashtags, each
 * editable, saved whole; Copy title and Copy description (with the hashtags); Regenerate. A
 * new answer from the page's live reload replaces the draft only while it has no unsaved edits.
 */
const props = defineProps<{ item: ExportDto }>();

const saved = shallowRef<ExportMetadataDto | null>(props.item.metadata);
const draft = ref<MetadataDraft | null>(metadataDraft(saved.value));
const warnings = shallowRef<readonly GateIssue[]>([]);
const error = ref<string | null>(null);
const busy = ref(false);
const copied = ref<'title' | 'description' | null>(null);

const changed = computed(() => draft.value !== null && draftChanged(draft.value, saved.value));
const generating = computed(() => saved.value?.status === 'generating');

watch(
  () => props.item.metadata,
  (next) => {
    if (changed.value && next?.status !== 'generating') return;
    saved.value = next;
    draft.value = metadataDraft(next);
  },
);

async function save() {
  if (!draft.value) return;
  busy.value = true;
  try {
    const res = await saveExportMetadata(props.item.id, metadataRequest(draft.value));
    saved.value = res.metadata;
    draft.value = metadataDraft(res.metadata);
    warnings.value = res.warnings;
    error.value = null;
  } catch (e) {
    error.value = errorMessage(e);
  } finally {
    busy.value = false;
  }
}

async function regenerate() {
  busy.value = true;
  try {
    await regenerateExportMetadata(props.item.id);
    if (saved.value) saved.value = { ...saved.value, status: 'generating', titles: [] };
    draft.value = null;
    warnings.value = [];
    error.value = null;
  } catch (e) {
    error.value = errorMessage(e);
  } finally {
    busy.value = false;
  }
}

async function copy(what: 'title' | 'description') {
  if (!draft.value) return;
  const text = what === 'title' ? copiedTitle(draft.value) : copiedDescription(draft.value);
  try {
    await navigator.clipboard.writeText(text);
    copied.value = what;
  } catch (e) {
    error.value = `Could not copy: ${errorMessage(e)}`;
  }
}
</script>

<template>
  <section
    class="space-y-2 rounded border border-line bg-canvas/40 px-3 py-2"
    data-testid="export-metadata"
    :data-status="saved?.status ?? 'none'"
  >
    <div class="flex items-baseline gap-3">
      <h3 class="label-mono text-ink-muted">Upload metadata</h3>
      <p class="text-xs text-ink-faint" data-testid="metadata-state">
        {{ metadataStateLine(saved) }}
      </p>
      <button
        type="button"
        class="label-mono ml-auto text-ink-muted hover:text-ink disabled:opacity-50"
        :disabled="busy || generating"
        data-testid="metadata-regenerate"
        @click="regenerate"
      >
        Regenerate
      </button>
    </div>

    <template v-if="draft">
      <fieldset class="space-y-1">
        <legend class="label-mono text-ink-faint">Title (pick one)</legend>
        <label
          v-for="(_, i) in draft.titles"
          :key="i"
          class="flex items-center gap-2"
          data-testid="metadata-title"
        >
          <input
            v-model="draft.chosenTitle"
            type="radio"
            :name="`title-${item.id}`"
            :value="i"
            :aria-label="`Pick title ${i + 1}`"
            data-testid="metadata-title-pick"
          />
          <input
            v-model="draft.titles[i]"
            class="field flex-1 text-sm"
            :aria-label="`Title ${i + 1}`"
            data-testid="metadata-title-input"
          />
          <span
            class="label-mono w-12 text-right"
            :class="titleCount(draft.titles[i] ?? '').over ? 'text-problem' : 'text-ink-faint'"
            >{{ titleCount(draft.titles[i] ?? '').text }}</span
          >
        </label>
      </fieldset>
      <label class="block space-y-1">
        <span class="label-mono text-ink-faint">Description</span>
        <textarea
          v-model="draft.description"
          rows="5"
          class="field w-full text-sm"
          data-testid="metadata-description"
        />
      </label>
      <label class="block space-y-1">
        <span class="label-mono text-ink-faint">Hashtags</span>
        <input
          v-model="draft.hashtags"
          class="field w-full text-sm"
          data-testid="metadata-hashtags"
        />
      </label>
      <div class="flex flex-wrap items-center gap-3">
        <button
          type="button"
          class="label-mono rounded-sm border border-concept/60 px-3 py-1 text-concept hover:bg-concept/10 disabled:opacity-50"
          :disabled="busy || !changed"
          data-testid="metadata-save"
          @click="save"
        >
          Save
        </button>
        <button
          type="button"
          class="label-mono text-ink-muted hover:text-ink"
          data-testid="metadata-copy-title"
          @click="copy('title')"
        >
          {{ copied === 'title' ? 'Title copied' : 'Copy title' }}
        </button>
        <button
          type="button"
          class="label-mono text-ink-muted hover:text-ink"
          data-testid="metadata-copy-description"
          @click="copy('description')"
        >
          {{ copied === 'description' ? 'Description copied' : 'Copy description + hashtags' }}
        </button>
        <span v-if="changed" class="label-mono text-ink-faint">unsaved</span>
      </div>
    </template>

    <ul v-if="warnings.length > 0" class="space-y-0.5" data-testid="metadata-warnings">
      <li v-for="(w, i) in warnings" :key="i" class="text-xs text-problem">{{ warningLine(w) }}</li>
    </ul>
    <p v-if="error" class="font-mono text-xs text-problem" data-testid="metadata-error">
      {{ error }}
    </p>
  </section>
</template>
