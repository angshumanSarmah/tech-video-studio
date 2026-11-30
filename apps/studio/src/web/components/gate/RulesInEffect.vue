<script setup lang="ts">
import type { GateId, MemoryRuleDto } from '@explainer-studio/shared';
import { computed, ref, watch } from 'vue';
import { errorMessage } from '#web/http/client.ts';
import { listRules } from '#web/http/memory.ts';
import { gateRuleAgents, rulesInEffect } from '#web/lib/gate-view.ts';

/**
 * "Rules in effect", folded: the active style rules that reach this gate's agents. `refreshKey`
 * changes when a rule may have changed (one accepted from a proposal card).
 */
const props = defineProps<{ gate: GateId; refreshKey: number }>();

const agents = computed(() => gateRuleAgents(props.gate));
const rules = ref<MemoryRuleDto[]>([]);
const error = ref<string | null>(null);

async function load() {
  if (agents.value.length === 0) return;
  try {
    rules.value = rulesInEffect(await listRules({ status: 'active' }), props.gate);
    error.value = null;
  } catch (e) {
    error.value = errorMessage(e);
  }
}
watch(() => [props.gate, props.refreshKey], load, { immediate: true });
</script>

<template>
  <details class="rounded border border-line bg-panel/60" data-testid="rules-in-effect">
    <summary class="label-mono cursor-pointer px-4 py-2 text-ink-muted">
      Rules in effect
      <span class="text-ink-faint">{{ agents.length ? rules.length : 'none' }}</span>
    </summary>
    <div class="border-t border-line px-4 py-3 text-sm">
      <p v-if="agents.length === 0" class="text-ink-faint" data-testid="rules-none">
        No style rule reaches the Researcher: these notes come from the sources alone.
      </p>
      <template v-else>
        <p class="mb-2 text-xs text-ink-faint">Reaching the {{ agents.join(', ') }}.</p>
        <p v-if="error" class="font-mono text-xs text-problem">{{ error }}</p>
        <p v-else-if="rules.length === 0" class="text-ink-faint">No active rules.</p>
        <ul v-else class="space-y-1">
          <li v-for="rule in rules" :key="rule.id" class="flex gap-2" data-testid="rule-in-effect">
            <span class="label-mono shrink-0 text-ink-faint">{{ rule.scope }}</span>
            <span class="text-ink">{{ rule.text }}</span>
          </li>
        </ul>
      </template>
    </div>
  </details>
</template>
