<script setup lang="ts">
import {
  beatVerdicts,
  GateIdSchema,
  type EventDto,
  type ExportDto,
  type GateDecisionRequest,
  type GateDto,
  type FixField,
  type GateId,
  type MissingAssetDto,
  type RegenerateTarget,
  type RunDetailDto,
} from '@explainer-studio/shared';
import { computed, reactive, ref, shallowRef, watch } from 'vue';
import { useRoute } from 'vue-router';
import ConflictNotice from '#web/components/ConflictNotice.vue';
import BeatSheetGate from '#web/components/gate/BeatSheetGate.vue';
import BeatVerdicts from '#web/components/gate/BeatVerdicts.vue';
import DraftGate from '#web/components/gate/DraftGate.vue';
import FinalRender from '#web/components/gate/FinalRender.vue';
import GateDecisionPanel from '#web/components/gate/GateDecisionPanel.vue';
import GateFindings from '#web/components/gate/GateFindings.vue';
import GateHeader from '#web/components/gate/GateHeader.vue';
import ProposalCard from '#web/components/gate/ProposalCard.vue';
import ResearchGate from '#web/components/gate/ResearchGate.vue';
import ScenesGate from '#web/components/gate/ScenesGate.vue';
import RulesInEffect from '#web/components/gate/RulesInEffect.vue';
import PageHeader from '#web/components/PageHeader.vue';
import RunBanner from '#web/components/RunBanner.vue';
import { useGateDraft } from '#web/composables/useGateDraft.ts';
import { useLiveRefresh } from '#web/composables/useLiveRefresh.ts';
import { ApiRequestError, errorMessage } from '#web/http/client.ts';
import type { EventStreamFilter } from '#web/http/events.ts';
import { getRunMissingAssets } from '#web/http/assets.ts';
import { listExports } from '#web/http/exports.ts';
import { decideGate, getGate } from '#web/http/gates.ts';
import { getRun } from '#web/http/runs.ts';
import { renameSource } from '#web/http/topics.ts';
import { conflictMessage } from '#web/lib/api-errors.ts';
import { finalState } from '#web/lib/draft-gate.ts';
import {
  approveLabel,
  decisionLine,
  editableSubject,
  fixAction,
  noteFields,
  regenerateOptions,
  subjectBeatIds,
  subjectLabel,
} from '#web/lib/gate-view.ts';
import { approveExternally } from '#web/lib/external-stage.ts';
import { formatJsonDraft } from '#web/lib/json-draft.ts';
import { gateLabel } from '#web/lib/run-list.ts';
import { runBanner } from '#web/lib/run-page.ts';

/**
 * A gate review (Phase 1D U4): the shared frame (header; blocking reasons, then warnings; the
 * gate's body; notes with "Also propose a style rule"; Approve, Edit as JSON, Regenerate,
 * Reject; rules in effect; proposal cards) around each gate's own view: G1 research, G2 beat
 * sheet (its card edits saved as one gate edit) and G3 scenes (script edits saved as one gate
 * edit; one beat regenerated with the notes as feedback) and G4 draft (the player, its markers
 * and stills; one beat regenerated; Approve final, then the final followed to its export). What
 * the reviewer types is kept per run and gate (`gate-drafts.ts`) through reloads and 409s. One
 * SSE stream for the video reloads the gate; progress events show in place.
 */
const route = useRoute();
const runId = computed(() => Number(route.params['id']));
const gateId = computed<GateId | null>(
  () => GateIdSchema.safeParse(route.params['gate']).data ?? null,
);

const gate = shallowRef<GateDto | null>(null);
const run = shallowRef<RunDetailDto | null>(null);
const loadError = ref<string | null>(null);
/** G3's missing assets, read with the gate (a failed read shows in the panel, not the page). */
const missing = shallowRef<readonly MissingAssetDto[]>([]);
const missingError = ref<string | null>(null);
const filter = ref<EventStreamFilter | null>(null);
/** G4, once approved: the run's exports (the final's), and its jobs' progress. */
const exports = shallowRef<readonly ExportDto[]>([]);
const progress = reactive<Record<number, { pct: number; message?: string | undefined }>>({});

const draft = useGateDraft(runId, gateId, () => gate.value?.subject?.id ?? null);
const { notes, proposeRule, json, beats: beatEdits, script: scriptEdits } = draft;

const busy = ref(false);
const actionError = ref<unknown>(null);
const issues = ref<{ path: string; message: string }[]>([]);
const result = ref<string | null>(null);
const proposals = ref<{ jobId: number; eventId: number }[]>([]);
const rulesKey = ref(0);

async function load() {
  const id = runId.value;
  const which = gateId.value;
  if (!which) return;
  try {
    const [loadedGate, loadedRun, loadedMissing] = await Promise.all([
      getGate(id, which),
      getRun(id),
      which === 'scenes' ? loadMissing(id) : null,
    ]);
    if (id !== runId.value || which !== gateId.value) return;
    gate.value = loadedGate;
    run.value = loadedRun;
    if (which === 'draft' && finalState(loadedRun).kind === 'done') {
      exports.value = await listExports(id);
    }
    if (loadedMissing) {
      missing.value = loadedMissing.items;
      missingError.value = loadedMissing.error;
    }
    loadError.value = null;
    filter.value ??= {
      videoId: loadedRun.parentRunId ?? loadedRun.id,
      after: loadedRun.lastEventId,
    };
    draft.restore();
  } catch (e) {
    loadError.value = errorMessage(e);
  }
}

async function loadMissing(id: number) {
  try {
    return { items: (await getRunMissingAssets(id)).items, error: null };
  } catch (e) {
    return { items: missing.value, error: errorMessage(e) };
  }
}

watch(
  [runId, gateId],
  () => {
    gate.value = null;
    run.value = null;
    filter.value = null;
    missing.value = [];
    missingError.value = null;
    exports.value = [];
    draft.forget();
    proposals.value = [];
    void load();
  },
  { immediate: true },
);
function onEvent(event: EventDto) {
  if (event.type === 'progress' && event.jobId !== null) {
    progress[event.jobId] = { pct: event.payload.pct, message: event.payload.message };
  }
}
useLiveRefresh(filter, load, { onEvent });

const canAct = computed(() => gate.value?.waiting === true && gate.value.subject !== null);
const banner = computed(() => (run.value ? runBanner(run.value) : null));
const regenerate = computed(() => (gateId.value ? regenerateOptions(gateId.value) : []));
/** "Fix automatically": shown while something blocks the gate (the simple-review plan, step 2). */
const fix = computed(() => fixAction(gate.value?.fix ?? null));
/** The draft was written on another subject than the one shown now. */
const staleDraft = computed(() => {
  const shown = gate.value?.subject;
  const which = gateId.value;
  return draft.subjectId.value !== null && shown && which && draft.subjectId.value !== shown.id
    ? { written: draft.subjectId.value, now: subjectLabel(shown, which) }
    : null;
});
/** Findings name beats by index: their ids, per list, in what the gate reviews. */
const beats = computed(() => subjectBeatIds(gate.value?.content));
/**
 * The plain review screen (step 4): one sentence per beat that still blocks G3 or G4, in the
 * video's own beat order. The sentences replace G3's blocking band one for one, so the band is
 * left out there; G4's are the final render's blockers, which its own panel lists in words.
 */
const verdicts = computed(() =>
  gate.value && (gateId.value === 'scenes' || gateId.value === 'draft')
    ? beatVerdicts(gate.value.badges, beats.value.beats ?? [])
    : [],
);
const findingsGate = computed(() =>
  gate.value && gateId.value === 'scenes' && verdicts.value.length > 0
    ? { ...gate.value, blocking: [] }
    : gate.value,
);
const plainError = computed(() =>
  actionError.value && !conflictMessage(actionError.value) ? errorMessage(actionError.value) : null,
);

async function decide(body: GateDecisionRequest) {
  const which = gateId.value;
  if (!which) return;
  busy.value = true;
  actionError.value = null;
  issues.value = [];
  result.value = null;
  try {
    const response = await decideGate(runId.value, which, body);
    issues.value = response.issues;
    result.value =
      response.fix?.reason ?? decisionLine(body.action, response.run, response.saved, which);
    // A fix that changed nothing writes no decision event, so there is no note to propose from.
    if (response.proposalJobId !== null && response.eventId !== null) {
      proposals.value = [
        ...proposals.value,
        { jobId: response.proposalJobId, eventId: response.eventId },
      ];
    }
    // Reload first, then clear: cleared edits over the old plan would flash its values back.
    await load();
    draft.reset();
  } catch (e) {
    actionError.value = e;
    if (e instanceof ApiRequestError) issues.value = e.body?.error.issues ?? [];
  } finally {
    busy.value = false;
  }
}

function approve(externalNext: boolean) {
  const subject = gate.value?.subject;
  if (subject) {
    void decide({
      action: 'approve',
      subjectId: subject.id,
      ...noteFields('notes', notes.value, proposeRule.value),
      ...(externalNext ? { externalNext: true } : {}),
    });
  }
}

function reject() {
  void decide({ action: 'reject', ...noteFields('notes', notes.value, proposeRule.value) });
}

/** "Accept anyway" (step 4): approve although the review still finds something, with the reason. */
function acceptAnyway(reason: string) {
  const subject = gate.value?.subject;
  if (subject) {
    void decide({
      action: 'approve',
      subjectId: subject.id,
      override: { reason },
      ...noteFields('notes', notes.value, proposeRule.value),
    });
  }
}

/** The gate's blocking findings go back to their agents, once (the run then shows as running). */
function fixAutomatically() {
  const subject = gate.value?.subject;
  if (subject) {
    void decide({
      action: 'fix',
      subjectId: subject.id,
      ...noteFields('notes', notes.value, proposeRule.value),
    });
  }
}

function regenerateTarget(target: RegenerateTarget, external: boolean) {
  void decide({
    action: 'regenerate',
    target,
    ...noteFields('feedback', notes.value, proposeRule.value),
    ...(external ? { external: true } : {}),
  });
}

function regenerateBeat(beatId: string, fields: FixField[]) {
  void decide({
    action: 'regenerate',
    target: 'beat',
    beatId,
    fields,
    ...noteFields('feedback', notes.value, proposeRule.value),
  });
}

function refetch(sourceId: number) {
  void decide({
    action: 'regenerate',
    target: 'source',
    sourceId,
    ...noteFields('feedback', notes.value, proposeRule.value),
  });
}

/** Renames a source (G1: a derived title); later agents read the new name. */
async function rename(sourceId: number, title: string) {
  const topicId = run.value?.topicId;
  if (topicId === undefined) return;
  busy.value = true;
  actionError.value = null;
  issues.value = [];
  try {
    await renameSource(topicId, sourceId, title);
    await load();
  } catch (e) {
    actionError.value = e;
    if (e instanceof ApiRequestError) issues.value = e.body?.error.issues ?? [];
  } finally {
    busy.value = false;
  }
}

function openEdit() {
  const content = gate.value?.content;
  if (!content || !gate.value?.subject) return;
  draft.startOn(gate.value.subject.id);
  json.value = formatJsonDraft(editableSubject(content));
}

function saveEdit(content: unknown) {
  const subjectId = draft.subjectId.value ?? gate.value?.subject?.id;
  if (subjectId === undefined) return;
  void decide({
    action: 'edit',
    subjectId,
    content,
    ...noteFields('notes', notes.value, proposeRule.value),
  });
}
</script>

<template>
  <div class="space-y-6">
    <PageHeader
      :title="gateId ? `${gateLabel(gateId)}${run ? ` · ${run.topicTitle}` : ''}` : 'Gate review'"
    >
      <RouterLink
        :to="{ name: 'run', params: { id: runId } }"
        class="label-mono text-ink-muted hover:text-ink"
      >
        Back to run #{{ runId }}
      </RouterLink>
    </PageHeader>

    <p v-if="!gateId" class="label-mono text-problem" data-testid="gate-unknown">
      No gate called “{{ route.params['gate'] }}”.
    </p>
    <p v-if="loadError" class="font-mono text-xs text-problem" data-testid="gate-error">
      {{ loadError }}
    </p>

    <template v-if="gate && gateId">
      <GateHeader :gate="gate" :run="run" />
      <RunBanner v-if="run && banner && banner.kind !== 'gate'" :run="run" @changed="load" />
      <p
        v-if="!gate.waiting"
        class="rounded border border-line bg-panel/60 px-4 py-2 text-sm text-ink-muted"
        data-testid="gate-not-waiting"
      >
        The run is not waiting here, so nothing can be decided now.
        <RouterLink
          :to="{ name: 'run', params: { id: runId } }"
          class="text-concept hover:underline"
          >Open the run</RouterLink
        >
      </p>
      <GateFindings v-if="findingsGate" :gate="findingsGate" :beats="beats" />
      <BeatVerdicts
        :verdicts="verdicts"
        :fix="fix"
        :override-refusal="gate.overrideRefusal"
        :can-act="canAct"
        :busy="busy"
        @fix="fixAutomatically"
        @accept="acceptAnyway"
      />

      <div class="grid gap-6 xl:grid-cols-[minmax(0,1fr)_24rem]">
        <div class="min-w-0 space-y-6">
          <ResearchGate
            v-if="gate.content?.gate === 'research'"
            :content="gate.content"
            :can-act="canAct"
            :busy="busy"
            @refetch="refetch"
            @rename="rename"
          />
          <BeatSheetGate
            v-else-if="gate.content?.gate === 'beat_sheet'"
            v-model:edits="beatEdits"
            :content="gate.content"
            :run="run"
            :blocking="gate.blockingIssues"
            :warnings="gate.warnings"
            :can-act="canAct"
            :busy="busy"
            @save="saveEdit"
          />
          <ScenesGate
            v-else-if="gate.content?.gate === 'scenes'"
            v-model:edits="scriptEdits"
            :content="gate.content"
            :gate="gate"
            :issues="issues"
            :feedback="notes"
            :can-act="canAct"
            :busy="busy"
            :run-id="runId"
            :missing="missing"
            :missing-error="missingError"
            @save="saveEdit"
            @regenerate="regenerateBeat"
            @assets-changed="load"
          />
          <template v-else-if="gate.content?.gate === 'draft'">
            <FinalRender v-if="run" :run="run" :progress="progress" :exports="exports" />
            <DraftGate
              :content="gate.content"
              :gate="gate"
              :feedback="notes"
              :can-act="canAct"
              :busy="busy"
              @regenerate="regenerateBeat"
            />
          </template>
          <p v-else-if="!gate.content" class="text-sm text-ink-faint">Nothing to review yet.</p>
        </div>
        <aside class="space-y-4 xl:sticky xl:top-4 xl:self-start">
          <p
            v-if="staleDraft"
            class="rounded border border-focus/50 bg-focus/10 px-3 py-2 text-xs text-ink"
            :title="`Written on subject #${staleDraft.written}`"
            data-testid="draft-stale"
          >
            Kept from your earlier review of an earlier version; the gate reviews
            {{ staleDraft.now }} now. Read it again before you decide.
          </p>
          <GateDecisionPanel
            v-model:notes="notes"
            v-model:propose-rule="proposeRule"
            v-model:json="json"
            :can-act="canAct"
            :busy="busy"
            :regenerate="regenerate"
            :issues="issues"
            :beats="beats"
            :approve-label="approveLabel(gateId)"
            :approve-external="approveExternally(gateId)"
            :fix="fix"
            @approve="approve"
            @fix="fixAutomatically"
            @reject="reject"
            @regenerate="regenerateTarget"
            @open-edit="openEdit"
            @save-edit="saveEdit"
          />
          <ConflictNotice :error="actionError" :run-id="runId" @reload="load" />
          <p v-if="plainError" class="font-mono text-xs text-problem" data-testid="decision-error">
            {{ plainError }}
          </p>
          <p v-if="result" class="text-sm text-ok" data-testid="decision-result">{{ result }}</p>
          <ProposalCard
            v-for="p in proposals"
            :key="p.jobId"
            :job-id="p.jobId"
            :event-id="p.eventId"
            @rule-changed="rulesKey++"
          />
          <RulesInEffect :gate="gateId" :refresh-key="rulesKey" />
        </aside>
      </div>
    </template>
  </div>
</template>
