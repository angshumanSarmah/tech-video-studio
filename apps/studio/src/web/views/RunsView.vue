<script setup lang="ts">
import { computed, onMounted } from 'vue';
import PageHeader from '#web/components/PageHeader.vue';
import RunRow from '#web/components/RunRow.vue';
import { useLiveRefresh } from '#web/composables/useLiveRefresh.ts';
import { runSections, type RunGroup } from '#web/lib/run-list.ts';
import { useRunsStore } from '#web/stores/runs.ts';

/**
 * Every run, live: one unfiltered event stream; a status, job or gate event reloads the list
 * (debounced). Videos that wait for you come first; a multi-part video's parts sit under it.
 */
const runs = useRunsStore();
onMounted(() => runs.load());
const live = useLiveRefresh({ all: true }, () => runs.load());

const sections = computed(() => {
  const s = runSections(runs.items);
  return [
    { id: 'needs-you', title: 'Needs you', groups: s.needsYou },
    { id: 'in-progress', title: 'In progress', groups: s.inProgress },
    { id: 'finished', title: 'Finished', groups: s.finished },
  ].filter((section) => section.groups.length > 0);
});

const groupKey = (g: RunGroup) => g.run.id;
</script>

<template>
  <div class="space-y-8">
    <PageHeader title="Runs">
      <div class="flex items-center gap-5">
        <span class="label-mono text-ink-faint" data-testid="live-state">
          {{ live.state.value === 'open' ? 'live' : live.state.value }}
        </span>
        <RouterLink
          :to="{ name: 'new-run' }"
          class="label-mono rounded-sm border border-concept/60 px-3 py-1.5 text-concept hover:bg-concept/10"
        >
          New run
        </RouterLink>
      </div>
    </PageHeader>

    <p v-if="runs.error" class="font-mono text-xs text-problem" data-testid="runs-error">
      {{ runs.error }}
    </p>
    <p
      v-else-if="runs.items.length === 0 && !runs.loading"
      class="label-mono text-ink-faint"
      data-testid="runs-empty"
    >
      No runs yet
    </p>

    <section
      v-for="section in sections"
      :key="section.id"
      class="rounded border border-line bg-panel/80"
      :data-testid="`section-${section.id}`"
    >
      <h2 class="label-mono border-b border-line px-3 py-2 text-ink-muted">
        {{ section.title }} · {{ section.groups.length }}
      </h2>
      <div v-for="group in section.groups" :key="groupKey(group)" data-testid="run-group">
        <RunRow :run="group.run" />
        <RunRow v-for="part in group.parts" :key="part.id" :run="part" is-part />
      </div>
    </section>
  </div>
</template>
