<script setup lang="ts">
import {
  GateIdSchema,
  type GateDecisionRequest,
  type GateDto,
  type GateId,
  type RegenerateTarget,
  type RunDetailDto,
} from '@explainer-studio/shared';
import { computed, ref, shallowRef, watch } from 'vue';
import { useRoute } from 'vue-router';
import ConflictNotice from '#web/components/ConflictNotice.vue';
import GateDecisionPanel from '#web/components/gate/GateDecisionPanel.vue';
import GateFindings from '#web/components/gate/GateFindings.vue';
import GateHeader from '#web/components/gate/GateHeader.vue';
import ProposalCard from '#web/components/gate/ProposalCard.vue';
import ResearchGate from '#web/components/gate/ResearchGate.vue';
import RulesInEffect from '#web/components/gate/RulesInEffect.vue';
import PageHeader from '#web/components/PageHeader.vue';
import RunBanner from '#web/components/RunBanner.vue';
import { useLiveRefresh } from '#web/composables/useLiveRefresh.ts';
import { ApiRequestError, errorMessage } from '#web/http/client.ts';
import type { EventStreamFilter } from '#web/http/events.ts';
import { decideGate, getGate } from '#web/http/gates.ts';
import { getRun } from '#web/http/runs.ts';
import { conflictMessage } from '#web/lib/api-errors.ts';
import { clearDraft, isEmptyDraft, loadDraft, saveDraft } from '#web/lib/gate-drafts.ts';
import {
  decisionLine,
  editableSubject,
  noteFields,
  plannedGateView,
  regenerateOptions,
  subjectLabel,
} from '#web/lib/gate-view.ts';
import { formatJsonDraft } from '#web/lib/json-draft.ts';
import { gateLabel } from '#web/lib/run-list.ts';
import { runBanner } from '#web/lib/run-page.ts';

/**
 * A gate review (Phase 1D U4): the shared frame (header; blocking reasons, then warnings; the
 * gate's body; notes with "Also propose a style rule"; Approve, Edit as JSON, Regenerate,
 * Reject; rules in effect; proposal cards) around each gate's own view. G1 is built here; the
 * other gates show where they are planned. What the reviewer types is kept per run and gate
 * (`gate-drafts.ts`) through reloads and 409s. One SSE stream for the video reloads the gate.
 */
const route = useRoute();
const runId = computed(() => Number(route.params['id']));
const gateId = computed<GateId | null>(
  () => GateIdSchema.safeParse(route.params['gate']).data ?? null,
);
const planned = computed(() => (gateId.value ? plannedGateView(gateId.value) : null));

const gate = shallowRef<GateDto | null>(null);
const run = shallowRef<RunDetailDto | null>(null);
const loadError = ref<string | null>(null);
const filter = ref<EventStreamFilter | null>(null);

const notes = ref('');
const proposeRule = ref(false);
const json = ref<string | null>(null);
/** The subject the draft was written on (an edit names it, so a stale one is a 409). */
const draftSubjectId = ref<number | null>(null);
let restored = false;

const busy = ref(false);
const actionError = ref<unknown>(null);
const issues = ref<{ path: string; message: string }[]>([]);
const result = ref<string | null>(null);
const proposals = ref<{ jobId: number; eventId: number }[]>([]);
const rulesKey = ref(0);

async function load() {
  const id = runId.value;
  const which = gateId.value;
  if (!which || planned.value) return;
  try {
    const [loadedGate, loadedRun] = await Promise.all([getGate(id, which), getRun(id)]);
    if (id !== runId.value || which !== gateId.value) return;
    gate.value = loadedGate;
    run.value = loadedRun;
    loadError.value = null;
    filter.value ??= {
      videoId: loadedRun.parentRunId ?? loadedRun.id,
      after: loadedRun.lastEventId,
    };
    restoreDraft(id, which);
  } catch (e) {
    loadError.value = errorMessage(e);
  }
}

function restoreDraft(id: number, which: GateId) {
  if (restored) return;
  restored = true;
  const draft = loadDraft(id, which);
  notes.value = draft.notes;
  proposeRule.value = draft.proposeRule;
  json.value = draft.json;
  draftSubjectId.value = draft.subjectId;
}

watch(
  [runId, gateId],
  () => {
    gate.value = null;
    run.value = null;
    filter.value = null;
    restored = false;
    proposals.value = [];
    void load();
  },
  { immediate: true },
);
useLiveRefresh(filter, load);

watch([notes, proposeRule, json], () => {
  if (!restored || !gateId.value) return;
  const draft = {
    subjectId: draftSubjectId.value,
    notes: notes.value,
    proposeRule: proposeRule.value,
    json: json.value,
  };
  if (isEmptyDraft(draft)) draftSubjectId.value = null;
  else draftSubjectId.value ??= gate.value?.subject?.id ?? null;
  saveDraft(runId.value, gateId.value, { ...draft, subjectId: draftSubjectId.value });
});

const canAct = computed(() => gate.value?.waiting === true && gate.value.subject !== null);
const banner = computed(() => (run.value ? runBanner(run.value) : null));
const regenerate = computed(() => (gateId.value ? regenerateOptions(gateId.value) : []));
/** The draft was written on another subject than the one shown now. */
const staleDraft = computed(() => {
  const shown = gate.value?.subject;
  return draftSubjectId.value !== null && shown && draftSubjectId.value !== shown.id
    ? { written: draftSubjectId.value, now: subjectLabel(shown) }
    : null;
});
const plainError = computed(() =>
  actionError.value && !conflictMessage(actionError.value) ? errorMessage(actionError.value) : null,
);

function resetDraft() {
  notes.value = '';
  proposeRule.value = false;
  json.value = null;
  draftSubjectId.value = null;
  if (gateId.value) clearDraft(runId.value, gateId.value);
}

async function decide(body: GateDecisionRequest) {
  const which = gateId.value;
  if (!which) return;
  busy.value = true;
  actionError.value = null;
  issues.value = [];
  result.value = null;
  try {
    const response = await decideGate(runId.value, which, body);
    resetDraft();
    issues.value = response.issues;
    result.value = decisionLine(body.action, response.run, response.saved);
    if (response.proposalJobId !== null) {
      proposals.value = [
        ...proposals.value,
        { jobId: response.proposalJobId, eventId: response.eventId },
      ];
    }
    await load();
  } catch (e) {
    actionError.value = e;
    if (e instanceof ApiRequestError) issues.value = e.body?.error.issues ?? [];
  } finally {
    busy.value = false;
  }
}

function approve() {
  const subject = gate.value?.subject;
  if (subject) {
    void decide({
      action: 'approve',
      subjectId: subject.id,
      ...noteFields('notes', notes.value, proposeRule.value),
    });
  }
}

function reject() {
  void decide({ action: 'reject', ...noteFields('notes', notes.value, proposeRule.value) });
}

function regenerateTarget(target: RegenerateTarget) {
  void decide({
    action: 'regenerate',
    target,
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

function openEdit() {
  const content = gate.value?.content;
  if (!content || !gate.value?.subject) return;
  draftSubjectId.value = gate.value.subject.id;
  json.value = formatJsonDraft(editableSubject(content));
}

function saveEdit(content: unknown) {
  const subjectId = draftSubjectId.value ?? gate.value?.subject?.id;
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
    <p v-else-if="planned" class="label-mono text-ink-faint" data-testid="placeholder">
      The {{ gateLabel(gateId) }} view is not built yet: planned in {{ planned }}.
    </p>
    <p v-if="loadError" class="font-mono text-xs text-problem" data-testid="gate-error">
      {{ loadError }}
    </p>

    <template v-if="gate && gateId && !planned">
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
      <GateFindings :gate="gate" />

      <div class="grid gap-6 xl:grid-cols-[minmax(0,1fr)_24rem]">
        <div class="min-w-0 space-y-6">
          <ResearchGate
            v-if="gate.content?.gate === 'research'"
            :content="gate.content"
            :can-act="canAct"
            :busy="busy"
            @refetch="refetch"
          />
          <p v-else-if="!gate.content" class="text-sm text-ink-faint">Nothing to review yet.</p>
        </div>
        <aside class="space-y-4 xl:sticky xl:top-4 xl:self-start">
          <p
            v-if="staleDraft"
            class="rounded border border-focus/50 bg-focus/10 px-3 py-2 text-xs text-ink"
            data-testid="draft-stale"
          >
            Kept from your earlier review (subject #{{ staleDraft.written }}); the gate reviews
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
            @approve="approve"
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
