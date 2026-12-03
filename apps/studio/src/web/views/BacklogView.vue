<script setup lang="ts">
import type { BacklogListResponse, EventDto } from '@explainer-studio/shared';
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '#web/components/PageHeader.vue';
import BacklogGroupCard from '#web/components/backlog/BacklogGroupCard.vue';
import { useLiveRefresh } from '#web/composables/useLiveRefresh.ts';
import { listBacklog } from '#web/http/backlog.ts';
import { errorMessage } from '#web/http/client.ts';
import { BACKLOG_FILTERS, type BacklogFilter } from '#web/lib/backlog-page.ts';

/**
 * Backlog (P1D.7, Phase 1D U11): every missing primitive asked for, by runs (the Director's and
 * the Generator's requests) and reference videos (the analyst's buildable items), one item per
 * name however it was spelled, ranked by how many distinct videos and requests asked, so the top
 * ones can be chosen; filtered by status (`?status=`). Requests come with runs and analyses, so
 * every `job_status` event reloads it.
 */
const route = useRoute();
const router = useRouter();

const backlog = ref<BacklogListResponse | null>(null);
const error = ref<string | null>(null);

const filter = computed<BacklogFilter>(() => {
  const asked = route.query['status'];
  return BACKLOG_FILTERS.some((f) => f === asked) ? (asked as BacklogFilter) : 'open';
});
const show = (f: BacklogFilter) => void router.replace({ query: { ...route.query, status: f } });
const total = computed(() =>
  backlog.value ? Object.values(backlog.value.counts).reduce((a, b) => a + b, 0) : 0,
);
const countOf = (f: BacklogFilter) => (f === 'all' ? total.value : (backlog.value?.counts[f] ?? 0));

let asked = 0;
async function load() {
  const mine = ++asked;
  try {
    const next = await listBacklog(filter.value === 'all' ? undefined : filter.value);
    if (mine !== asked) return;
    backlog.value = next;
    error.value = null;
  } catch (e) {
    if (mine === asked) error.value = errorMessage(e);
  }
}

onMounted(load);
watch(filter, load);
useLiveRefresh({ all: true }, load, { when: (event: EventDto) => event.type === 'job_status' });
</script>

<template>
  <div class="space-y-6">
    <PageHeader title="Backlog">
      <nav class="flex gap-1" data-testid="backlog-filters">
        <button
          v-for="f in BACKLOG_FILTERS"
          :key="f"
          type="button"
          class="label-mono rounded-sm border px-3 py-1"
          :class="
            filter === f
              ? 'border-concept/80 text-concept'
              : 'border-line-strong text-ink-muted hover:text-ink'
          "
          :data-testid="`backlog-filter-${f}`"
          @click="show(f)"
        >
          {{ f }} ({{ countOf(f) }})
        </button>
      </nav>
    </PageHeader>
    <p class="text-sm text-ink-faint">
      Missing primitives asked for by our runs and by reference videos, one item per name however it
      was spelled, most wanted first: by distinct videos asking, then requests. Planning, building
      or rejecting one sets every request for it.
    </p>
    <p v-if="error" class="font-mono text-xs text-problem">{{ error }}</p>
    <p
      v-if="backlog && backlog.items.length === 0"
      class="text-sm text-ink-faint"
      data-testid="backlog-empty"
    >
      Nothing {{ filter === 'all' ? 'in the backlog' : filter }} yet.
    </p>
    <div class="space-y-3" data-testid="backlog-list">
      <BacklogGroupCard
        v-for="(group, i) in backlog?.items ?? []"
        :key="group.key"
        :group="group"
        :rank="i + 1"
        @changed="load"
      />
    </div>
  </div>
</template>
