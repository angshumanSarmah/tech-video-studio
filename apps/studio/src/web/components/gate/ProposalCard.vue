<script setup lang="ts">
import type { MemoryRuleDto } from '@explainer-studio/shared';
import { computed, ref, watch } from 'vue';
import { useJobEvents } from '#web/composables/useJobEvents.ts';
import { errorMessage } from '#web/http/client.ts';
import { listRules, updateRule } from '#web/http/memory.ts';
import { jobEnd, proposalState } from '#web/lib/proposal.ts';

/**
 * A style-rule proposal queued with a decision: follows its `propose_rule` job, then shows the
 * rule the Analyst proposed from that decision with Accept, Edit (accept a changed text) and
 * Reject, or the Analyst's "No rule (<reason>): …" line.
 */
const props = defineProps<{ jobId: number; eventId: number }>();
const emit = defineEmits<{ ruleChanged: [] }>();

const stream = useJobEvents(() => props.jobId);
const rules = ref<MemoryRuleDto[] | null>(null);
const editing = ref(false);
const text = ref('');
const busy = ref(false);
const error = ref<string | null>(null);

const finished = computed(() => jobEnd(stream.events.value).status !== 'running');
watch(finished, async (done) => {
  if (!done) return;
  try {
    rules.value = await listRules();
  } catch (e) {
    error.value = errorMessage(e);
  }
});

const state = computed(() => proposalState(stream.events.value, rules.value, props.eventId));
watch(state, (s) => {
  if (s.kind === 'rule' && !editing.value) text.value = s.rule.text;
});

async function decide(body: Parameters<typeof updateRule>[1]) {
  const s = state.value;
  if (s.kind !== 'rule') return;
  busy.value = true;
  error.value = null;
  try {
    const updated = await updateRule(s.rule.id, body);
    rules.value = (rules.value ?? []).map((r) => (r.id === updated.id ? updated : r));
    editing.value = false;
    emit('ruleChanged');
  } catch (e) {
    error.value = errorMessage(e);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section
    class="space-y-2 rounded border border-concept/40 bg-concept/5 px-4 py-3"
    data-testid="proposal-card"
    :data-state="state.kind"
  >
    <h3 class="label-mono text-concept">Style rule proposal</h3>
    <p v-if="state.kind === 'waiting'" class="text-sm text-ink-muted">
      The Analyst is reading your note…
    </p>
    <p v-else-if="state.kind === 'failed'" class="font-mono text-xs text-problem">
      {{ state.error }}
    </p>
    <p v-else-if="state.kind === 'no_rule'" class="text-sm text-ink-muted" data-testid="no-rule">
      {{ state.line }}
    </p>
    <p v-else-if="state.kind === 'missing'" class="text-sm text-ink-faint">
      The proposal finished; its rule is on the Memory page.
    </p>
    <template v-else>
      <div class="flex items-baseline gap-2">
        <span class="label-mono shrink-0 text-ink-faint">{{ state.rule.scope }}</span>
        <input
          v-if="editing && state.rule.status === 'proposed'"
          v-model="text"
          class="field flex-1"
          maxlength="160"
          data-testid="proposal-text"
        />
        <p v-else class="text-sm text-ink" data-testid="proposal-rule">{{ state.rule.text }}</p>
        <span class="label-mono shrink-0 text-ink-faint" data-testid="proposal-status">{{
          state.rule.status
        }}</span>
      </div>
      <p v-if="state.rule.reason" class="text-xs text-ink-faint">{{ state.rule.reason }}</p>
      <div v-if="state.rule.status === 'proposed'" class="flex gap-2">
        <button
          type="button"
          class="label-mono rounded-sm border border-ok/80 px-3 py-1 text-ok hover:bg-ok/10 disabled:opacity-50"
          :disabled="busy || (editing && !text.trim())"
          data-testid="proposal-accept"
          @click="decide(editing ? { action: 'accept', text: text.trim() } : { action: 'accept' })"
        >
          {{ editing ? 'Accept edited' : 'Accept' }}
        </button>
        <button
          v-if="!editing"
          type="button"
          class="label-mono rounded-sm border border-line-strong px-3 py-1 text-ink-muted hover:text-ink"
          data-testid="proposal-edit"
          @click="editing = true"
        >
          Edit
        </button>
        <button
          type="button"
          class="label-mono rounded-sm border border-problem/80 px-3 py-1 text-problem hover:bg-problem/10 disabled:opacity-50"
          :disabled="busy"
          data-testid="proposal-reject"
          @click="decide({ action: 'reject' })"
        >
          Reject
        </button>
      </div>
    </template>
    <p v-if="error" class="font-mono text-xs text-problem" data-testid="proposal-error">
      {{ error }}
    </p>
  </section>
</template>
