<script setup lang="ts">
import { TopicMatchSchema, type RunDetailDto, type TopicMatch } from '@explainer-studio/shared';
import { ref, shallowRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { z } from 'zod';
import PageHeader from '#web/components/PageHeader.vue';
import PlannedPanel from '#web/components/PlannedPanel.vue';
import SimilarTopics from '#web/components/SimilarTopics.vue';
import StatusBadge from '#web/components/StatusBadge.vue';
import { errorMessage } from '#web/http/client.ts';
import { getRun } from '#web/http/runs.ts';
import { formatUsd, runActivity } from '#web/lib/run-list.ts';

/** The run page's frame; its timeline, logs and controls are U3. */
const route = useRoute();
const router = useRouter();
const run = shallowRef<RunDetailDto | null>(null);

/** Earlier topics close to this run's, carried over from New run (`POST /api/runs`'s warnings). */
const warnings: TopicMatch[] =
  z.object({ warnings: z.array(TopicMatchSchema) }).safeParse(router.options.history.state).data
    ?.warnings ?? [];
const error = ref<string | null>(null);

watch(
  () => Number(route.params['id']),
  async (id) => {
    run.value = null;
    error.value = null;
    try {
      run.value = await getRun(id);
    } catch (e) {
      error.value = errorMessage(e);
    }
  },
  { immediate: true },
);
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
    <div v-if="run" class="flex flex-wrap items-center gap-4" data-testid="run-summary">
      <span class="font-mono text-ink-muted">#{{ run.id }}</span>
      <StatusBadge :status="run.status" />
      <span class="font-mono text-sm text-ink-muted">{{ runActivity(run) }}</span>
      <span class="font-mono text-sm text-ink-muted">{{ formatUsd(run.costUsd) }}</span>
    </div>
    <p class="label-mono text-ink-faint" data-testid="placeholder">
      Timeline, logs and controls: planned in U3
    </p>
    <div class="grid gap-3 md:grid-cols-2">
      <PlannedPanel
        title="Do this stage externally"
        note="P1D.11: prompt pack, paste back and import. Needs P1C.14 (external stages), not built."
      />
      <PlannedPanel
        title="Custom element review"
        note="P1D.12: refine, compare and approve a custom element. Needs P1C.15, not built."
      />
    </div>
  </div>
</template>
