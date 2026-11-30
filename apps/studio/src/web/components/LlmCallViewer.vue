<script setup lang="ts">
import type { LlmCallDetailDto } from '@explainer-studio/shared';
import { ref, watch } from 'vue';
import { errorMessage } from '#web/http/client.ts';
import { getLlmCall } from '#web/http/runs.ts';
import { formatUsd } from '#web/lib/run-list.ts';
import { formatElapsed } from '#web/lib/run-page.ts';

/**
 * One LLM call as it was made: the messages it sent (the system prompt folded), the answer, the
 * reasoning (folded), tokens, cost, normalizer fixes and the error.
 */
const props = defineProps<{ callId: number }>();
const emit = defineEmits<{ close: [] }>();

const call = ref<LlmCallDetailDto | null>(null);
const error = ref<string | null>(null);

watch(
  () => props.callId,
  async (id) => {
    call.value = null;
    error.value = null;
    try {
      call.value = await getLlmCall(id);
    } catch (e) {
      error.value = errorMessage(e);
    }
  },
  { immediate: true },
);

const tokens = (n: number) => n.toLocaleString('en-US');
/** Every message open but the system prompt (the long, fixed part). */
const openByDefault = (role: string) => role !== 'system';
</script>

<template>
  <section
    class="space-y-3 rounded border border-concept/40 bg-canvas/60 p-4"
    data-testid="llm-call-viewer"
  >
    <div class="flex items-center gap-3">
      <h4 class="label-mono text-concept">LLM call #{{ callId }}</h4>
      <button
        type="button"
        class="label-mono ml-auto text-ink-muted hover:text-ink"
        data-testid="llm-call-close"
        @click="emit('close')"
      >
        Close
      </button>
    </div>
    <p v-if="error" class="font-mono text-xs text-problem">{{ error }}</p>
    <template v-if="call">
      <dl
        class="grid grid-cols-2 gap-x-6 gap-y-1 font-mono text-xs sm:grid-cols-4"
        data-testid="llm-call-stats"
      >
        <div>
          <dt class="text-ink-faint">role</dt>
          <dd>{{ call.role }} · {{ call.promptVersion }}</dd>
        </div>
        <div>
          <dt class="text-ink-faint">model</dt>
          <dd>{{ call.servedModel ?? call.model }}</dd>
        </div>
        <div>
          <dt class="text-ink-faint">attempt</dt>
          <dd>{{ call.attempt === 0 ? 'first' : `repair ${call.attempt}` }}</dd>
        </div>
        <div>
          <dt class="text-ink-faint">cost · time</dt>
          <dd data-testid="llm-call-cost">
            {{ formatUsd(call.costUsd) }}
            <template v-if="call.durationMs !== null">
              · {{ formatElapsed(call.durationMs) }}</template
            >
          </dd>
        </div>
        <div class="col-span-2 sm:col-span-4">
          <dt class="text-ink-faint">tokens</dt>
          <dd data-testid="llm-call-tokens">
            in {{ tokens(call.tokensInCached) }} cached + {{ tokens(call.tokensInUncached) }} · out
            {{ tokens(call.tokensOut) }}
            <template v-if="call.tokensReasoning > 0">
              ({{ tokens(call.tokensReasoning) }} reasoning)</template
            >
          </dd>
        </div>
      </dl>

      <p
        v-if="call.error"
        class="font-mono text-xs break-words text-problem"
        data-testid="llm-call-error"
      >
        {{ call.error }}
      </p>
      <ul v-if="call.normalizerFixes.length" class="space-y-0.5 font-mono text-xs text-ink-muted">
        <li v-for="(fix, i) in call.normalizerFixes" :key="i" data-testid="llm-call-fix">
          fix · {{ fix.kind }}<template v-if="fix.path"> at {{ fix.path }}</template
          >:
          {{ fix.message }}
        </li>
      </ul>
      <p v-for="path in call.unreadable" :key="path" class="font-mono text-xs text-problem">
        Could not read {{ path }}
      </p>

      <details
        v-for="(message, i) in call.messages ?? []"
        :key="i"
        :open="openByDefault(message.role)"
        class="rounded border border-line/60"
        data-testid="llm-call-message"
      >
        <summary class="label-mono cursor-pointer px-3 py-1.5 text-ink-muted">
          {{ message.role }} · {{ tokens(message.content.length) }} characters
        </summary>
        <pre
          class="max-h-96 overflow-auto px-3 pb-3 font-mono text-xs whitespace-pre-wrap text-ink"
          >{{ message.content }}</pre>
      </details>

      <template v-if="call.response">
        <details
          v-if="call.response.reasoningContent"
          class="rounded border border-line/60"
          data-testid="llm-call-reasoning"
        >
          <summary class="label-mono cursor-pointer px-3 py-1.5 text-ink-muted">
            reasoning · {{ tokens(call.response.reasoningContent.length) }} characters
          </summary>
          <pre
            class="max-h-96 overflow-auto px-3 pb-3 font-mono text-xs whitespace-pre-wrap text-ink-muted"
            >{{ call.response.reasoningContent }}</pre>
        </details>
        <details open class="rounded border border-concept/40" data-testid="llm-call-response">
          <summary class="label-mono cursor-pointer px-3 py-1.5 text-concept">
            response<template v-if="call.response.finishReason">
              · {{ call.response.finishReason }}</template
            >
          </summary>
          <pre
            class="max-h-96 overflow-auto px-3 pb-3 font-mono text-xs whitespace-pre-wrap text-ink"
            >{{ call.response.content ?? '(no answer)' }}</pre>
        </details>
      </template>
    </template>
  </section>
</template>
