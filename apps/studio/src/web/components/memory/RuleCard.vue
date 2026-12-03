<script setup lang="ts">
import {
  MAX_RULE_CHARS,
  MEMORY_RULE_SCOPES,
  type MemoryRuleDto,
  type MemoryRuleScope,
  type UpdateMemoryRuleRequest,
} from '@explainer-studio/shared';
import { computed, ref, watch } from 'vue';
import { RouterLink } from 'vue-router';
import { errorMessage } from '#web/http/client.ts';
import { deleteRule, updateRule } from '#web/http/memory.ts';
import { ruleSource } from '#web/lib/memory-page.ts';

/**
 * One style rule with the actions its status allows: a proposal is accepted (as it is, or with
 * its text or scope changed) or rejected; an active rule is edited, switched off or deleted; an
 * inactive one switched on again or deleted; a rejected one deleted. A delete is asked once
 * more. A refusal (an agent at its cap: 409) shows on the card.
 */
const props = defineProps<{ rule: MemoryRuleDto }>();
const emit = defineEmits<{ changed: [] }>();

const editing = ref(false);
const text = ref(props.rule.text);
const scope = ref<MemoryRuleScope>(props.rule.scope);
const confirmDelete = ref(false);
const busy = ref(false);
const error = ref<string | null>(null);

watch(
  () => props.rule,
  (rule) => {
    text.value = rule.text;
    scope.value = rule.scope;
    editing.value = false;
    confirmDelete.value = false;
  },
);

const changes = computed((): Pick<UpdateMemoryRuleRequest, 'text' | 'scope'> => ({
  ...(text.value.trim() !== props.rule.text ? { text: text.value.trim() } : {}),
  ...(scope.value !== props.rule.scope ? { scope: scope.value } : {}),
}));
const textOk = computed(() => {
  const t = text.value.trim();
  return t.length > 0 && t.length <= MAX_RULE_CHARS;
});

async function act(run: () => Promise<unknown>) {
  busy.value = true;
  error.value = null;
  try {
    await run();
    emit('changed');
  } catch (e) {
    error.value = errorMessage(e);
  } finally {
    busy.value = false;
  }
}

const accept = () => act(() => updateRule(props.rule.id, { action: 'accept', ...changes.value }));
const reject = () => act(() => updateRule(props.rule.id, { action: 'reject' }));
const save = () => act(() => updateRule(props.rule.id, changes.value));
const toggle = () =>
  act(() =>
    updateRule(props.rule.id, {
      action: props.rule.status === 'active' ? 'deactivate' : 'activate',
    }),
  );
const remove = () => act(() => deleteRule(props.rule.id));
</script>

<template>
  <article
    class="space-y-2 rounded border border-line bg-panel px-3 py-2"
    data-testid="rule-card"
    :data-rule-id="rule.id"
    :data-status="rule.status"
  >
    <div class="flex items-start gap-3">
      <span class="label-mono mt-0.5 shrink-0 text-concept" data-testid="rule-scope">{{
        rule.scope
      }}</span>
      <p v-if="!editing" class="min-w-0 flex-1 text-sm text-ink" data-testid="rule-text">
        {{ rule.text }}
      </p>
      <div v-else class="min-w-0 flex-1 space-y-1">
        <input
          v-model="text"
          :maxlength="MAX_RULE_CHARS"
          class="w-full rounded-sm border border-line-strong bg-canvas px-2 py-1 text-sm"
          data-testid="rule-edit-text"
        />
        <div class="flex items-center gap-2">
          <select
            v-model="scope"
            class="rounded-sm border border-line-strong bg-canvas px-2 py-0.5 text-xs"
            data-testid="rule-edit-scope"
          >
            <option v-for="s in MEMORY_RULE_SCOPES" :key="s" :value="s">{{ s }}</option>
          </select>
          <span class="label-mono text-ink-faint"
            >{{ text.trim().length }}/{{ MAX_RULE_CHARS }}</span
          >
        </div>
      </div>
    </div>
    <p class="text-xs text-ink-faint" data-testid="rule-source">
      {{ ruleSource(rule) }}
      <RouterLink
        v-if="rule.sourceRunId !== null"
        :to="`/runs/${rule.sourceRunId}`"
        class="label-mono ml-1 text-concept hover:underline"
        >open run</RouterLink
      >
    </p>
    <p v-if="rule.note" class="text-xs text-ink-muted" data-testid="rule-note">
      Note: “{{ rule.note }}”
    </p>
    <p v-if="rule.reason" class="text-xs text-ink-muted">Why: {{ rule.reason }}</p>

    <div class="flex flex-wrap items-center gap-2">
      <template v-if="rule.status === 'proposed'">
        <button
          type="button"
          class="label-mono rounded-sm border border-ok/80 px-2 py-0.5 text-ok hover:bg-ok/10 disabled:opacity-40"
          :disabled="busy || (editing && !textOk)"
          data-testid="rule-accept"
          @click="accept"
        >
          {{ editing ? 'Accept as edited' : 'Accept' }}
        </button>
        <button
          type="button"
          class="label-mono rounded-sm border border-problem/80 px-2 py-0.5 text-problem hover:bg-problem/10 disabled:opacity-40"
          :disabled="busy"
          data-testid="rule-reject"
          @click="reject"
        >
          Reject
        </button>
      </template>
      <template v-if="rule.status === 'active' && editing">
        <button
          type="button"
          class="label-mono rounded-sm border border-concept/80 px-2 py-0.5 text-concept hover:bg-concept/10 disabled:opacity-40"
          :disabled="busy || !textOk || Object.keys(changes).length === 0"
          data-testid="rule-save"
          @click="save"
        >
          Save
        </button>
      </template>
      <button
        v-if="rule.status === 'proposed' || rule.status === 'active'"
        type="button"
        class="label-mono text-ink-muted hover:text-ink"
        data-testid="rule-edit"
        @click="editing = !editing"
      >
        {{ editing ? 'Cancel edit' : 'Edit' }}
      </button>
      <button
        v-if="rule.status === 'active' || rule.status === 'inactive'"
        type="button"
        class="label-mono rounded-sm border border-line-strong px-2 py-0.5 text-ink-muted hover:text-ink disabled:opacity-40"
        :disabled="busy"
        data-testid="rule-toggle"
        @click="toggle"
      >
        {{ rule.status === 'active' ? 'Switch off' : 'Switch on' }}
      </button>
      <template v-if="rule.status !== 'proposed'">
        <button
          v-if="!confirmDelete"
          type="button"
          class="label-mono ml-auto text-ink-faint hover:text-problem"
          data-testid="rule-delete"
          @click="confirmDelete = true"
        >
          Delete
        </button>
        <span v-else class="ml-auto flex items-center gap-2 text-xs">
          <span class="text-problem">Delete for good?</span>
          <button
            type="button"
            class="label-mono rounded-sm border border-problem/80 px-2 py-0.5 text-problem disabled:opacity-40"
            :disabled="busy"
            data-testid="rule-delete-confirm"
            @click="remove"
          >
            Delete
          </button>
          <button type="button" class="label-mono text-ink-muted" @click="confirmDelete = false">
            Keep
          </button>
        </span>
      </template>
    </div>
    <p v-if="error" class="font-mono text-xs text-problem" data-testid="rule-error">{{ error }}</p>
  </article>
</template>
