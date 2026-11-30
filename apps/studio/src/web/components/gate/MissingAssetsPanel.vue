<script setup lang="ts">
import type {
  GateDto,
  MissingAssetDto,
  ResolveMissingAssetRequest,
  VideoSpec,
} from '@explainer-studio/shared';
import { computed, ref } from 'vue';
import { errorMessage } from '#web/http/client.ts';
import { resolveMissingAsset } from '#web/http/assets.ts';
import {
  beatsDrawing,
  progressLine,
  redrawProgress,
  resolutionLine,
  resolutionOf,
  type Resolution,
} from '#web/lib/missing-assets.ts';
import MissingAssetCard from './MissingAssetCard.vue';

/**
 * G3's missing assets (Phase 1D U5): each id the boards use that the library lacks (drawn as a
 * placeholder; the final render refuses it), resolved one at a time. What was resolved on this
 * page stays listed with its beats' stills as they are drawn again: approving a variant renders
 * the stills of the beats drawing it on the same subject, a swap is an edit that is curated and
 * then drawn. The page reloads the gate on the video's events, so this follows without a reload.
 */
const props = defineProps<{
  runId: number;
  items: readonly MissingAssetDto[];
  spec: VideoSpec;
  gate: GateDto;
  canAct: boolean;
  loadError: string | null;
}>();
const emit = defineEmits<{ changed: []; selectBeat: [beatId: string] }>();

const busy = ref<string | null>(null);
const errors = ref<Record<string, string>>({});
const resolutions = ref<Resolution[]>([]);

const resolved = computed(() =>
  resolutions.value.map((r) => {
    const progress = redrawProgress(r, props.gate);
    return { r, line: resolutionLine(r), progress, progressText: progressLine(progress) };
  }),
);
const shown = computed(() => props.items.length > 0 || resolutions.value.length > 0);

async function resolve(item: MissingAssetDto, request: ResolveMissingAssetRequest) {
  busy.value = item.id;
  errors.value = Object.fromEntries(Object.entries(errors.value).filter(([id]) => id !== item.id));
  try {
    const resolution = resolutionOf(item, request, props.spec, props.gate);
    await resolveMissingAsset(props.runId, item.id, request);
    resolutions.value = [...resolutions.value.filter((r) => r.assetId !== item.id), resolution];
    emit('changed');
  } catch (e) {
    errors.value = { ...errors.value, [item.id]: errorMessage(e) };
  } finally {
    busy.value = null;
  }
}

function skip(item: MissingAssetDto, note: string) {
  const trimmed = note.trim();
  void resolve(item, { action: 'skip', ...(trimmed ? { note: trimmed } : {}) });
}
</script>

<template>
  <section
    v-if="shown || loadError"
    class="space-y-2 rounded border border-focus/40 bg-focus/5 p-3"
    data-testid="missing-assets"
  >
    <header class="flex flex-wrap items-baseline gap-x-2">
      <h2 class="label-mono text-focus">Missing assets</h2>
      <p class="text-xs text-ink-muted">
        Drawn as placeholders; the final render is refused until each is approved or swapped.
      </p>
    </header>
    <p v-if="loadError" class="font-mono text-xs text-problem" data-testid="missing-assets-error">
      {{ loadError }}
    </p>

    <ul v-if="resolved.length" class="space-y-1" data-testid="missing-resolved">
      <li
        v-for="{ r, line, progress, progressText } in resolved"
        :key="r.assetId"
        class="rounded-sm border border-line/70 bg-canvas/60 px-2.5 py-1.5 text-xs"
        data-testid="resolved-asset"
        :data-asset-id="r.assetId"
        :data-done="progress.every((p) => p.redrawn)"
      >
        <p class="text-ink">{{ line }}</p>
        <p v-if="progressText" class="mt-0.5 flex flex-wrap gap-x-2 font-mono text-ink-muted">
          <span>{{ progressText }}</span>
          <span
            v-for="p in progress"
            :key="p.beatId"
            :class="p.redrawn ? 'text-ok' : 'text-ink-faint'"
            data-testid="redraw-beat"
            :data-beat-id="p.beatId"
            :data-redrawn="p.redrawn"
            >{{ p.redrawn ? '✓' : '…' }} {{ p.beatId }}</span
          >
        </p>
      </li>
    </ul>

    <ul v-if="items.length" class="space-y-2">
      <MissingAssetCard
        v-for="item in items"
        :key="item.id"
        :item="item"
        :drawing="beatsDrawing(spec, item.beatIds)"
        :can-act="canAct"
        :busy="busy !== null"
        :error="errors[item.id] ?? null"
        @approve="(variant) => resolve(item, { action: 'approve-draft', variant })"
        @swap="(to) => resolve(item, { action: 'swap', to })"
        @skip="(note) => skip(item, note)"
        @select-beat="(beatId) => emit('selectBeat', beatId)"
      />
    </ul>
  </section>
</template>
