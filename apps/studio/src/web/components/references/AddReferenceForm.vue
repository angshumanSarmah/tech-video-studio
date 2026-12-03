<script setup lang="ts">
import { MAX_BREAKDOWN_CHARS } from '@explainer-studio/shared';
import { computed, ref } from 'vue';
import { errorMessage } from '#web/http/client.ts';
import { addReference } from '#web/http/references.ts';
import { refusalLines } from '#web/lib/api-errors.ts';
import { addProblems, parseNamesToAvoid } from '#web/lib/references-page.ts';

/**
 * Adds a reference video (P1D.7): its breakdown pasted (the analyst reads only this), an
 * optional working title, the names a plan must never reuse (one a line, `kind: name`), and
 * optional screenshots, kept for you and never sent to a model.
 */
const emit = defineEmits<{ added: [id: number]; cancel: [] }>();

const title = ref('');
const breakdown = ref('');
const namesText = ref('');
const screenshots = ref<File[]>([]);
const busy = ref(false);
const refused = ref<string[]>([]);

const names = computed(() => parseNamesToAvoid(namesText.value));
const problems = computed(() => addProblems(breakdown.value, names.value, screenshots.value));
const ready = computed(() => breakdown.value.trim().length > 0 && problems.value.length === 0);

function pick(event: Event) {
  screenshots.value = [...((event.target as HTMLInputElement).files ?? [])];
}

async function add() {
  busy.value = true;
  refused.value = [];
  try {
    const { id } = await addReference(
      {
        breakdown: breakdown.value.trim(),
        ...(title.value.trim() ? { title: title.value.trim() } : {}),
        ...(names.value.names.length ? { namesToAvoid: names.value.names } : {}),
      },
      screenshots.value,
    );
    emit('added', id);
  } catch (e) {
    refused.value = refusalLines(e, errorMessage);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section
    class="space-y-3 rounded border border-line bg-panel px-4 py-3"
    data-testid="add-reference"
  >
    <h2 class="label-mono text-ink-muted">Add a reference video</h2>
    <p class="text-xs text-ink-faint">
      Paste a breakdown of a video's structure. The Reference analyst maps it to our devices,
      patterns and layouts; what it cannot map goes to the Backlog. References show structure only:
      nothing here is ever copied into a video.
    </p>
    <label class="block space-y-1">
      <span class="label-mono text-ink-muted">Working title (optional)</span>
      <input
        v-model="title"
        maxlength="80"
        class="w-full rounded-sm border border-line-strong bg-canvas px-2 py-1 text-sm"
        data-testid="ref-title"
      />
    </label>
    <label class="block space-y-1">
      <span class="label-mono text-ink-muted"
        >Breakdown ({{ breakdown.trim().length.toLocaleString('en') }} /
        {{ MAX_BREAKDOWN_CHARS.toLocaleString('en') }})</span
      >
      <textarea
        v-model="breakdown"
        rows="12"
        class="w-full rounded-sm border border-line-strong bg-canvas px-2 py-1 font-mono text-xs"
        data-testid="ref-breakdown"
      />
    </label>
    <label class="block space-y-1">
      <span class="label-mono text-ink-muted"
        >Names to avoid (one a line; brand, person, title, example or phrase, e.g. "person:
        …")</span
      >
      <textarea
        v-model="namesText"
        rows="3"
        class="w-full rounded-sm border border-line-strong bg-canvas px-2 py-1 text-sm"
        data-testid="ref-names"
      />
    </label>
    <label class="block space-y-1">
      <span class="label-mono text-ink-muted"
        >Screenshots (optional; kept for you, never sent to a model)</span
      >
      <input
        type="file"
        multiple
        accept=".png,.jpg,.jpeg,.webp"
        class="text-xs"
        data-testid="ref-screenshots"
        @change="pick"
      />
    </label>
    <ul
      v-if="problems.length || refused.length"
      class="space-y-0.5 font-mono text-xs text-problem"
      data-testid="ref-problems"
    >
      <li v-for="p in [...problems, ...refused]" :key="p">{{ p }}</li>
    </ul>
    <div class="flex justify-end gap-3">
      <button
        type="button"
        class="label-mono text-ink-muted hover:text-ink"
        @click="emit('cancel')"
      >
        Cancel
      </button>
      <button
        type="button"
        class="label-mono rounded-sm border border-concept/80 px-3 py-1 text-concept hover:bg-concept/10 disabled:opacity-40"
        :disabled="busy || !ready"
        data-testid="ref-add"
        @click="add"
      >
        {{ busy ? 'Adding…' : 'Add and analyse' }}
      </button>
    </div>
  </section>
</template>
