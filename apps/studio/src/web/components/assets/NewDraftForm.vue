<script setup lang="ts">
import { ASSET_FAMILIES, type AssetFamily } from '@explainer-studio/shared';
import { computed, ref } from 'vue';
import { createDraft } from '#web/http/assets.ts';
import { errorMessage } from '#web/http/client.ts';
import { refusalLines } from '#web/lib/api-errors.ts';

/**
 * "Draft new asset" (P1C.12): a name, family and one-line description queue the Asset drafter
 * (three variants, outside every run's cost cap); the draft then waits in the queue.
 */
const emit = defineEmits<{ queued: [id: string] }>();

const name = ref('');
const family = ref<AssetFamily>('object');
const description = ref('');
const busy = ref(false);
const issues = ref<string[]>([]);
const queued = ref<string | null>(null);

const ready = computed(() => !!name.value.trim() && !!description.value.trim());

async function draft() {
  busy.value = true;
  issues.value = [];
  queued.value = null;
  try {
    const { id } = await createDraft({
      name: name.value.trim(),
      family: family.value,
      description: description.value.trim(),
    });
    queued.value = id;
    name.value = '';
    description.value = '';
    emit('queued', id);
  } catch (e) {
    issues.value = refusalLines(e, errorMessage);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section class="space-y-3 rounded border border-line bg-panel px-4 py-3" data-testid="new-draft">
    <h2 class="label-mono text-ink-muted">Draft new asset</h2>
    <p class="text-xs text-ink-faint">
      The Asset drafter draws three variants in the house style; review them in the drafts queue.
    </p>
    <div class="grid gap-3 sm:grid-cols-3">
      <label class="space-y-1">
        <span class="label-mono text-ink-muted">Name</span>
        <input
          v-model="name"
          class="w-full rounded-sm border border-line-strong bg-canvas px-2 py-1 text-sm"
          data-testid="draft-name"
        />
      </label>
      <label class="space-y-1">
        <span class="label-mono text-ink-muted">Family</span>
        <select
          v-model="family"
          class="w-full rounded-sm border border-line-strong bg-canvas px-2 py-1 text-sm"
          data-testid="draft-family"
        >
          <option v-for="f in ASSET_FAMILIES" :key="f" :value="f">{{ f }}</option>
        </select>
      </label>
      <label class="space-y-1 sm:col-span-3">
        <span class="label-mono text-ink-muted">Description (one line: what it shows)</span>
        <input
          v-model="description"
          class="w-full rounded-sm border border-line-strong bg-canvas px-2 py-1 text-sm"
          data-testid="draft-description"
        />
      </label>
    </div>
    <ul
      v-if="issues.length"
      class="space-y-0.5 font-mono text-xs text-problem"
      data-testid="new-draft-issues"
    >
      <li v-for="issue in issues" :key="issue">{{ issue }}</li>
    </ul>
    <div class="flex items-center justify-end gap-3">
      <span v-if="queued" class="label-mono text-ok" data-testid="draft-queued"
        >{{ queued }} queued</span
      >
      <button
        type="button"
        class="label-mono rounded-sm border border-concept/80 px-3 py-1 text-concept hover:bg-concept/10 disabled:opacity-40"
        :disabled="busy || !ready"
        data-testid="draft-create"
        @click="draft"
      >
        Draft it
      </button>
    </div>
  </section>
</template>
