<script setup lang="ts">
import { ASSET_FAMILIES, type AssetFamily, type SvgCheckResponse } from '@explainer-studio/shared';
import { computed, ref, watch } from 'vue';
import { uploadAsset } from '#web/http/assets.ts';
import { errorMessage } from '#web/http/client.ts';
import { refusalLines } from '#web/lib/api-errors.ts';
import { idFromName, listFromText } from '#web/lib/assets-page.ts';
import SvgField from './SvgField.vue';

/**
 * Upload your own SVG (P1D.6): its text (typed, pasted or picked) checked live by the same
 * sanitizer the library uses, and its id (from the name until typed), name, family, tags and
 * licence; added approved (you are the reviewer).
 */
const emit = defineEmits<{ added: [id: string] }>();

const svg = ref('');
const check = ref<SvgCheckResponse | null>(null);
const name = ref('');
const id = ref('');
const idTyped = ref(false);
const family = ref<AssetFamily>('object');
const tags = ref('');
const licence = ref('LicenseRef-own');
const busy = ref(false);
const issues = ref<string[]>([]);
const added = ref<string | null>(null);

watch(name, (n) => {
  if (!idTyped.value) id.value = idFromName(n);
});

const ready = computed(() => !!check.value?.ok && !!name.value.trim() && !!id.value.trim());

async function add() {
  busy.value = true;
  issues.value = [];
  added.value = null;
  try {
    const result = await uploadAsset({
      svg: svg.value,
      id: id.value.trim(),
      name: name.value.trim(),
      family: family.value,
      tags: listFromText(tags.value.toLowerCase()),
      licence: licence.value.trim() || 'LicenseRef-own',
    });
    added.value = result.asset.id;
    emit('added', result.asset.id);
    svg.value = '';
    name.value = '';
    tags.value = '';
    idTyped.value = false;
  } catch (e) {
    issues.value = refusalLines(e, errorMessage);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section
    class="space-y-3 rounded border border-line bg-panel px-4 py-3"
    data-testid="asset-upload"
  >
    <h2 class="label-mono text-ink-muted">Upload your own SVG</h2>
    <SvgField
      v-model="svg"
      :label="name || 'New asset'"
      testid="upload-svg"
      @checked="check = $event"
    />
    <div class="grid gap-3 sm:grid-cols-3">
      <label class="space-y-1">
        <span class="label-mono text-ink-muted">Name</span>
        <input
          v-model="name"
          class="w-full rounded-sm border border-line-strong bg-canvas px-2 py-1 text-sm"
          data-testid="upload-name"
        />
      </label>
      <label class="space-y-1">
        <span class="label-mono text-ink-muted">Id</span>
        <input
          v-model="id"
          class="w-full rounded-sm border border-line-strong bg-canvas px-2 py-1 font-mono text-sm"
          data-testid="upload-id"
          @input="idTyped = true"
        />
      </label>
      <label class="space-y-1">
        <span class="label-mono text-ink-muted">Family</span>
        <select
          v-model="family"
          class="w-full rounded-sm border border-line-strong bg-canvas px-2 py-1 text-sm"
          data-testid="upload-family"
        >
          <option v-for="f in ASSET_FAMILIES" :key="f" :value="f">{{ f }}</option>
        </select>
      </label>
      <label class="space-y-1 sm:col-span-2">
        <span class="label-mono text-ink-muted">Tags (comma separated)</span>
        <input
          v-model="tags"
          class="w-full rounded-sm border border-line-strong bg-canvas px-2 py-1 text-sm"
          data-testid="upload-tags"
        />
      </label>
      <label class="space-y-1">
        <span class="label-mono text-ink-muted">Licence (SPDX)</span>
        <input
          v-model="licence"
          class="w-full rounded-sm border border-line-strong bg-canvas px-2 py-1 font-mono text-sm"
        />
      </label>
    </div>
    <ul
      v-if="issues.length"
      class="space-y-0.5 font-mono text-xs text-problem"
      data-testid="upload-issues"
    >
      <li v-for="issue in issues" :key="issue">{{ issue }}</li>
    </ul>
    <div class="flex items-center justify-end gap-3">
      <span v-if="added" class="label-mono text-ok" data-testid="upload-added"
        >{{ added }} added to the library</span
      >
      <button
        type="button"
        class="label-mono rounded-sm border border-concept/80 px-3 py-1 text-concept hover:bg-concept/10 disabled:opacity-40"
        :disabled="busy || !ready"
        data-testid="upload-add"
        @click="add"
      >
        Add to library
      </button>
    </div>
  </section>
</template>
