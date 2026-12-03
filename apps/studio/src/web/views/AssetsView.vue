<script setup lang="ts">
import type { AssetDetailDto, AssetSummaryDto, EventDto } from '@explainer-studio/shared';
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '#web/components/PageHeader.vue';
import PlannedPanel from '#web/components/PlannedPanel.vue';
import AssetLibrary from '#web/components/assets/AssetLibrary.vue';
import AssetUpload from '#web/components/assets/AssetUpload.vue';
import DraftQueue from '#web/components/assets/DraftQueue.vue';
import NewDraftForm from '#web/components/assets/NewDraftForm.vue';
import { useLiveRefresh } from '#web/composables/useLiveRefresh.ts';
import { listAssets, listDrafts, regenerateDraft } from '#web/http/assets.ts';
import { errorMessage } from '#web/http/client.ts';

/**
 * Assets (P1D.6, Phase 1D U9): the drafts queue (from runs' requests and by hand; bulk approve),
 * the approved library (search, previews, edit), and adding assets (upload an SVG, draft a new
 * one). Seeding from a topic list waits on P1C.13. Drafts are drawn by run-less worker jobs, so
 * the page listens to every event and reloads the queue when a job changes state.
 */
const TABS = [
  { id: 'drafts', label: 'Drafts' },
  { id: 'library', label: 'Library' },
  { id: 'add', label: 'Add' },
] as const;
type Tab = (typeof TABS)[number]['id'];

const route = useRoute();
const router = useRouter();
const tab = computed<Tab>(() => {
  const asked = route.query['tab'];
  return TABS.some((t) => t.id === asked) ? (asked as Tab) : 'drafts';
});
const show = (id: Tab) => void router.replace({ query: { ...route.query, tab: id } });

const drafts = ref<AssetDetailDto[]>([]);
const rejected = ref<AssetSummaryDto[]>([]);
const loaded = ref(false);
const error = ref<string | null>(null);
const notes = ref<Record<string, string>>({});
const library = ref<InstanceType<typeof AssetLibrary> | null>(null);

async function loadQueue() {
  try {
    [drafts.value, rejected.value] = await Promise.all([
      listDrafts(),
      listAssets({ status: 'rejected' }),
    ]);
    error.value = null;
  } catch (e) {
    error.value = errorMessage(e);
  } finally {
    loaded.value = true;
  }
}

onMounted(loadQueue);
useLiveRefresh({ all: true }, loadQueue, {
  when: (event: EventDto) => event.type === 'job_status' && event.runId === null,
});

async function regenerate(id: string) {
  try {
    await regenerateDraft(id, (notes.value[id] ?? '').trim());
    notes.value = { ...notes.value, [id]: '' };
    await loadQueue();
  } catch (e) {
    error.value = errorMessage(e);
  }
}

async function libraryChanged() {
  await loadQueue();
  await library.value?.load();
}
</script>

<template>
  <div class="space-y-6">
    <PageHeader title="Assets">
      <nav class="flex gap-1" data-testid="asset-tabs">
        <button
          v-for="t in TABS"
          :key="t.id"
          type="button"
          class="label-mono rounded-sm border px-3 py-1"
          :class="
            tab === t.id
              ? 'border-concept/80 text-concept'
              : 'border-line-strong text-ink-muted hover:text-ink'
          "
          :data-testid="`tab-${t.id}`"
          @click="show(t.id)"
        >
          {{ t.label
          }}<template v-if="t.id === 'drafts' && loaded"> ({{ drafts.length }})</template>
        </button>
      </nav>
    </PageHeader>
    <p v-if="error" class="font-mono text-xs text-problem">{{ error }}</p>

    <template v-if="tab === 'drafts'">
      <DraftQueue v-if="loaded" :drafts="drafts" @changed="loadQueue" />
      <details
        v-if="rejected.length"
        class="rounded border border-line px-3 py-2"
        data-testid="rejected-drafts"
      >
        <summary class="label-mono cursor-pointer text-ink-muted">
          Rejected ({{ rejected.length }})
        </summary>
        <ul class="mt-2 space-y-2">
          <li
            v-for="row in rejected"
            :key="row.id"
            class="flex flex-wrap items-center gap-2 text-sm"
            data-testid="rejected-row"
          >
            <span class="font-mono text-ink">{{ row.id }}</span>
            <span class="text-xs text-ink-faint">{{ row.description }}</span>
            <input
              v-model="notes[row.id]"
              placeholder="what to draw differently"
              class="min-w-48 flex-1 rounded-sm border border-line-strong bg-canvas px-2 py-1 text-xs"
            />
            <button
              type="button"
              class="label-mono rounded-sm border border-line-strong px-2 py-1 text-ink-muted hover:text-ink disabled:opacity-40"
              :disabled="!(notes[row.id] ?? '').trim()"
              @click="regenerate(row.id)"
            >
              Regenerate
            </button>
          </li>
        </ul>
      </details>
    </template>

    <AssetLibrary v-else-if="tab === 'library'" ref="library" />

    <div v-else class="grid gap-6 xl:grid-cols-2">
      <AssetUpload @added="libraryChanged" />
      <div class="space-y-6">
        <NewDraftForm @queued="loadQueue" />
        <PlannedPanel
          title="Seed from a topic list"
          note="Paste topics and draft the assets they need in one go: waits on P1C.13 (asset seeding), not built yet."
        />
        <p class="text-xs text-ink-faint" data-testid="logo-note">
          Logos are per video and supplied by you: fill a run's logo slots on its run page.
        </p>
      </div>
    </div>
  </div>
</template>
