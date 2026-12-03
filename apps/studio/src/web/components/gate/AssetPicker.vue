<script setup lang="ts">
import type { AssetSummaryDto } from '@explainer-studio/shared';
import { onBeforeUnmount, ref, watch } from 'vue';
import { errorMessage } from '#web/http/client.ts';
import { searchApprovedAssets } from '#web/http/assets.ts';
import AssetGlyph from './AssetGlyph.vue';

/**
 * Any approved asset, found by words (id, name, tags, aliases), for a swap. Searches as the
 * words are typed (debounced); picking one emits its id.
 */
defineProps<{ disabled: boolean }>();
const emit = defineEmits<{ pick: [id: string] }>();

/** Results shown at most. */
const SHOWN = 12;
const SEARCH_DEBOUNCE_MS = 250;

const query = ref('');
const results = ref<AssetSummaryDto[]>([]);
const error = ref<string | null>(null);
const searched = ref(false);
let timer: ReturnType<typeof setTimeout> | undefined;
let asked = 0;

async function search(q: string) {
  const mine = ++asked;
  try {
    const items = await searchApprovedAssets(q);
    if (mine !== asked) return;
    results.value = items.slice(0, SHOWN);
    error.value = null;
    searched.value = true;
  } catch (e) {
    if (mine === asked) error.value = errorMessage(e);
  }
}

watch(query, (q) => {
  clearTimeout(timer);
  const words = q.trim();
  if (!words) {
    results.value = [];
    searched.value = false;
    return;
  }
  timer = setTimeout(() => void search(words), SEARCH_DEBOUNCE_MS);
});
onBeforeUnmount(() => clearTimeout(timer));
</script>

<template>
  <div class="space-y-2" data-testid="asset-picker">
    <input
      v-model="query"
      type="search"
      placeholder="Search approved assets (id, name, tags)"
      class="w-full rounded-sm border border-line-strong bg-canvas px-2 py-1 text-sm text-ink placeholder:text-ink-faint"
      data-testid="asset-search"
    />
    <p v-if="error" class="font-mono text-xs text-problem">{{ error }}</p>
    <p
      v-else-if="searched && results.length === 0"
      class="text-xs text-ink-faint"
      data-testid="asset-search-empty"
    >
      No approved asset matches.
    </p>
    <ul v-if="results.length" class="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
      <li v-for="asset in results" :key="asset.id">
        <button
          type="button"
          class="flex w-full items-center gap-2 rounded-sm border border-line-strong px-1.5 py-1 text-left hover:bg-panel disabled:opacity-40"
          :disabled="disabled"
          data-testid="asset-search-result"
          :data-asset-id="asset.id"
          @click="emit('pick', asset.id)"
        >
          <AssetGlyph :path="asset.svgPath" :label="asset.name" size="sm" />
          <span class="min-w-0">
            <span class="block truncate font-mono text-xs text-ink">{{ asset.id }}</span>
            <span class="block truncate text-xs text-ink-faint">{{ asset.family }}</span>
          </span>
        </button>
      </li>
    </ul>
  </div>
</template>
