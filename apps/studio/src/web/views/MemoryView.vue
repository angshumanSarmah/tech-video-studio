<script setup lang="ts">
import {
  DEFAULT_USAGE_VIDEOS,
  type EventDto,
  type MemoryRuleDto,
  type UsageSummary,
} from '@explainer-studio/shared';
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '#web/components/PageHeader.vue';
import AddRuleForm from '#web/components/memory/AddRuleForm.vue';
import RuleCard from '#web/components/memory/RuleCard.vue';
import UsagePanel from '#web/components/memory/UsagePanel.vue';
import { useLiveRefresh } from '#web/composables/useLiveRefresh.ts';
import { errorMessage } from '#web/http/client.ts';
import { getUsage, listRules } from '#web/http/memory.ts';
import {
  activeByScope,
  agentLoads,
  rulesByStatus,
  USAGE_VIDEO_OPTIONS,
} from '#web/lib/memory-page.ts';

/**
 * Memory (P1D.8, Phase 1D U10): the proposed style rules to review (accept as they are or
 * edited, reject), the active rules by scope with how many reach each agent against its cap
 * (edit, switch off, delete), the inactive and rejected ones, a rule added by hand, and the usage
 * over the last N exported videos (`?videos=`). Proposals come from run-less Analyst jobs and
 * usage from final renders, so every `job_status` event reloads the page (debounced).
 */
const route = useRoute();
const router = useRouter();

const rules = ref<MemoryRuleDto[]>([]);
const usage = ref<UsageSummary | null>(null);
const error = ref<string | null>(null);
const loaded = ref(false);

const videos = computed(() => {
  const asked = Number(route.query['videos']);
  return (USAGE_VIDEO_OPTIONS as readonly number[]).includes(asked) ? asked : DEFAULT_USAGE_VIDEOS;
});
const setVideos = (n: number) => void router.replace({ query: { ...route.query, videos: n } });

/** Bumped per load: a slower, older answer (a live reload, the window before) is dropped. */
let asked = 0;

async function load() {
  const mine = ++asked;
  try {
    const [nextRules, nextUsage] = await Promise.all([listRules(), getUsage(videos.value)]);
    if (mine !== asked) return;
    rules.value = nextRules;
    usage.value = nextUsage;
    error.value = null;
  } catch (e) {
    if (mine === asked) error.value = errorMessage(e);
  } finally {
    if (mine === asked) loaded.value = true;
  }
}

onMounted(load);
watch(videos, load);
useLiveRefresh({ all: true }, load, { when: (event: EventDto) => event.type === 'job_status' });

const split = computed(() => rulesByStatus(rules.value));
const scopes = computed(() => activeByScope(split.value.active));
const loads = computed(() => agentLoads(split.value.active));
</script>

<template>
  <div class="space-y-8">
    <PageHeader title="Memory" />
    <p v-if="error" class="font-mono text-xs text-problem">{{ error }}</p>

    <template v-if="loaded">
      <section class="space-y-3" data-testid="proposed-rules">
        <h2 class="label-mono text-ink-muted">
          Proposed rules <span class="text-ink-faint">({{ split.proposed.length }})</span>
        </h2>
        <p
          v-if="split.proposed.length === 0"
          class="text-sm text-ink-faint"
          data-testid="proposed-empty"
        >
          Nothing to review. A note at a gate with "Also propose a style rule" sends one here.
        </p>
        <RuleCard v-for="rule in split.proposed" :key="rule.id" :rule="rule" @changed="load" />
      </section>

      <section class="space-y-3" data-testid="active-rules">
        <div class="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <h2 class="label-mono text-ink-muted">
            Active rules <span class="text-ink-faint">({{ split.active.length }})</span>
          </h2>
          <span
            v-for="agentLoad in loads"
            :key="agentLoad.agent"
            class="label-mono"
            :class="agentLoad.full ? 'text-problem' : 'text-ink-faint'"
            data-testid="agent-load"
            :data-agent="agentLoad.agent"
            >{{ agentLoad.agent }} {{ agentLoad.rules }}/{{ agentLoad.max }}</span
          >
        </div>
        <p
          v-if="split.active.length === 0"
          class="text-sm text-ink-faint"
          data-testid="active-empty"
        >
          No active rules: every agent works from its prompt alone.
        </p>
        <div
          v-for="group in scopes"
          :key="group.scope"
          class="space-y-2"
          data-testid="scope-group"
          :data-scope="group.scope"
        >
          <h3 class="label-mono text-concept">{{ group.scope }}</h3>
          <RuleCard v-for="rule in group.rules" :key="rule.id" :rule="rule" @changed="load" />
        </div>
        <AddRuleForm @added="load" />
      </section>

      <section v-if="split.inactive.length" class="space-y-2" data-testid="inactive-rules">
        <h2 class="label-mono text-ink-muted">Switched off ({{ split.inactive.length }})</h2>
        <RuleCard v-for="rule in split.inactive" :key="rule.id" :rule="rule" @changed="load" />
      </section>

      <details
        v-if="split.rejected.length"
        class="rounded border border-line px-3 py-2"
        data-testid="rejected-rules"
      >
        <summary class="label-mono cursor-pointer text-ink-muted">
          Rejected ({{ split.rejected.length }})
        </summary>
        <div class="mt-2 space-y-2">
          <RuleCard v-for="rule in split.rejected" :key="rule.id" :rule="rule" @changed="load" />
        </div>
      </details>

      <UsagePanel v-if="usage" :usage="usage" :videos="videos" @update:videos="setVideos" />
    </template>
  </div>
</template>
