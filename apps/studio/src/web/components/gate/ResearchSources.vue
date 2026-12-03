<script setup lang="ts">
import type { ResearchSourceStat } from '@explainer-studio/shared';
import { computed, ref } from 'vue';
import { fileUrl } from '#web/http/files.ts';
import {
  DERIVED_TITLE_NOTE,
  fetchDate,
  formatChars,
  omittedSummary,
  sourceHref,
  sourceLabel,
  sourceTitleProblem,
  thinReasons,
} from '#web/lib/research-gate.ts';

/**
 * Gate 1's source table: where each source came from, its status and fetch date, how much text
 * it gave (and how much of it is substance), the chunks sent against the total and what the
 * token budget left out, a THIN marker with why, and Re-fetch (the source again, then the
 * Researcher, with the note box's text as feedback). A title ingestion derived is marked, and
 * any source can be renamed while the run waits here (later agents read the new name).
 */
defineProps<{ sources: readonly ResearchSourceStat[]; canAct: boolean; busy: boolean }>();
const emit = defineEmits<{
  refetch: [sourceId: number];
  rename: [sourceId: number, title: string];
}>();

const renaming = ref<number | null>(null);
const typed = ref('');
const typedProblem = computed(() => sourceTitleProblem(typed.value));

function startRename(source: ResearchSourceStat) {
  renaming.value = source.sourceId;
  typed.value = source.title ?? '';
}

function saveRename(sourceId: number) {
  if (typedProblem.value) return;
  emit('rename', sourceId, typed.value.trim());
  renaming.value = null;
}
</script>

<template>
  <section
    id="item-sources"
    class="rounded border border-line bg-panel/60"
    data-testid="research-sources"
  >
    <h3 class="label-mono border-b border-line px-4 py-2 text-ink-muted">Sources</h3>
    <div class="overflow-x-auto">
      <table class="w-full text-left text-sm">
        <thead class="label-mono text-ink-faint">
          <tr class="border-b border-line">
            <th class="px-4 py-2 font-normal">Source</th>
            <th class="px-2 py-2 font-normal">Status</th>
            <th class="px-2 py-2 font-normal">Fetched</th>
            <th class="px-2 py-2 text-right font-normal">Chars (substance)</th>
            <th class="px-2 py-2 text-right font-normal">Chunks sent</th>
            <th class="px-4 py-2 font-normal"></th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="source in sources"
            :key="source.sourceId"
            class="border-b border-line/60 align-top last:border-0"
            data-testid="source-row"
            :data-source-id="source.sourceId"
          >
            <td class="max-w-md px-4 py-2">
              <div class="flex items-baseline gap-2">
                <span class="label-mono shrink-0 text-ink-faint">{{ source.kind }}</span>
                <a
                  v-if="sourceHref(source)"
                  :href="sourceHref(source)!"
                  target="_blank"
                  rel="noreferrer noopener"
                  class="min-w-0 break-words text-ink hover:text-concept"
                  >{{ sourceLabel(source) }}</a
                >
                <span v-else class="min-w-0 break-words text-ink">{{ sourceLabel(source) }}</span>
                <span
                  v-if="source.titleDerived"
                  class="label-mono shrink-0 rounded-sm border border-line px-1 text-ink-muted"
                  :title="DERIVED_TITLE_NOTE"
                  data-testid="source-title-derived"
                  >Derived title</span
                >
                <span
                  v-if="source.read && thinReasons(source.read)"
                  class="label-mono shrink-0 rounded-sm border border-focus/50 px-1 text-focus"
                  :title="thinReasons(source.read)!"
                  data-testid="source-thin"
                  >Thin</span
                >
              </div>
              <p v-if="source.titleDerived" class="text-xs text-ink-muted">
                {{ DERIVED_TITLE_NOTE }}
              </p>
              <form
                v-if="renaming === source.sourceId"
                class="mt-1 space-y-1"
                data-testid="source-rename-form"
                @submit.prevent="saveRename(source.sourceId)"
              >
                <div class="flex gap-2">
                  <input
                    v-model="typed"
                    class="min-w-0 flex-1 rounded-sm border border-line-strong bg-canvas px-2 py-0.5 text-sm text-ink"
                    aria-label="Source name"
                    data-testid="source-rename-input"
                  />
                  <button
                    type="submit"
                    class="label-mono rounded-sm border border-line-strong px-2 py-0.5 text-ink-muted hover:border-concept hover:text-concept disabled:opacity-40"
                    :disabled="!!typedProblem || busy"
                    data-testid="source-rename-save"
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    class="label-mono px-1 text-ink-faint hover:text-ink"
                    @click="renaming = null"
                  >
                    Cancel
                  </button>
                </div>
                <p
                  v-if="typedProblem"
                  class="text-xs text-problem"
                  data-testid="source-rename-problem"
                >
                  {{ typedProblem }}
                </p>
              </form>
              <p
                v-if="source.title && source.title !== source.origin"
                class="text-xs break-all text-ink-faint"
              >
                {{ source.origin }}
              </p>
              <p v-if="source.read && thinReasons(source.read)" class="text-xs text-focus">
                {{ thinReasons(source.read) }}
              </p>
              <p
                v-if="source.error"
                class="text-xs break-words text-problem"
                data-testid="source-error"
              >
                {{ source.error }}
              </p>
              <a
                v-if="source.read"
                :href="fileUrl(source.read.textPath)"
                target="_blank"
                class="label-mono text-ink-faint hover:text-ink"
                >Extracted text ↗</a
              >
            </td>
            <td
              class="label-mono px-2 py-2"
              :class="source.status === 'failed' ? 'text-problem' : 'text-ok'"
            >
              {{ source.read ? 'read' : source.status }}
            </td>
            <td
              class="px-2 py-2 font-mono text-xs whitespace-nowrap text-ink-muted"
              data-testid="source-fetched"
            >
              {{ fetchDate(source.extractedAt) }}
            </td>
            <td class="px-2 py-2 text-right font-mono text-xs text-ink-muted">
              <template v-if="source.read">
                {{ formatChars(source.read.chars) }}
                <span class="text-ink-faint"
                  >({{ formatChars(source.read.substantiveChars) }})</span
                >
              </template>
            </td>
            <td class="px-2 py-2 text-right font-mono text-xs text-ink-muted">
              <template v-if="source.read">
                {{ source.read.sentChunks }} / {{ source.read.chunks }}
                <details
                  v-if="omittedSummary(source.read)"
                  class="text-left"
                  data-testid="source-omitted"
                >
                  <summary class="cursor-pointer text-focus">
                    {{ omittedSummary(source.read) }}
                  </summary>
                  <ul class="mt-1 space-y-0.5 text-ink-faint">
                    <li v-for="chunk in source.read.omittedChunks" :key="chunk.id">
                      {{ chunk.id }} · {{ chunk.tokens }} tok
                    </li>
                  </ul>
                </details>
              </template>
            </td>
            <td class="space-y-1 px-4 py-2 text-right">
              <button
                v-if="source.read"
                type="button"
                class="label-mono block w-full rounded-sm border border-line-strong px-2 py-0.5 whitespace-nowrap text-ink-muted hover:border-concept hover:text-concept disabled:opacity-40"
                :disabled="!canAct || busy || renaming === source.sourceId"
                data-testid="source-rename"
                @click="startRename(source)"
              >
                Rename
              </button>
              <button
                type="button"
                class="label-mono block w-full rounded-sm border border-line-strong px-2 py-0.5 whitespace-nowrap text-ink-muted hover:border-concept hover:text-concept disabled:opacity-40"
                :disabled="!canAct || busy"
                data-testid="refetch"
                @click="emit('refetch', source.sourceId)"
              >
                Re-fetch
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>
