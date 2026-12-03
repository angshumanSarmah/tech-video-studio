<script setup lang="ts">
import type { MissingAssetDto } from '@explainer-studio/shared';
import { computed, ref } from 'vue';
import { fileUrl } from '#web/http/files.ts';
import { draftLine, shownVariants } from '#web/lib/missing-assets.ts';
import AssetGlyph from './AssetGlyph.vue';
import AssetPicker from './AssetPicker.vue';

/**
 * One missing id at G3: the beats drawing it (each opens that beat), the Generator's request,
 * its draft (state, preview sheet, every variant's SVG) and the closest approved assets. Approve
 * a variant, swap every use to a suggestion or any approved id, or skip it with a note.
 */
const props = defineProps<{
  item: MissingAssetDto;
  /** Beats that draw it: its uses, and the beats that continue their boards. */
  drawing: readonly string[];
  canAct: boolean;
  busy: boolean;
  error: string | null;
}>();
const emit = defineEmits<{
  approve: [variant: number];
  swap: [to: string];
  skip: [note: string];
  selectBeat: [beatId: string];
}>();

const variants = computed(() => shownVariants(props.item.draft));
const sheetUrl = computed(() =>
  props.item.draft?.sheetPath ? fileUrl(props.item.draft.sheetPath) : null,
);
const continuing = computed(() => props.drawing.filter((b) => !props.item.beatIds.includes(b)));
const picking = ref(false);
const skipNote = ref('');
const disabled = computed(() => !props.canAct || props.busy);
</script>

<template>
  <li
    class="space-y-3 rounded border border-line bg-panel/40 p-3"
    data-testid="missing-asset"
    :data-asset-id="item.id"
  >
    <header class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <span class="font-mono text-sm text-ink">{{ item.id }}</span>
      <span class="text-xs text-ink-muted" data-testid="missing-asset-beats">
        on
        <button
          v-for="beatId in item.beatIds"
          :key="beatId"
          type="button"
          class="label-mono mr-1 text-concept hover:underline"
          @click="emit('selectBeat', beatId)"
        >
          {{ beatId }}
        </button>
        <template v-if="continuing.length">
          · also drawn on
          <button
            v-for="beatId in continuing"
            :key="beatId"
            type="button"
            class="label-mono mr-1 text-concept hover:underline"
            @click="emit('selectBeat', beatId)"
          >
            {{ beatId }}
          </button>
          (same board)
        </template>
      </span>
    </header>

    <p v-if="item.request" class="text-sm text-ink-muted" data-testid="missing-asset-request">
      <span class="label-mono mr-1 text-ink-faint">asked for</span>{{ item.request.description }}
      <span class="text-ink-faint"
        >({{ item.request.family }}; closest {{ item.request.closest }})</span
      >
    </p>
    <p v-else class="text-xs text-ink-faint" data-testid="missing-asset-request">
      No request from the Generator (the id came from an edit).
    </p>

    <section class="space-y-2" data-testid="missing-asset-draft">
      <p
        class="text-sm"
        :class="item.draft?.state === 'failed' ? 'text-problem' : 'text-ink'"
        data-testid="draft-line"
        :data-state="item.draft?.state ?? 'none'"
      >
        {{ draftLine(item.draft) }}
      </p>
      <ul v-if="variants.length" class="grid gap-2 sm:grid-cols-3">
        <li
          v-for="v in variants"
          :key="v.number"
          class="flex items-start gap-2 rounded-sm border border-line/70 p-2"
          data-testid="draft-variant"
          :data-variant="v.number"
        >
          <AssetGlyph :path="v.svgPath" :label="v.concept" />
          <span class="min-w-0 flex-1 space-y-1">
            <span class="block text-xs text-ink">
              <span class="label-mono mr-1 text-ink-faint">v{{ v.number }}</span
              >{{ v.concept }}
            </span>
            <span v-if="v.problems.length" class="block text-xs text-problem">{{
              v.problems.join(' ')
            }}</span>
            <button
              v-if="v.approvable"
              type="button"
              class="label-mono rounded-sm border border-ok/80 px-2 py-0.5 text-ok hover:bg-ok/10 disabled:opacity-40"
              :disabled="disabled"
              data-testid="approve-variant"
              @click="emit('approve', v.number)"
            >
              Approve v{{ v.number }}
            </button>
          </span>
        </li>
      </ul>
      <details v-if="sheetUrl" class="text-xs text-ink-muted">
        <summary class="label-mono cursor-pointer hover:text-ink">
          Preview sheet (each variant at three sizes, on a card and as an icon)
        </summary>
        <img
          :src="sheetUrl"
          alt="The draft's preview sheet"
          class="mt-2 max-w-full rounded-sm border border-line"
          data-testid="draft-sheet"
        />
      </details>
    </section>

    <section v-if="item.suggestions.length" class="space-y-1.5">
      <p class="label-mono text-ink-faint">Closest approved</p>
      <ul class="flex flex-wrap gap-2">
        <li v-for="s in item.suggestions" :key="s.id">
          <button
            type="button"
            class="flex items-center gap-2 rounded-sm border border-line-strong px-2 py-1 text-left hover:bg-panel disabled:opacity-40"
            :disabled="disabled"
            data-testid="swap-suggestion"
            :data-asset-id="s.id"
            @click="emit('swap', s.id)"
          >
            <AssetGlyph :path="s.svgPath" :label="s.name" size="sm" />
            <span class="font-mono text-xs text-ink">Swap to {{ s.id }}</span>
          </button>
        </li>
      </ul>
    </section>

    <div class="flex flex-wrap items-center gap-2">
      <button
        type="button"
        class="label-mono text-concept hover:underline"
        data-testid="swap-other"
        @click="picking = !picking"
      >
        {{ picking ? 'Close the search' : 'Swap to another approved asset…' }}
      </button>
      <span class="flex-1" />
      <input
        v-model="skipNote"
        type="text"
        placeholder="Why skip (optional)"
        class="w-48 rounded-sm border border-line-strong bg-canvas px-2 py-0.5 text-xs text-ink placeholder:text-ink-faint"
        data-testid="skip-note"
      />
      <button
        type="button"
        class="label-mono rounded-sm border border-line-strong px-2 py-0.5 text-ink-muted hover:text-ink disabled:opacity-40"
        :disabled="disabled"
        data-testid="skip-asset"
        @click="emit('skip', skipNote)"
      >
        Skip
      </button>
    </div>
    <AssetPicker v-if="picking" :disabled="disabled" @pick="(id) => emit('swap', id)" />
    <p v-if="error" class="font-mono text-xs text-problem" data-testid="missing-asset-error">
      {{ error }}
    </p>
  </li>
</template>
