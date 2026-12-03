<script setup lang="ts">
import type { EventDto, ReferenceDetailDto, ReferenceSummaryDto } from '@explainer-studio/shared';
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '#web/components/PageHeader.vue';
import StatusBadge from '#web/components/StatusBadge.vue';
import AddReferenceForm from '#web/components/references/AddReferenceForm.vue';
import ReferenceDetail from '#web/components/references/ReferenceDetail.vue';
import { useLiveRefresh } from '#web/composables/useLiveRefresh.ts';
import { errorMessage } from '#web/http/client.ts';
import { getReference, listReferences } from '#web/http/references.ts';

/**
 * References (P1D.7, Phase 1D U11): the reference videos (seeded and pasted) beside the one
 * picked (`?ref=<id>`): its record, what it sent to the Backlog, its screenshots and breakdown.
 * "Add a reference" pastes a breakdown; the analyst's run-less job brings it to ready (or
 * failed), so every run-less `job_status` event reloads the page.
 */
const route = useRoute();
const router = useRouter();

const items = ref<ReferenceSummaryDto[]>([]);
const detail = ref<ReferenceDetailDto | null>(null);
const error = ref<string | null>(null);
const adding = ref(false);

const picked = computed(() => {
  const id = Number(route.query['ref']);
  return Number.isInteger(id) && id > 0 ? id : null;
});
const pick = (id: number) => {
  adding.value = false;
  void router.replace({ query: { ...route.query, ref: id } });
};

let asked = 0;
async function load() {
  const mine = ++asked;
  try {
    const list = await listReferences();
    const id = picked.value ?? list[0]?.id ?? null;
    const shown = id === null ? null : await getReference(id);
    if (mine !== asked) return;
    items.value = list;
    detail.value = shown;
    error.value = null;
  } catch (e) {
    if (mine === asked) error.value = errorMessage(e);
  }
}

onMounted(load);
watch(picked, load);
useLiveRefresh({ all: true }, load, {
  when: (event: EventDto) => event.type === 'job_status' && event.runId === null,
});

async function added(id: number) {
  adding.value = false;
  pick(id);
  await load();
}
</script>

<template>
  <div class="space-y-6">
    <PageHeader title="References">
      <button
        type="button"
        class="label-mono rounded-sm border border-concept/80 px-3 py-1 text-concept hover:bg-concept/10"
        data-testid="ref-add-open"
        @click="adding = true"
      >
        Add a reference
      </button>
    </PageHeader>
    <p v-if="error" class="font-mono text-xs text-problem">{{ error }}</p>

    <div class="grid gap-6 lg:grid-cols-[20rem_minmax(0,1fr)]">
      <ul class="space-y-1" data-testid="ref-list">
        <li v-for="item in items" :key="item.id">
          <button
            type="button"
            class="w-full rounded-sm border px-3 py-2 text-left hover:bg-panel"
            :class="
              detail?.id === item.id && !adding
                ? 'border-concept/80 bg-panel'
                : 'border-line-strong'
            "
            data-testid="ref-row"
            :data-ref-id="item.id"
            :data-status="item.status"
            @click="pick(item.id)"
          >
            <span class="block text-sm text-ink">{{ item.title }}</span>
            <span class="mt-1 flex flex-wrap items-center gap-2">
              <StatusBadge :status="item.status" />
              <span class="label-mono text-ink-faint">{{ item.origin }}</span>
              <span v-if="item.topicClass" class="label-mono text-ink-faint">{{
                item.topicClass
              }}</span>
              <span class="label-mono text-ink-faint">{{ item.devices.length }} devices</span>
            </span>
          </button>
        </li>
        <li v-if="items.length === 0" class="text-sm text-ink-faint" data-testid="ref-empty">
          No references yet.
        </li>
      </ul>

      <AddReferenceForm v-if="adding" @added="added" @cancel="adding = false" />
      <ReferenceDetail v-else-if="detail" :detail="detail" @changed="load" />
    </div>
  </div>
</template>
