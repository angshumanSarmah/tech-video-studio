<script setup lang="ts">
import type { ExportDto } from '@explainer-studio/shared';
import { nextTick, onMounted, ref, shallowRef } from 'vue';
import { useRoute } from 'vue-router';
import ExportMetadata from '#web/components/ExportMetadata.vue';
import ExportPlayer from '#web/components/ExportPlayer.vue';
import PageHeader from '#web/components/PageHeader.vue';
import { useLiveRefresh } from '#web/composables/useLiveRefresh.ts';
import { errorMessage } from '#web/http/client.ts';
import { listExports } from '#web/http/exports.ts';
import { fileUrl } from '#web/http/files.ts';
import { exportedAt, exportFacts, uploadTitle } from '#web/lib/exports.ts';

/**
 * Finished videos (P1D.9, Phase 1D U6), newest first: each with its poster, title, series, part,
 * length and cost, the MP4 and SRT to download (served as the files are on disk), its upload
 * metadata (title options, description, hashtags: edit, copy, regenerate; an export from before
 * metadata has its title to copy instead), and its run. Its poster plays it in `ExportPlayer`. Live: a final that
 * ends adds its row. `#export-<id>` (G4's link) scrolls to that video and marks it.
 */
const route = useRoute();
const items = shallowRef<readonly ExportDto[]>([]);
const loaded = ref(false);
const error = ref<string | null>(null);
const copied = ref<number | null>(null);
const playing = shallowRef<ExportDto | null>(null);

async function load() {
  try {
    items.value = await listExports();
    error.value = null;
  } catch (e) {
    error.value = errorMessage(e);
  } finally {
    loaded.value = true;
  }
}

onMounted(async () => {
  await load();
  await nextTick();
  if (route.hash)
    document.getElementById(route.hash.slice(1))?.scrollIntoView?.({ block: 'center' });
});
const live = useLiveRefresh({ all: true }, load);

async function copyTitle(e: ExportDto) {
  try {
    await navigator.clipboard.writeText(uploadTitle(e));
    copied.value = e.id;
  } catch (err) {
    error.value = `Could not copy the title: ${errorMessage(err)}`;
  }
}
</script>

<template>
  <div class="space-y-6">
    <PageHeader title="Exports">
      <span class="label-mono text-ink-faint" data-testid="live-state">
        {{ live.state.value === 'open' ? 'live' : live.state.value }}
      </span>
    </PageHeader>

    <p v-if="error" class="font-mono text-xs text-problem" data-testid="exports-error">
      {{ error }}
    </p>
    <p
      v-if="loaded && items.length === 0 && !error"
      class="label-mono text-ink-faint"
      data-testid="exports-empty"
    >
      No exported videos yet: approve a run's G4 draft to render its final.
    </p>

    <ul class="space-y-3">
      <li
        v-for="e in items"
        :id="`export-${e.id}`"
        :key="e.id"
        class="flex gap-4 rounded border bg-panel/80 p-3"
        :class="route.hash === `#export-${e.id}` ? 'border-concept/70' : 'border-line'"
        data-testid="export-row"
        :data-run-id="e.runId"
      >
        <button
          type="button"
          class="group relative w-24 shrink-0 cursor-pointer"
          :aria-label="`Play ${uploadTitle(e)}`"
          data-testid="export-play"
          @click="playing = e"
        >
          <img
            v-if="e.thumbnailPath"
            :src="fileUrl(e.thumbnailPath, { version: e.createdAt })"
            :alt="`Poster of ${uploadTitle(e)}`"
            class="aspect-[9/16] w-full rounded-sm border border-line bg-media object-contain group-hover:border-concept/70"
            data-testid="export-thumbnail"
          />
          <span
            v-else
            class="flex aspect-[9/16] w-full items-center justify-center rounded-sm border border-dashed border-line text-center text-[10px] text-ink-faint group-hover:border-concept/70"
            >no poster</span
          >
          <span
            class="label-mono absolute inset-x-0 bottom-1 mx-auto w-fit rounded-sm bg-canvas/90 px-1.5 text-concept"
            >▶ Play</span
          >
        </button>
        <div class="min-w-0 flex-1 space-y-1.5">
          <p class="label-mono flex items-center gap-1.5 text-ink-muted">
            <span
              class="inline-block size-2 rounded-full"
              :style="{ backgroundColor: e.series.accentColour }"
            />
            {{ e.series.label }}
          </p>
          <h2 class="text-lg font-semibold text-ink" data-testid="export-title">
            {{ uploadTitle(e) }}
          </h2>
          <p class="label-mono text-ink-muted" data-testid="export-facts">
            {{ exportFacts(e) }} · {{ exportedAt(e.createdAt) }}
          </p>
          <div class="flex flex-wrap items-center gap-3 pt-1">
            <a
              :href="fileUrl(e.mp4Path, { download: true })"
              class="label-mono rounded-sm border border-concept/80 px-3 py-1 text-concept hover:bg-concept/10"
              data-testid="download-mp4"
              >Download MP4</a
            >
            <a
              :href="fileUrl(e.srtPath, { download: true })"
              class="label-mono rounded-sm border border-line-strong px-3 py-1 text-ink-muted hover:text-ink"
              data-testid="download-srt"
              >Download SRT</a
            >
            <button
              v-if="!e.metadata"
              type="button"
              class="label-mono text-ink-muted hover:text-ink"
              data-testid="copy-title"
              @click="copyTitle(e)"
            >
              {{ copied === e.id ? 'Title copied' : 'Copy title' }}
            </button>
            <RouterLink
              :to="{ name: 'run', params: { id: e.runId } }"
              class="label-mono ml-auto text-ink-faint hover:text-ink"
              >Run #{{ e.runId }}</RouterLink
            >
          </div>
          <ExportMetadata v-if="e.metadata" :item="e" />
        </div>
      </li>
    </ul>
    <ExportPlayer v-if="playing" :item="playing" @close="playing = null" />
  </div>
</template>
