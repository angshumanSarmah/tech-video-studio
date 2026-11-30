<script setup lang="ts">
import type { FixField, ScriptEdit } from '@explainer-studio/shared';
import { computed } from 'vue';
import { findingLabel, type BeatIndex } from '#web/lib/gate-view.ts';
import { shownTag, type SceneBeat, type ShownIssue } from '#web/lib/scenes-gate.ts';
import CuratorBadge from './CuratorBadge.vue';
import RegenerateBeat from './RegenerateBeat.vue';

/**
 * One beat at G3: its still, then its script (narration, headline and tags editable in place
 * while the run waits here; stat cards, formula, command and source as written), what the
 * Curator left on it with evidence and fix, the findings the last save reported on it
 * (`anchor_word_removed` and the like), and "Regenerate this beat". Clicking the still opens it
 * full size.
 */
const props = defineProps<{
  beat: SceneBeat;
  stillUrl: string | null;
  edit: ScriptEdit | undefined;
  editable: boolean;
  issues: readonly ShownIssue[];
  /** Names the beat a finding's path points at; the path itself is only a tooltip. */
  beatIndex: BeatIndex;
  feedback: string;
  canAct: boolean;
  busy: boolean;
}>();
const emit = defineEmits<{
  edit: [edit: ScriptEdit];
  regenerate: [fields: FixField[]];
  /** Show the still at full size. */
  zoom: [];
}>();

const script = computed(() => props.beat.script);
const narration = computed(() => props.edit?.narration ?? script.value?.narration ?? '');
const headline = computed(() => props.edit?.headline ?? script.value?.headline?.text ?? '');
const tags = computed(() => props.edit?.tags ?? script.value?.tags ?? []);
const changed = computed(() => ({
  narration: narration.value.trim() !== (script.value?.narration ?? ''),
  headline: headline.value.trim() !== (script.value?.headline?.text ?? ''),
  tags: JSON.stringify(tags.value) !== JSON.stringify(script.value?.tags ?? []),
}));

function set(edit: ScriptEdit) {
  emit('edit', { ...props.edit, ...edit });
}

function setTag(i: number, value: string) {
  set({ tags: tags.value.map((t, j) => (j === i ? value : t)) });
}

const MAX_TAGS = 3;
</script>

<template>
  <article class="space-y-4" data-testid="scene-beat-detail" :data-beat-id="beat.beatId">
    <header class="flex flex-wrap items-baseline gap-2">
      <h3 class="label-mono text-ink">{{ beat.beatId }}</h3>
      <span v-if="beat.chapterTitle" class="label-mono text-focus">{{ beat.chapterTitle }}</span>
      <span class="text-xs text-ink-muted">{{ beat.intent }}</span>
    </header>

    <div class="grid gap-4 lg:grid-cols-[14rem_minmax(0,1fr)]">
      <figure class="space-y-1">
        <button
          v-if="stillUrl"
          type="button"
          class="block w-full cursor-zoom-in"
          title="Open full size"
          data-testid="beat-still-open"
          @click="emit('zoom')"
        >
          <img
            :src="stillUrl"
            :alt="`Still of ${beat.beatId}`"
            class="aspect-[9/16] w-full rounded-sm border border-line bg-canvas object-contain"
            data-testid="beat-still"
          />
        </button>
        <p
          v-else
          class="flex aspect-[9/16] w-full items-center justify-center rounded-sm border border-dashed border-line px-3 text-center text-xs text-ink-faint"
          data-testid="beat-still-missing"
        >
          No still of this version yet.
        </p>
      </figure>

      <div v-if="script" class="min-w-0 space-y-3 text-sm">
        <label class="block space-y-1">
          <span class="label-mono text-ink-faint">narration</span>
          <textarea
            v-if="editable"
            :value="narration"
            rows="4"
            class="field field-sizing-content min-h-24 w-full resize-y"
            :class="changed.narration ? 'border-focus' : ''"
            data-testid="beat-narration"
            @input="set({ narration: ($event.target as HTMLTextAreaElement).value })"
          />
          <p v-else class="text-ink" data-testid="beat-narration-text">{{ narration }}</p>
        </label>

        <label v-if="script.headline" class="block space-y-1">
          <span class="label-mono text-ink-faint">headline · {{ script.headline.semantic }}</span>
          <input
            v-if="editable"
            :value="headline"
            class="field w-full"
            :class="changed.headline ? 'border-focus' : ''"
            data-testid="beat-headline"
            @input="set({ headline: ($event.target as HTMLInputElement).value })"
          />
          <p v-else class="text-ink" data-testid="beat-headline-text">{{ headline }}</p>
        </label>

        <div class="space-y-1">
          <span class="label-mono text-ink-faint">tags</span>
          <div v-if="editable" class="flex flex-wrap items-center gap-2" data-testid="beat-tags">
            <span v-for="(tag, i) in tags" :key="i" class="flex items-center gap-1">
              <input
                :value="tag"
                class="field w-36 py-0.5 font-mono text-xs"
                :class="changed.tags ? 'border-focus' : ''"
                data-testid="beat-tag"
                @input="setTag(i, ($event.target as HTMLInputElement).value)"
              />
              <button
                type="button"
                class="label-mono text-ink-faint hover:text-problem"
                :aria-label="`Remove tag ${i + 1}`"
                data-testid="beat-tag-remove"
                @click="set({ tags: tags.filter((_, j) => j !== i) })"
              >
                ×
              </button>
            </span>
            <button
              v-if="tags.length < MAX_TAGS"
              type="button"
              class="label-mono text-ink-muted hover:text-ink"
              data-testid="beat-tag-add"
              @click="set({ tags: [...tags, ''] })"
            >
              + tag
            </button>
          </div>
          <p
            v-else-if="tags.length"
            class="font-mono text-xs text-ink"
            data-testid="beat-tags-text"
          >
            {{ tags.map(shownTag).join(' · ') }}
          </p>
          <p v-else class="text-xs text-ink-faint">none</p>
        </div>

        <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
          <template v-for="(card, i) in script.statCards" :key="i">
            <dt class="label-mono text-ink-faint">stat card</dt>
            <dd class="text-ink" data-testid="beat-stat-card">
              <span class="font-mono text-focus">{{ card.value }}</span> {{ card.label }}
              <span class="font-mono text-ink-faint">({{ card.sourceRef }})</span>
            </dd>
          </template>
          <template v-if="script.formulaCard">
            <dt class="label-mono text-ink-faint">formula</dt>
            <dd class="font-mono text-ink">
              {{ script.formulaCard.latex
              }}<span v-if="script.formulaCard.caption" class="ml-2 text-ink-muted">{{
                script.formulaCard.caption
              }}</span>
            </dd>
          </template>
          <template v-if="script.commandBubble">
            <dt class="label-mono text-ink-faint">command</dt>
            <dd class="font-mono text-ink">{{ script.commandBubble.text }}</dd>
          </template>
          <template v-if="script.source">
            <dt class="label-mono text-ink-faint">source</dt>
            <dd class="text-ink-muted" data-testid="beat-source">{{ script.source }}</dd>
          </template>
        </dl>
      </div>
      <p v-else class="text-sm text-ink-faint">This beat has no script yet.</p>
    </div>

    <ul v-if="issues.length" class="space-y-1" data-testid="beat-edit-issues">
      <li
        v-for="(issue, i) in issues"
        :key="i"
        class="text-xs"
        data-testid="beat-edit-issue"
        :data-code="issue.code"
      >
        <span v-if="issue.code" class="label-mono mr-1 text-focus">{{ issue.code }}</span>
        <span class="font-mono text-ink-faint" :title="issue.path">{{
          findingLabel(issue.path, beatIndex)
        }}</span>
        <span class="ml-1 text-ink-muted">{{ issue.message }}</span>
      </li>
    </ul>

    <section class="space-y-1.5">
      <p class="label-mono text-ink-muted">Curator</p>
      <ul v-if="beat.badges.length" class="space-y-1.5" data-testid="beat-badges">
        <CuratorBadge v-for="(badge, i) in beat.badges" :key="i" :badge="badge" />
      </ul>
      <p v-else class="text-xs text-ok" data-testid="beat-clean">Nothing left on this beat.</p>
    </section>

    <RegenerateBeat
      :beat-id="beat.beatId"
      :feedback="feedback"
      :can-act="canAct"
      :busy="busy"
      @regenerate="(fields) => emit('regenerate', fields)"
    />
  </article>
</template>
