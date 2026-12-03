<script setup lang="ts">
import { MAX_RULE_CHARS, MEMORY_RULE_SCOPES, type MemoryRuleScope } from '@explainer-studio/shared';
import { computed, ref } from 'vue';
import { errorMessage } from '#web/http/client.ts';
import { addRule } from '#web/http/memory.ts';
import { refusalLines } from '#web/lib/api-errors.ts';

/** A rule written by hand: one line, a scope; active at once (refused past an agent's cap). */
const emit = defineEmits<{ added: [] }>();

const text = ref('');
const scope = ref<MemoryRuleScope>('scriptwriter');
const busy = ref(false);
const issues = ref<string[]>([]);

const ready = computed(() => {
  const t = text.value.trim();
  return t.length > 0 && t.length <= MAX_RULE_CHARS;
});

async function add() {
  busy.value = true;
  issues.value = [];
  try {
    await addRule({ scope: scope.value, text: text.value.trim() });
    text.value = '';
    emit('added');
  } catch (e) {
    issues.value = refusalLines(e, errorMessage);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section class="space-y-2" data-testid="add-rule">
    <h3 class="label-mono text-ink-muted">Add a rule by hand</h3>
    <div class="flex flex-wrap items-center gap-2">
      <select
        v-model="scope"
        class="rounded-sm border border-line-strong bg-canvas px-2 py-1 text-sm"
        data-testid="add-rule-scope"
      >
        <option v-for="s in MEMORY_RULE_SCOPES" :key="s" :value="s">{{ s }}</option>
      </select>
      <input
        v-model="text"
        :maxlength="MAX_RULE_CHARS"
        placeholder="One line the agent should follow from now on"
        class="min-w-72 flex-1 rounded-sm border border-line-strong bg-canvas px-2 py-1 text-sm"
        data-testid="add-rule-text"
        @keydown.enter="ready && !busy && add()"
      />
      <button
        type="button"
        class="label-mono rounded-sm border border-concept/80 px-3 py-1 text-concept hover:bg-concept/10 disabled:opacity-40"
        :disabled="busy || !ready"
        data-testid="add-rule-submit"
        @click="add"
      >
        Add
      </button>
    </div>
    <ul
      v-if="issues.length"
      class="space-y-0.5 font-mono text-xs text-problem"
      data-testid="add-rule-issues"
    >
      <li v-for="issue in issues" :key="issue">{{ issue }}</li>
    </ul>
  </section>
</template>
