<script setup lang="ts">
import {
  DISAGREEMENT_BLOCKS,
  EXPLANATION_LEVELS,
  EXTERNAL_STAGES,
  GATE_IDS,
  MODEL_ROLES,
  VIDEO_LENGTH_LIMITS_SEC,
  type ExternalStage,
  type GateId,
} from '@explainer-studio/shared';
import { computed } from 'vue';
import { STAGE_AGENTS, STAGE_OUTPUTS, toggledStages } from '#web/lib/external-stage.ts';
import type { RunOptionsForm } from '#web/lib/new-run-options.ts';
import { gateLabel } from '#web/lib/run-list.ts';

/** The run's options on the New run page; the parent turns them into run settings. */
const form = defineModel<RunOptionsForm>({ required: true });
const props = defineProps<{
  models: readonly string[];
  /** The configured range, shown for "Auto". */
  range: { readonly minSec: number; readonly maxSec: number };
}>();

const LIMITS = VIDEO_LENGTH_LIMITS_SEC;
const DISAGREEMENT_TEXT = {
  numbers: 'stop at G1 when they differ on a number',
  all: 'stop at G1 on any disagreement',
  none: 'never stop for it',
} as const;

const allAuto = computed({
  get: () => GATE_IDS.every((g) => form.value.autoApprove[g]),
  set: (on: boolean) => {
    for (const g of GATE_IDS) form.value.autoApprove[g] = on;
  },
});
const toggleGate = (gate: GateId, on: boolean) => (form.value.autoApprove[gate] = on);
const toggleExternal = (stage: ExternalStage, on: boolean) =>
  (form.value.externalStages = toggledStages(form.value.externalStages, stage, on));
</script>

<template>
  <div class="grid gap-6 md:grid-cols-2" data-testid="run-options">
    <fieldset class="space-y-3">
      <legend class="label-mono mb-2 text-ink-muted">Video</legend>
      <label class="flex items-center gap-3 text-sm">
        <span class="w-28 text-ink-muted">Level</span>
        <select v-model="form.level" class="field" data-testid="level">
          <option v-for="level in EXPLANATION_LEVELS" :key="level" :value="level">
            {{ level }}
          </option>
        </select>
      </label>
      <div class="flex items-start gap-3 text-sm">
        <span class="w-28 pt-1.5 text-ink-muted">Length</span>
        <div class="space-y-2">
          <label class="flex items-center gap-2">
            <input v-model="form.lengthMode" type="radio" value="auto" data-testid="length-auto" />
            Director decides ({{ props.range.minSec }}–{{ props.range.maxSec }} s)
          </label>
          <label class="flex items-center gap-2">
            <input
              v-model="form.lengthMode"
              type="radio"
              value="fixed"
              data-testid="length-fixed"
            />
            Fixed
            <input
              v-model.number="form.fixedSec"
              type="number"
              :min="LIMITS.min"
              :max="LIMITS.max"
              class="field w-20"
              :disabled="form.lengthMode !== 'fixed'"
              data-testid="length-fixed-sec"
            />
            s
          </label>
          <label class="flex items-center gap-2">
            <input
              v-model="form.lengthMode"
              type="radio"
              value="range"
              data-testid="length-range"
            />
            Between
            <input
              v-model.number="form.minSec"
              type="number"
              :min="LIMITS.min"
              :max="LIMITS.max"
              class="field w-20"
              :disabled="form.lengthMode !== 'range'"
              data-testid="length-min"
            />
            and
            <input
              v-model.number="form.maxSec"
              type="number"
              :min="LIMITS.min"
              :max="LIMITS.max"
              class="field w-20"
              :disabled="form.lengthMode !== 'range'"
              data-testid="length-max"
            />
            s
          </label>
        </div>
      </div>
      <label class="flex items-center gap-3 text-sm">
        <span class="w-28 text-ink-muted">Format</span>
        <select v-model="form.format" class="field" data-testid="format">
          <option value="director">Director decides</option>
          <option value="full">full (9:16 board)</option>
          <option value="card">card (16:9 window)</option>
        </select>
      </label>
      <label class="flex items-center gap-3 text-sm">
        <span class="w-28 text-ink-muted">Parts</span>
        <input v-model="form.allowParts" type="checkbox" data-testid="allow-parts" />
        allowed, at most
        <input
          v-model.number="form.maxParts"
          type="number"
          min="2"
          max="6"
          class="field w-16"
          :disabled="!form.allowParts"
          data-testid="max-parts"
        />
      </label>
    </fieldset>

    <fieldset class="space-y-3">
      <legend class="label-mono mb-2 text-ink-muted">Pace</legend>
      <label class="flex items-center gap-3 text-sm">
        <span class="w-36 text-ink-muted">Voice speed</span>
        <input
          v-model.number="form.ttsSpeed"
          type="number"
          step="0.05"
          min="0.5"
          max="2"
          class="field w-24"
          data-testid="tts-speed"
        />
      </label>
      <label class="flex items-center gap-3 text-sm">
        <span class="w-36 text-ink-muted">Words per second</span>
        <input
          v-model.number="form.wordsPerSec"
          type="number"
          step="0.01"
          min="1.5"
          max="4"
          class="field w-24"
          data-testid="words-per-sec"
        />
      </label>
      <label class="flex items-center gap-3 text-sm">
        <span class="w-36 text-ink-muted">Gap between beats</span>
        <input
          v-model.number="form.beatGapSec"
          type="number"
          step="0.05"
          min="0"
          max="3"
          class="field w-24"
          data-testid="beat-gap"
        />
        s
      </label>
      <label class="flex items-center gap-3 text-sm">
        <span class="w-36 text-ink-muted">Landing hold</span>
        <input
          v-model.number="form.landingSec"
          type="number"
          step="0.05"
          min="0"
          max="3"
          class="field w-24"
          data-testid="landing"
        />
        s
      </label>
    </fieldset>

    <fieldset class="space-y-3">
      <legend class="label-mono mb-2 text-ink-muted">Review</legend>
      <label class="flex items-center gap-3 text-sm">
        <span class="w-36 text-ink-muted">Sources disagree</span>
        <select v-model="form.disagreements" class="field" data-testid="disagreements">
          <option v-for="rule in DISAGREEMENT_BLOCKS" :key="rule" :value="rule">
            {{ DISAGREEMENT_TEXT[rule] }}
          </option>
        </select>
      </label>
      <div class="space-y-1.5 text-sm">
        <p class="text-ink-muted" data-testid="gate-profile">
          Gates 1-3 approve themselves when nothing blocks, and try one automatic fix when something
          does; the draft is the review you are asked for.
        </p>
        <label class="flex items-center gap-2">
          <input v-model="allAuto" type="checkbox" data-testid="auto-all" />
          <span class="text-ink-muted">Approve every gate by itself when nothing blocks</span>
        </label>
        <label v-for="gate in GATE_IDS" :key="gate" class="ml-5 flex items-center gap-2">
          <input
            type="checkbox"
            :checked="form.autoApprove[gate]"
            :data-testid="`auto-${gate}`"
            @change="toggleGate(gate, ($event.target as HTMLInputElement).checked)"
          />
          {{ gateLabel(gate) }}
        </label>
      </div>
    </fieldset>

    <fieldset class="space-y-1.5 text-sm" data-testid="external-options">
      <legend class="label-mono mb-2 text-ink-muted">External chat model</legend>
      <p class="text-ink-muted">
        Stages you answer in a chat model: the run waits at each for its pasted answer.
      </p>
      <label v-for="stage in EXTERNAL_STAGES" :key="stage" class="flex items-center gap-2">
        <input
          type="checkbox"
          :checked="form.externalStages.includes(stage)"
          :data-testid="`external-${stage}`"
          @change="toggleExternal(stage, ($event.target as HTMLInputElement).checked)"
        />
        {{ STAGE_OUTPUTS[stage] }}
        <span class="label-mono text-ink-faint">{{ STAGE_AGENTS[stage] }}</span>
      </label>
    </fieldset>

    <fieldset class="space-y-3">
      <legend class="label-mono mb-2 text-ink-muted">Cost</legend>
      <label class="flex items-center gap-3 text-sm">
        <span class="w-36 text-ink-muted">Cost cap</span>
        $<input
          v-model.number="form.capUsd"
          type="number"
          step="0.05"
          min="0.05"
          max="100"
          class="field w-24"
          data-testid="cap"
        />
      </label>
      <details class="text-sm">
        <summary class="label-mono cursor-pointer text-ink-muted">Models per role</summary>
        <div class="mt-2 space-y-1.5">
          <label v-for="role in MODEL_ROLES" :key="role" class="flex items-center gap-3">
            <span class="w-28 text-ink-muted">{{ role }}</span>
            <select v-model="form.models[role]" class="field" :data-testid="`model-${role}`">
              <option v-for="model in props.models" :key="model" :value="model">{{ model }}</option>
            </select>
          </label>
        </div>
      </details>
    </fieldset>
  </div>
</template>
