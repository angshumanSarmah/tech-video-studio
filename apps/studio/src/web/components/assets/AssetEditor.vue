<script setup lang="ts">
import {
  ASSET_FAMILIES,
  type AssetSummaryDto,
  type EditAssetResponse,
  type SvgCheckResponse,
} from '@explainer-studio/shared';
import { computed, ref, watch } from 'vue';
import { editAsset } from '#web/http/assets.ts';
import { errorMessage } from '#web/http/client.ts';
import { fileUrl, readFileText } from '#web/http/files.ts';
import { refusalLines } from '#web/lib/api-errors.ts';
import {
  editPatch,
  formOf,
  isEmptyPatch,
  provenance,
  type AssetForm,
} from '#web/lib/assets-page.ts';
import AssetPreview from './AssetPreview.vue';
import SvgField from './SvgField.vue';

/**
 * One approved asset: its previews, licence and source, and its details as a form (name,
 * family, tags, aliases, description) with its SVG text editable behind "Edit SVG" (live preview
 * through the sanitizer). Saving sends only what changed (`PUT /api/assets/:id`); a new SVG
 * makes its source `edited:…` and renders again the gates' stills that draw it.
 */
const props = defineProps<{ asset: AssetSummaryDto; version: number }>();
const emit = defineEmits<{ saved: [result: EditAssetResponse]; close: [] }>();

const form = ref<AssetForm>(formOf(props.asset));
const svgText = ref('');
const svgCheck = ref<SvgCheckResponse | null>(null);
const editingSvg = ref(false);
const saving = ref(false);
const error = ref<string | null>(null);
const issues = ref<string[]>([]);
const savedLine = ref<string | null>(null);

watch(
  () => props.asset,
  (asset) => {
    form.value = formOf(asset);
    editingSvg.value = false;
    svgText.value = '';
    error.value = null;
    issues.value = [];
  },
);

const src = computed(() =>
  props.asset.svgPath ? fileUrl(props.asset.svgPath, { version: props.version }) : null,
);
const patch = computed(() =>
  editPatch(props.asset, { ...form.value, svg: editingSvg.value ? svgText.value : null }),
);
const svgBlocked = computed(() => editingSvg.value && !svgCheck.value?.ok);
const canSave = computed(() => !saving.value && !isEmptyPatch(patch.value) && !svgBlocked.value);

async function editSvg() {
  error.value = null;
  try {
    svgText.value = props.asset.svgPath ? await readFileText(props.asset.svgPath) : '';
    editingSvg.value = true;
  } catch (e) {
    error.value = errorMessage(e);
  }
}

async function save() {
  saving.value = true;
  error.value = null;
  issues.value = [];
  savedLine.value = null;
  try {
    const result = await editAsset(props.asset.id, patch.value);
    savedLine.value = result.refreshed.length
      ? `Saved: runs ${result.refreshed.map((id) => `#${id}`).join(', ')} render again with it.`
      : 'Saved.';
    emit('saved', result);
  } catch (e) {
    issues.value = refusalLines(e, errorMessage);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <section
    class="space-y-4 rounded border border-line bg-panel px-4 py-3"
    data-testid="asset-editor"
  >
    <header class="flex items-start justify-between gap-3">
      <div class="min-w-0">
        <h2 class="truncate font-mono text-sm text-ink" data-testid="editor-id">{{ asset.id }}</h2>
        <p class="text-xs text-ink-faint" data-testid="editor-provenance">
          {{ provenance(asset) }}
        </p>
      </div>
      <button type="button" class="label-mono text-ink-muted hover:text-ink" @click="emit('close')">
        Close
      </button>
    </header>

    <AssetPreview v-if="!editingSvg" :src="src" :label="asset.name" />

    <div class="grid gap-3 sm:grid-cols-2">
      <label class="space-y-1">
        <span class="label-mono text-ink-muted">Name</span>
        <input
          v-model="form.name"
          class="w-full rounded-sm border border-line-strong bg-canvas px-2 py-1 text-sm"
          data-testid="edit-name"
        />
      </label>
      <label class="space-y-1">
        <span class="label-mono text-ink-muted">Family</span>
        <select
          v-model="form.family"
          class="w-full rounded-sm border border-line-strong bg-canvas px-2 py-1 text-sm"
          data-testid="edit-family"
        >
          <option v-for="family in ASSET_FAMILIES" :key="family" :value="family">
            {{ family }}
          </option>
        </select>
      </label>
      <label class="space-y-1">
        <span class="label-mono text-ink-muted">Tags (comma separated)</span>
        <input
          v-model="form.tags"
          class="w-full rounded-sm border border-line-strong bg-canvas px-2 py-1 text-sm"
          data-testid="edit-tags"
        />
      </label>
      <label class="space-y-1">
        <span class="label-mono text-ink-muted">Aliases (other ids for this glyph)</span>
        <input
          v-model="form.aliases"
          class="w-full rounded-sm border border-line-strong bg-canvas px-2 py-1 font-mono text-sm"
          data-testid="edit-aliases"
        />
      </label>
      <label class="space-y-1 sm:col-span-2">
        <span class="label-mono text-ink-muted">Description (one line)</span>
        <input
          v-model="form.description"
          class="w-full rounded-sm border border-line-strong bg-canvas px-2 py-1 text-sm"
          data-testid="edit-description"
        />
      </label>
    </div>

    <SvgField
      v-if="editingSvg"
      v-model="svgText"
      :label="asset.name"
      testid="edit-svg"
      @checked="svgCheck = $event"
    />
    <button
      v-else
      type="button"
      class="label-mono text-concept hover:underline"
      data-testid="edit-svg-open"
      @click="editSvg"
    >
      Edit SVG
    </button>

    <ul
      v-if="issues.length"
      class="space-y-0.5 font-mono text-xs text-problem"
      data-testid="editor-issues"
    >
      <li v-for="issue in issues" :key="issue">{{ issue }}</li>
    </ul>
    <p v-if="error" class="font-mono text-xs text-problem">{{ error }}</p>

    <footer class="flex items-center justify-end gap-3">
      <span v-if="savedLine" class="label-mono text-ok" data-testid="editor-saved">{{
        savedLine
      }}</span>
      <button
        type="button"
        class="label-mono rounded-sm border border-concept/80 px-3 py-1 text-concept hover:bg-concept/10 disabled:opacity-40"
        :disabled="!canSave"
        data-testid="editor-save"
        @click="save"
      >
        {{ saving ? 'Saving…' : 'Save' }}
      </button>
    </footer>
  </section>
</template>
