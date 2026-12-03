<script setup lang="ts">
import type { GateContent } from '@explainer-studio/shared';
import { computed } from 'vue';
import { chunkIndex, groupBySource, namedNumbers } from '#web/lib/research-gate.ts';
import NoteSection from './NoteSection.vue';
import ResearchItem from './ResearchItem.vue';
import ResearchSources from './ResearchSources.vue';

/**
 * G1's body (Phase 1D U4): the source table (Re-fetch per row), the open questions (a
 * disagreement names its numbers), facts and numbers grouped by source, then the mechanism,
 * glossary, analogies and the rest of the notes. Every cited chunk opens as an excerpt with its
 * source link. Each item has the id a finding's path jumps to.
 */
const props = defineProps<{
  content: Extract<GateContent, { gate: 'research' }>;
  canAct: boolean;
  busy: boolean;
}>();
const emit = defineEmits<{
  refetch: [sourceId: number];
  rename: [sourceId: number, title: string];
}>();

const notes = computed(() => props.content.notes);
const sources = computed(() => props.content.sources);
const chunks = computed(() => chunkIndex(props.content.citedChunks));
const groups = computed(() => groupBySource(notes.value, sources.value));
const item = (key: string, i: number) => `item-${key}-${i}`;
</script>

<template>
  <div class="space-y-6" data-testid="research-gate">
    <ResearchSources
      :sources="sources"
      :can-act="canAct"
      :busy="busy"
      @refetch="(id) => emit('refetch', id)"
      @rename="(id, title) => emit('rename', id, title)"
    />

    <NoteSection
      v-if="notes.openQuestions.length"
      title="Open questions"
      anchor="item-openQuestions"
      :count="notes.openQuestions.length"
    >
      <ResearchItem
        v-for="(q, i) in notes.openQuestions"
        :key="i"
        :anchor="item('openQuestions', i)"
        :text="q.question"
        :badge="q.reason === 'disagreement' ? 'sources disagree' : 'not covered'"
        :details="[
          q.numberIds?.length
            ? `Numbers: ${namedNumbers(q.numberIds, notes.numbers).join(', ')}`
            : null,
        ]"
        :angle="q.angle"
        :chunk-ids="q.sourceChunkIds"
        :chunks="chunks"
        :sources="sources"
        :data-reason="q.reason"
      />
    </NoteSection>

    <NoteSection
      v-for="group in groups"
      :key="group.sourceId ?? 'other'"
      :title="`Facts and numbers · ${group.label}`"
      :anchor="`item-source-${group.sourceId ?? 'other'}`"
      :count="group.facts.length + group.numbers.length"
    >
      <ResearchItem
        v-for="{ number, index } in group.numbers"
        :key="number.id"
        :anchor="item('numbers', index)"
        :text="`${number.value}${number.unit ? ` ${number.unit}` : ''}: ${number.context}`"
        :badge="number.asOf ? `${number.id} · as of ${number.asOf}` : number.id"
        :angle="number.angle"
        :chunk-ids="[number.sourceChunkId]"
        :chunks="chunks"
        :sources="sources"
      />
      <ResearchItem
        v-for="{ fact, index } in group.facts"
        :key="fact.id"
        :anchor="item('facts', index)"
        :text="fact.statement"
        :badge="`${fact.id} · ${fact.confidence}`"
        :angle="fact.angle"
        :chunk-ids="fact.sourceChunkIds"
        :chunks="chunks"
        :sources="sources"
      />
    </NoteSection>

    <NoteSection title="Mechanism" anchor="item-mechanism">
      <ResearchItem
        anchor="item-mechanism-summary"
        :text="notes.mechanism.summary"
        :details="[`In plain words: ${notes.plainSummary}`]"
        :chunk-ids="notes.mechanism.sourceChunkIds"
        :chunks="chunks"
        :sources="sources"
      />
      <ResearchItem
        v-for="(step, i) in notes.mechanism.steps"
        :key="i"
        :anchor="`item-mechanism-step-${i}`"
        :text="`${i + 1}. ${step.text}`"
        :chunk-ids="step.sourceChunkIds"
        :chunks="chunks"
        :sources="sources"
      />
    </NoteSection>

    <NoteSection title="Glossary" anchor="item-glossary" :count="notes.glossary.length">
      <ResearchItem
        v-for="(g, i) in notes.glossary"
        :key="i"
        :anchor="item('glossary', i)"
        :text="`${g.term}: ${g.plainMeaning}`"
        :chunk-ids="g.sourceChunkIds"
        :chunks="chunks"
        :sources="sources"
      />
    </NoteSection>

    <NoteSection title="Analogies" anchor="item-analogies" :count="notes.analogies.length">
      <ResearchItem
        v-for="(a, i) in notes.analogies"
        :key="i"
        :anchor="item('analogies', i)"
        :text="a.analogy"
        :details="[`Matches: ${a.matches}`, `Breaks down: ${a.breaksDown}`]"
        :chunk-ids="[]"
        :chunks="chunks"
        :sources="sources"
      />
    </NoteSection>

    <NoteSection
      v-if="notes.misconceptions.length"
      title="Misconceptions"
      anchor="item-misconceptions"
      :count="notes.misconceptions.length"
    >
      <ResearchItem
        v-for="(m, i) in notes.misconceptions"
        :key="i"
        :anchor="item('misconceptions', i)"
        :text="m.belief"
        :details="[`Actually: ${m.correction}`]"
        :angle="m.angle"
        :chunk-ids="m.sourceChunkIds"
        :chunks="chunks"
        :sources="sources"
      />
    </NoteSection>

    <NoteSection
      v-if="notes.tradeOffs.length"
      title="Trade-offs"
      anchor="item-tradeOffs"
      :count="notes.tradeOffs.length"
    >
      <ResearchItem
        v-for="(t, i) in notes.tradeOffs"
        :key="i"
        :anchor="item('tradeOffs', i)"
        :text="t.choice"
        :details="[`Gains: ${t.gains}`, `Costs: ${t.costs}`]"
        :angle="t.angle"
        :chunk-ids="t.sourceChunkIds"
        :chunks="chunks"
        :sources="sources"
      />
    </NoteSection>

    <NoteSection
      v-if="notes.rejectedAlternatives.length"
      title="Rejected alternatives"
      anchor="item-rejectedAlternatives"
      :count="notes.rejectedAlternatives.length"
    >
      <ResearchItem
        v-for="(r, i) in notes.rejectedAlternatives"
        :key="i"
        :anchor="item('rejectedAlternatives', i)"
        :text="r.alternative"
        :details="[`Why not: ${r.reason}`]"
        :angle="r.angle"
        :chunk-ids="r.sourceChunkIds"
        :chunks="chunks"
        :sources="sources"
      />
    </NoteSection>

    <NoteSection
      v-if="notes.failureModes.length"
      title="Failure modes"
      anchor="item-failureModes"
      :count="notes.failureModes.length"
    >
      <ResearchItem
        v-for="(f, i) in notes.failureModes"
        :key="i"
        :anchor="item('failureModes', i)"
        :text="f.description"
        :badge="f.kind.replace('_', ' ')"
        :details="[
          f.incident
            ? [f.incident.publisher, f.incident.date].filter(Boolean).join(', ') || null
            : null,
        ]"
        :angle="f.angle"
        :chunk-ids="f.sourceChunkIds"
        :chunks="chunks"
        :sources="sources"
      />
    </NoteSection>

    <NoteSection title="Hooks" anchor="item-hooks" :count="notes.hooks.length">
      <ResearchItem
        v-for="(hook, i) in notes.hooks"
        :key="i"
        :anchor="item('hooks', i)"
        :text="hook.situation"
        :chunk-ids="hook.sourceChunkIds"
        :chunks="chunks"
        :sources="sources"
      />
    </NoteSection>
  </div>
</template>
