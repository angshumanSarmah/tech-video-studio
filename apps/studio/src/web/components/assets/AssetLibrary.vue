<script setup lang="ts">
import {
  ASSET_FAMILIES,
  type AssetFamily,
  type AssetSummaryDto,
  type EditAssetResponse,
} from '@explainer-studio/shared';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { listAssets } from '#web/http/assets.ts';
import { errorMessage } from '#web/http/client.ts';
import { fileUrl } from '#web/http/files.ts';
import { LIBRARY_PAGE } from '#web/lib/assets-page.ts';
import AssetEditor from './AssetEditor.vue';

/**
 * The approved library: searched by words (id, name, tags, aliases) and filtered by family on
 * the server, shown as tiles a page at a time; a tile opens its editor beside the grid.
 */
const SEARCH_DEBOUNCE_MS = 250;

const query = ref('');
const family = ref<AssetFamily | ''>('');
const items = ref<AssetSummaryDto[]>([]);
const loading = ref(true);
const error = ref<string | null>(null);
const shown = ref(LIBRARY_PAGE);
const selected = ref<AssetSummaryDto | null>(null);
/** Bumped per asset saved here, so its tile and preview load the new drawing. */
const versions = ref<Record<string, number>>({});
let timer: ReturnType<typeof setTimeout> | undefined;
let asked = 0;

async function load() {
  const mine = ++asked;
  loading.value = true;
  try {
    const found = await listAssets({
      status: 'approved',
      ...(family.value ? { family: family.value } : {}),
      ...(query.value.trim() ? { q: query.value } : {}),
    });
    if (mine !== asked) return;
    items.value = found;
    shown.value = LIBRARY_PAGE;
    error.value = null;
  } catch (e) {
    if (mine === asked) error.value = errorMessage(e);
  } finally {
    if (mine === asked) loading.value = false;
  }
}

onMounted(load);
watch(family, () => void load());
watch(query, () => {
  clearTimeout(timer);
  timer = setTimeout(() => void load(), SEARCH_DEBOUNCE_MS);
});
onBeforeUnmount(() => clearTimeout(timer));

const visible = computed(() => items.value.slice(0, shown.value));
const tileSrc = (asset: AssetSummaryDto) =>
  asset.svgPath ? fileUrl(asset.svgPath, { version: versions.value[asset.id] ?? 0 }) : null;

function saved(result: EditAssetResponse) {
  const { asset } = result;
  versions.value = { ...versions.value, [asset.id]: (versions.value[asset.id] ?? 0) + 1 };
  items.value = items.value.map((a) => (a.id === asset.id ? asset : a));
  selected.value = asset;
}

defineExpose({ load });
</script>

<template>
  <div class="space-y-4" data-testid="asset-library">
    <div class="flex flex-wrap items-center gap-3">
      <input
        v-model="query"
        type="search"
        placeholder="Search id, name, tags, aliases"
        class="w-72 rounded-sm border border-line-strong bg-canvas px-2 py-1 text-sm text-ink placeholder:text-ink-faint"
        data-testid="library-search"
      />
      <select
        v-model="family"
        class="rounded-sm border border-line-strong bg-canvas px-2 py-1 text-sm"
        data-testid="library-family"
      >
        <option value="">All families</option>
        <option v-for="f in ASSET_FAMILIES" :key="f" :value="f">{{ f }}</option>
      </select>
      <span class="label-mono text-ink-faint" data-testid="library-count">
        {{ loading ? 'loading…' : `${items.length} approved` }}
      </span>
    </div>
    <p v-if="error" class="font-mono text-xs text-problem">{{ error }}</p>

    <div class="flex items-start gap-4">
      <div class="min-w-0 flex-1 space-y-3">
        <p
          v-if="!loading && items.length === 0"
          class="text-sm text-ink-faint"
          data-testid="library-empty"
        >
          No approved asset matches.
        </p>
        <ul class="grid grid-cols-[repeat(auto-fill,minmax(7rem,1fr))] gap-2">
          <li v-for="asset in visible" :key="asset.id">
            <button
              type="button"
              class="flex w-full flex-col items-center gap-1 rounded-sm border px-1 py-2 hover:bg-panel"
              :class="selected?.id === asset.id ? 'border-concept/80' : 'border-line-strong'"
              :title="`${asset.name} · ${asset.tags.join(', ')}`"
              data-testid="library-tile"
              :data-asset-id="asset.id"
              @click="selected = asset"
            >
              <span
                class="inline-flex size-12 items-center justify-center rounded-sm bg-tile p-1.5"
              >
                <img
                  v-if="tileSrc(asset)"
                  :src="tileSrc(asset)!"
                  :alt="asset.name"
                  class="size-full"
                  loading="lazy"
                />
              </span>
              <span class="w-full truncate text-center font-mono text-[11px] text-ink">{{
                asset.id
              }}</span>
              <span class="label-mono text-ink-faint">{{ asset.family }}</span>
            </button>
          </li>
        </ul>
        <button
          v-if="items.length > shown"
          type="button"
          class="label-mono rounded-sm border border-line px-3 py-1 text-ink-muted hover:text-ink"
          data-testid="library-more"
          @click="shown += LIBRARY_PAGE"
        >
          Show more ({{ items.length - shown }} left)
        </button>
      </div>
      <AssetEditor
        v-if="selected"
        class="sticky top-0 w-[28rem] shrink-0"
        :asset="selected"
        :version="versions[selected.id] ?? 0"
        @saved="saved"
        @close="selected = null"
      />
    </div>
  </div>
</template>
