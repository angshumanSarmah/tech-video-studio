<script setup lang="ts">
import {
  TopicMatchSchema,
  type EventDto,
  type RunDetailDto,
  type TopicMatch,
} from '@explainer-studio/shared';
import { computed, nextTick, onScopeDispose, reactive, ref, shallowRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { z } from 'zod';
import CostMeter from '#web/components/CostMeter.vue';
import ExternalStagePanel from '#web/components/ExternalStagePanel.vue';
import LogoSlotsPanel from '#web/components/LogoSlotsPanel.vue';
import PageHeader from '#web/components/PageHeader.vue';
import PlannedPanel from '#web/components/PlannedPanel.vue';
import RunBanner from '#web/components/RunBanner.vue';
import RunControls from '#web/components/RunControls.vue';
import RunRow from '#web/components/RunRow.vue';
import RunSettingsPanel from '#web/components/RunSettingsPanel.vue';
import RunTimeline from '#web/components/RunTimeline.vue';
import SimilarTopics from '#web/components/SimilarTopics.vue';
import StatusBadge from '#web/components/StatusBadge.vue';
import WatchExport from '#web/components/WatchExport.vue';
import { useLiveRefresh } from '#web/composables/useLiveRefresh.ts';
import { errorMessage } from '#web/http/client.ts';
import type { EventStreamFilter } from '#web/http/events.ts';
import { getRun } from '#web/http/runs.ts';
import { waitingStage } from '#web/lib/external-stage.ts';
import { formatUsd, runActivity } from '#web/lib/run-list.ts';
import { editRepairNotice } from '#web/lib/run-page.ts';

/**
 * The run page (Phase 1D U3): what the run needs from you, its pipeline timeline (jobs expand to
 * their logs and LLM calls), the cost against the cap, its parts, sources and settings snapshot,
 * and Cancel / Rerun. One SSE stream for the whole video reloads the snapshot (debounced); only
 * progress is shown in place.
 */
const route = useRoute();
const router = useRouter();
const run = shallowRef<RunDetailDto | null>(null);
const error = ref<string | null>(null);

/** Earlier topics close to this run's, carried over from New run (`POST /api/runs`'s warnings). */
const warnings: TopicMatch[] =
  z.object({ warnings: z.array(TopicMatchSchema) }).safeParse(router.options.history.state).data
    ?.warnings ?? [];

const runId = computed(() => Number(route.params['id']));
/** Set once per run when it first loads, so a reload never reopens the stream. */
const filter = ref<EventStreamFilter | null>(null);
const progress = reactive<Record<number, { pct: number; message?: string | undefined }>>({});

async function load() {
  const id = runId.value;
  try {
    const loaded = await getRun(id);
    if (id !== runId.value) return;
    run.value = loaded;
    error.value = null;
    filter.value ??= { videoId: loaded.parentRunId ?? loaded.id, after: loaded.lastEventId };
  } catch (e) {
    error.value = errorMessage(e);
  }
}

watch(
  runId,
  () => {
    run.value = null;
    filter.value = null;
    void load();
  },
  { immediate: true },
);

function onEvent(event: EventDto) {
  if (event.type === 'progress' && event.jobId !== null) {
    progress[event.jobId] = { pct: event.payload.pct, message: event.payload.message };
  }
}
const live = useLiveRefresh(filter, load, { onEvent });

/** What a repair changed on the beats the person's last gate edit touched, if anything. */
const editRepair = computed(() => (run.value ? editRepairNotice(run.value.editRepair) : null));

/** The external stage the run waits at for a chat model's answer (P1D.11), else null. */
const external = computed(() => (run.value ? waitingStage(run.value) : null));
/** The banner's "Open the prompt pack" links here (`#external-stage`). */
watch(
  [() => route.hash, external],
  async ([hash, stage]) => {
    if (hash !== '#external-stage' || !stage) return;
    await nextTick();
    document.getElementById('external-stage')?.scrollIntoView?.({ block: 'start' });
  },
  { immediate: true },
);

/** Ticks once a second while the run moves, so running steps' times move with it. */
const now = ref(Date.now());
const ticker = setInterval(() => {
  if (run.value && ['queued', 'running'].includes(run.value.status)) now.value = Date.now();
}, 1000);
onScopeDispose(() => clearInterval(ticker));
watch(run, () => (now.value = Date.now()));
</script>

<template>
  <div class="space-y-6">
    <PageHeader :title="run ? run.topicTitle : `Run #${route.params['id']}`">
      <RouterLink :to="{ name: 'runs' }" class="label-mono text-ink-muted hover:text-ink">
        All runs
      </RouterLink>
    </PageHeader>
    <p v-if="error" class="font-mono text-xs text-problem" data-testid="run-error">{{ error }}</p>
    <SimilarTopics :matches="warnings" />

    <template v-if="run">
      <div class="flex flex-wrap items-center gap-4" data-testid="run-summary">
        <span class="font-mono text-ink-muted">#{{ run.id }}</span>
        <span v-if="run.part" class="label-mono text-concept" data-testid="run-part">
          Part {{ run.part.index }}/{{ run.part.count }} of
          <RouterLink :to="{ name: 'run', params: { id: run.parentRunId } }" class="hover:text-ink"
            >run #{{ run.parentRunId }}</RouterLink
          >
        </span>
        <span class="label-mono flex items-center gap-1.5 text-ink-faint">
          <span
            class="inline-block size-2 rounded-full"
            :style="{ backgroundColor: run.series.accentColour }"
          />
          {{ run.series.label }}
        </span>
        <StatusBadge :status="run.status" data-testid="run-status" />
        <span class="font-mono text-sm text-ink-muted" data-testid="run-activity">
          {{ runActivity(run) }}
        </span>
        <span class="font-mono text-sm text-ink-muted">{{ formatUsd(run.costUsd) }}</span>
        <WatchExport v-if="run.exportId !== null" :run-id="run.id" />
        <span class="label-mono ml-auto text-ink-faint" data-testid="stream-state">
          live: {{ live.state.value }}
        </span>
      </div>

      <RunBanner :run="run" @changed="load" />
      <ExternalStagePanel
        v-if="external"
        :key="`${run.id}:${external}`"
        :run="run"
        :stage="external"
        @changed="load"
      />

      <div class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div class="space-y-6">
          <section
            v-if="run.parts.length"
            class="rounded border border-line bg-panel/60"
            data-testid="run-parts"
          >
            <h3 class="label-mono border-b border-line px-4 py-2 text-ink-muted">Parts</h3>
            <RunRow v-for="part in run.parts" :key="part.id" :run="part" is-part />
          </section>
          <section
            v-if="editRepair"
            class="space-y-1 rounded border border-line bg-panel/60 px-4 py-3"
            data-testid="run-edit-repair"
          >
            <h3 class="label-mono text-ink-muted">{{ editRepair.heading }}</h3>
            <p
              v-for="line in editRepair.lines"
              :key="line"
              class="font-mono text-xs text-ink"
              data-testid="edit-repair-line"
            >
              ↻ {{ line }}
            </p>
          </section>
          <RunTimeline :run="run" :progress="progress" :now="now" />
          <RunSettingsPanel :run="run" @changed="load" />
        </div>
        <aside class="space-y-6">
          <CostMeter :run="run" />
          <section
            class="space-y-2 rounded border border-line bg-panel/60 px-4 py-3"
            data-testid="run-sources"
          >
            <h3 class="label-mono text-ink-muted">Sources</h3>
            <ul class="space-y-2 text-sm">
              <li v-for="source in run.sources" :key="source.id" data-testid="run-source">
                <div class="flex items-start gap-2">
                  <span class="min-w-0 flex-1 break-words text-ink">
                    {{ source.title ?? source.url ?? source.fileName ?? `Source #${source.id}` }}
                  </span>
                  <span
                    class="label-mono shrink-0"
                    :class="
                      source.status === 'failed'
                        ? 'text-problem'
                        : source.status === 'extracted'
                          ? 'text-ok'
                          : 'text-ink-faint'
                    "
                    >{{ source.status }}</span
                  >
                </div>
                <p v-if="source.error" class="font-mono text-xs break-words text-problem">
                  {{ source.error }}
                </p>
              </li>
            </ul>
          </section>
          <LogoSlotsPanel
            :run-id="run.id"
            :refresh-key="`${run.status}:${run.pipelineStep}`"
            @changed="load"
          />
          <RunControls :run="run" @changed="load" />
        </aside>
      </div>
    </template>

    <div class="grid gap-3 md:grid-cols-2">
      <PlannedPanel
        title="Custom element review"
        note="P1D.12: refine, compare and approve a custom element. Needs P1C.15, not built."
      />
    </div>
  </div>
</template>
