# Simple review plan

**Goal:** one human decision per video, at gate 4 — approve, or one plain sentence. No codes and no
JSON in the default view. A human action never creates findings on beats it did not touch.

**Measured by** a per-run **human actions** count: gate decisions a person made before the G4
approval (edits, notes, regenerates, fixes, approvals at G1-G3). Target **0-1**.

Seven steps, each built and committed on its own, in the order below. Report only; nothing here is
built yet.

## Why the findings reached gate 3 instead of being repaired

Run #5 ("How binary search works") left five curate reports on disk
(`data/runs/5/curate/report-{129,145,152,153,154}.json`, spec versions v5-v9). They show the repair
loop is not weak — it is switched off exactly where the person works. Three causes:

**1. A gate edit re-reviews with repairs off.** `edit_curate` is
`job('curate', 'curate', 'latest', { payload: { repair: false } })`
([pipeline.ts:72](apps/studio/src/core/orchestrator/pipeline.ts#L72)). Reports 153 and 154 — the two
hand JSON edits, v8 and v9 — both say `stop: "repair_off"`, `blocking: true`. Every finding those
edits raised was parked at the gate by design. **So yes: edit-curate skips repairs.** This is the
largest cause.

**2. A gate edit re-reviews every beat.** `editSpec` ends with
`moveTo(tx, run, edit.retime ? 'edit_retime' : 'edit_curate')`
([gate-edits.ts:166](apps/studio/src/core/services/gate-edits.ts#L166)) and sets no
`step_requests.edit_curate.scope`. Reports 153 and 154 have `scope: undefined`; reports 145 and 152,
from beat regenerates, carry one. A hand edit is the only path that re-reads the whole video.

That is the drift. The same continuing-board defect — the dog slot never exits the sorted grid — was
filed as `visual_contradicts` on `upper_half_search` in v8 and on `sorted_first_mid` in v9, and v9
also raised a brand-new blocking `label_on_wrong_element` on `spec_card`, a beat that edit never
touched.

**3. A scoped curate discards repairable work outside its scope.** In the repair loop
([curate.ts:265-267](apps/studio/src/worker/jobs/curate.ts#L265-L267)):

```ts
const requests = repairRequests(now.spec, now.code, now.issues, { advisory: round === 1 }).filter(
  (r) => !badgeOnly.has(r.beatId) && (!scope || scope.changed.has(r.beatId)),
);
const before = blockingKeys(now.spec, now.code, now.issues);
if (requests.length === 0) {
  stop = before.length > 0 ? 'nothing_repairable' : 'clean';
  break;
}
```

Report 145 is exactly this. Its scope was `changedBeatIds: ["hook_puzzle"]`, but what blocked the
gate was `number_not_in_notes` and `stat_card_not_spoken` on `halving_summary` — both
Scriptwriter-owned and both repairable. They were filtered out, and the stop was recorded as
`nothing_repairable`, a misreport: nothing _in scope_ was repairable.

**What this means.** Report 129, the one curate that ran with repairs on and no scope, cleared three
blocking issues in one round and ended `clean`. Of run #5's four gate blocks, three were cause 1 and
one was cause 3. **Step 1 alone fixes every gate block run #5 had.** None was `max_rounds`,
`no_progress` or `repair_failed`.

Two facts worth carrying into the steps below:

- **A person's `approve` already ignores blocking findings.** `gateBlocking` only stops _auto_-approve;
  `decideAtGate` never checks it. "Accept anyway" (step 4) is today's Approve plus a restriction and a
  recorded reason, not new behaviour.
- **The chain defect is genuinely ambiguous to the model.** The missing `exit` is on one beat of a
  `continuesPrevious` chain and the contradiction shows on the next, so either beat is defensible.
  Scoping bounds the drift; blaming the causing beat (step 1's G half) is what pins it.

## Order

| Step | What                                             | Size         |
| ---- | ------------------------------------------------ | ------------ |
| 1    | Scoped, repaired re-review + chain blame (A + G) | small-medium |
| 2    | "Fix automatically"                              | medium       |
| 3    | Default gate profile (E)                         | tiny         |
| 4    | Plain sentence, Fix again / Accept anyway (C)    | medium       |
| 5    | Note routing by a cheap LLM call (D)             | medium-large |
| 6    | Advanced toggle (F)                              | small        |
| 7    | Human-actions counter                            | small        |

---

## Step 1 — scoped, repaired re-review, and chain blame

**What changes.** Four edits in the pipeline, and one new pure function:

1. `edit_curate`'s payload becomes `{ repair: true }`
   ([pipeline.ts:72](apps/studio/src/core/orchestrator/pipeline.ts#L72)).
2. `editSpec` passes the edited beats as the scope before it moves the run, as `swapAtGate` already
   does ([missing-assets.ts:313](apps/studio/src/core/services/missing-assets.ts#L313)):
   `setStepRequests(tx, run.id, { ...run.stepRequests, edit_curate: { scope: { sinceSpecVersionId: subject.specVersionId } } })`.
   No `badgeOnlyBeatIds`: the person edited those beats deliberately, so their findings are
   repairable. The scope is keyed by step, so it survives `edit_retime` on the way through.
3. **Review findings on unchanged beats are kept.** Already true — `mergeRoundReview` carries them —
   but it only runs when a scope exists, which is why edits lost them. Fixed by (2); add the test
   that pins it.
4. The request filter drops its `scope.changed` condition, keeping only `badgeOnly`, so a scoped
   curate **pulls in** beats carrying repairable blocking findings instead of discarding them. The
   scoped _review_ still decides which beats are re-read, and round 2's `changedBeatIds` comes from
   what the repair actually changed
   ([curate.ts:490](apps/studio/src/worker/jobs/curate.ts#L490)), so a beat repaired from a
   carried-over finding is re-reviewed next round. `stop` then reports the truth:
   `nothing_repairable` only when nothing is.
5. **Chain blame.** A new pure `chainBlame` beside `crossBeatBlame`
   ([loop.ts:154](apps/studio/src/worker/agents/curator/loop.ts#L154)), which already re-attributes a
   cross-beat script finding to the revised beat that caused it. A review issue whose `label`
   evidence names an element is blamed on the beat of the chain that **added** that element;
   `boardState` and `describeBoard` already record which beat added what. Applied where review issues
   become repair requests, and where step 4 writes the person's sentence.

**What the person sees.** A repair may change a beat the person just edited. The run page shows one
line per changed beat saying what it changed — the material is already recorded
(`RepairOutputSchema`: per beat `script` kept|revised, `board` kept|remapped|redrawn, narration
before and after) and already rendered in that shape by `RegenerateOutcomeSchema`
(`↻ b2 board: changed`). A new `repairSummaryLines` beside `regenerate-outcome.ts` reuses it.

**Files.** `core/orchestrator/pipeline.ts`, `core/services/gate-edits.ts`, `worker/jobs/curate.ts`,
`worker/agents/curator/loop.ts`, `core/services/regenerate-outcome.ts`,
`packages/shared/src/curator/repair-outcome.ts`, `web/lib/run-page.ts` + `RunView.vue`. CLAUDE.md's
orchestrator "Order" bullet ("then the Curator with repairs off") and its "Edits" bullet.

**Tests.** `acceptance/gates.test.ts` — "a scenes edit re-timed and curated again" changes shape: the
edit now gets a repair round, and a finding on an untouched beat is carried, not re-derived.
`jobs/curate-loop.test.ts` — a scoped round with a repairable blocker on an unchanged beat repairs it
instead of stopping `nothing_repairable`. `acceptance/regenerate.test.ts` — a regenerated beat is
still badged, not repaired (`badgeOnly` holds). New `loop.test.ts` cases for `chainBlame`, over run
#5's saved reports. A web test for the repair-summary line.

**Fixtures.** None re-recorded. The `Harness` answers an uncovered Scriptwriter revise call with
`reviseAnswer` (the beat as its prompt says it stands), so an edit's new repair round resolves to a
no-op revision and ends `clean`/`no_progress` without new recordings. Confirm
`worker/orchestrator.test.ts`'s pinned stage sequence is unaffected — the all-auto run never takes
the `edit_` path.

**Risk.** Low-medium. The real risk is an edit being overwritten by a repair the person disagrees
with: keep-best guards the worse case, but a repair that "improves" a deliberate edit is a new
failure mode. The one-line summary is the mitigation — it makes the overwrite visible rather than
silent. Watch for it in the two acceptance runs.

---

## Step 2 — "Fix automatically"

**What changes.** A gate action that re-runs step 1's scoped repair on the blocked beats only.

- A new `fix` in `GATE_DECISION_ACTIONS`
  ([events.ts:24](packages/shared/src/domain/events.ts#L24)) and a `{ action: 'fix' }` member of
  `GateDecisionRequestSchema`, handled beside `regenerateAtGate`: requests come from the gate's
  blocking badges through `repairRequests` (fields from `FIELD_OWNERS` and the issue path, the review
  issue's own `problem` + `Fix:` text as the note — already written, no note parsing), then
  `moveTo('repair')` with `step_requests.repair = { requests }` and
  `step_requests.curate = { scope: { sinceSpecVersionId } }`.
- `needsPlanChange` findings (Director- and Researcher-owned) are left out of the requests and
  reported in the response, so a fix never burns a round on something no repair can touch.

**No new pipeline stage and no new column.** It reuses the existing `repair` → `curate` path that a
beat regenerate already uses, so there is no new step. Auto mode's "try once before stopping" is
**derived, not stored**: the auto attempt writes a `gate` event with `decidedBy: 'auto'` and
`decision: { action: 'fix' }` (both values already exist — `DECIDED_BY` is `['auto', 'user']`), and
`snapshot.ts` counts those for the gate since it last opened into a new `autoFixTried: boolean`.
`decide` gains an `auto_fix` branch in `decideGate` before `await_review`, when
`s.blocking.length > 0 && !s.autoFixTried`.

**If that proves unsound, the fallback is a column.** The derivation depends on the "since it last
opened" window being right; get it wrong and the run either loops or never tries. If pinning it in
`decide.test.ts` and `snapshot` turns fiddly, fall back to a `gates.fix_rounds` integer column reset
by `reopenGate` — a new migration, append-only. Decide this in the first hour of the step, not at the
end.

**The refactor this needs.** `repairRequests`, `blockingKeys` and `beatOfPath` live in
`worker/agents/curator/loop.ts` and `input.ts`, but `decide`/`advanceRun` and the gate services are
core. They are pure, so they move to `packages/shared/src/curator/` (`repair.ts` is already there).
A separate first commit; it touches the P1C.14 E1 "where things live" convention in the right
direction.

**Files.** `packages/shared/src/domain/events.ts`, `packages/shared/src/api/gates.ts`,
`core/services/{gate-decisions,gate-regenerate}.ts`, `core/orchestrator/{decide,advance,snapshot}.ts`,
the moved pure helpers, `server/routes/gates.ts`, `web/components/gate/GateDecisionPanel.vue`,
`cli/commands/gate.ts`, CLAUDE.md.

**Tests.** `decide.test.ts`: the `auto_fix` branch, tried-once, a gate with only `needsPlanChange`
findings going straight to review. New `acceptance/gate-auto-fix.test.ts`: a seeded blocking finding
at G3 is fixed with no person and the gate auto-approves; a second block stops. `cli.test.ts` for the
`gate <run> fix` command. `worker/orchestrator.test.ts`'s pinned stage sequence gains the
`repair`/`curate` visits when a finding blocks.

**Fixtures.** None re-recorded; the acceptance test seeds a finding the existing recordings can
answer, or falls back to `reviseAnswer`.

**Risk.** Medium, and the highest of the first four. It can spend money in a loop; the cost cap is the
backstop and a `log` event per attempt keeps it visible. The run page and timeline must say "fixing"
rather than "needs you" while the run sits in `repair` after the gate opened.

---

## Step 3 — default gate profile

**What changes.** `AutoApproveSchema`'s per-gate default
([run.ts:76-83](packages/shared/src/domain/run.ts#L76)) becomes `true` for `research`, `beat_sheet`
and `scenes`, and stays `false` for `draft`. Per-run and per-app overrides are untouched — only the
default moves. The CLI gains `--manual-gates` (all four manual, today's behaviour); `--auto` and
`--auto-final` stay and become no-ops that are accepted silently.

**Files.** `packages/shared/src/domain/run.ts`, `cli/args.ts`, `cli/commands/run.ts`,
`web/lib/new-run-options.ts` and `NewRunOptions.vue` (initial checkbox state), CLAUDE.md, and the five
design-doc lines **in the same commit** (see below).

**Tests.** `domain/run.test.ts`, `cli/args.test.ts`, `cli/cli.test.ts`,
`web/lib/new-run-options.test.ts`. Check `ui:seed` does not rely on the old default for the runs it
parks at G1-G4 (it sets gates per seeded run, but confirm).

**Fixtures.** None. `eval run` sets `--auto --auto-final` explicitly, so a batch keeps its meaning;
note in the design doc that eval still differs from the default at G4.

**Risk.** Low, and the best ratio in the plan. One real consequence: a bad plan now costs a whole
video instead of stopping at G2. The cost cap bounds it, and G4 is where the person was going to look
anyway.

---

## Step 4 — one plain sentence, Fix again / Accept anyway

**What changes.** G3 and G4 lead with one sentence per blocked beat, then two buttons. **No "Cut this
beat" in this plan.**

- **The sentence.** `GateBadge` already carries the Curator's own `problem` and `fix` prose
  (`badgeProblem`, `reviewBadgeMessage`), and code findings' messages are written to be acted on. A new
  pure `beatVerdict(badges)` in `packages/shared/src/curator/` picks the worst blocking badge per beat,
  after step 1's `chainBlame`, and renders one sentence; the rest fold. No code, category or path in
  the default view.
- **Fix again** is not a new action: it is `regenerate` with `target: 'beat'`, `fields` from the
  badge's owner (known, so no keyword guessing) and `feedback` defaulting to the badge's `fix` text,
  editable. Small work on the existing `RegenerateBeat`.
- **Accept anyway** is `approve` with a new required `override: { reason: string }`. The server refuses
  it when any blocking finding is a code check (`source: 'code'`, which covers validity codes since
  those are code findings) with a new `OverrideNotAllowedError` (400) naming what cannot be waived. The
  reason rides in the existing `gate` event's `GateDecisionRecord`, so it is a record on the event log,
  not a new audit trail.

**Files.** `packages/shared/src/curator/` (verdict), `packages/shared/src/api/gates.ts`,
`packages/shared/src/domain/events.ts`, `core/services/gate-decisions.ts`, `core/errors.ts`,
`server/errors.ts`, `web/lib/{scenes-gate,draft-gate,gate-view}.ts`,
`web/components/gate/{ScenesGate,SceneBeatDetail,DraftGate,CuratorBadge,GateDecisionPanel}.vue`,
`cli/commands/gate.ts`.

**Tests.** Shared unit tests for `beatVerdict`. `acceptance/gates.test.ts`: an override on a review
finding approves and records its reason; an override with a code finding among the blockers is a 400
and nothing changes. Web: `ScenesGate.test.ts`, `GateView.test.ts`.

**Fixtures.** `ui:screens`' `scenesGateCheck` and `draftGateCheck` gain the sentence and the two
buttons; their answers are built from the seeded spec, not recorded, so no agent recording changes.
The seed itself needs no rebuild (no pipeline change), but a seed serves one `ui:screens` pass.

**Risk.** Medium. "Accept anyway" is the one place a person can ship a video the checks call wrong, so
the refusal rule has to be exactly right: review findings only, reason required, refusal names the
code findings. Keep it in one pure predicate with a test per branch.

---

## Step 5 — note routing by a cheap LLM call

**The problem.** `step_requests` is per-step and used once, and `TARGETS_AT.beat_sheet` is
`['director']` alone. A G2 note goes into the Director's FEEDBACK section and nowhere else; the
Scriptwriter then runs fresh, knowing nothing. A "no 10^6" note is a Scriptwriter and Generator
instruction that can only be entered at a gate the Scriptwriter has not reached. Keyword routing is
not an option: `feedbackAbout` reads "no 10^6" as `both` — it has no cue word at all.

**What changes.** Two halves.

**(a) The router call.** A new call role `router` in `LLM_CALL_ROLES`
([llm.ts:23](packages/shared/src/config/llm.ts#L23)) borrowing the `analyst` model
(`BORROWED_MODELS.router = 'analyst'`; every role but `director` already defaults to
`deepseek-flash`, the cheapest configured). It takes the note, the beat list with each beat's
narration, headline, tags and board summary, and returns
`{ beatIds: string[], fields: 'narration' | 'board' | 'both', why: string }`, checked against the
spec's beat ids. The UI shows it as a one-line preview — "Beats b3, b5 · narration — the note is
about a number said out loud" — with a **Go** button; the person can correct the beats and fields
before pressing it. Then it is step 4's Fix again, with the note as feedback.

It is a run cost, counted against the cap, and `METADATA_REPAIRS`-style: one repair, and a failure
falls back to showing every beat with the note unrouted rather than blocking the person.

**(b) The standing note.** A note becomes a run note that every **later** writer reads: a `run_notes`
table (run id, gate, text, the agents it reaches, created_at, active) and `activeRunNotes(db, runId,
agent)` beside `activeStyleRules`. Each writer reads its notes once and records them in its step
input, as it already does for style rules — Director, Scriptwriter, Generator, Curator, and a
repair's two.

**Placement is the main constraint.** Style rules sit last in the _system_ message so the cached
prefix holds. Run notes are run-specific, so they go in the **user** message, or the Generator's
byte-identical prefix test (`generator/prefix.test.ts`) fails and every beat loses its ~30k-token
prefix cache hit. The prompt must also separate the two clearly: a rule is standing policy across
videos, a note is this video only.

**Files.** `packages/shared/src/config/llm.ts`, `core/agents/output-schemas.ts`,
`core/agents/prompts/router.v1.md`, a new `worker/agents/router/`, `core/db/schema.ts` + a migration,
`core/db/repositories/run-notes.ts`, `core/services/run-notes.ts`, `core/agents/sections.ts`, each
agent's input builder and step-input schema, `shared/api/gates.ts`,
`core/services/gate-decisions.ts`, the gate panels and the CLI's gate reply.

**Tests.** New `acceptance/run-notes.test.ts`: a note left at G2 appears in the Scriptwriter's and the
Generator's prompts for that run and in no other run's; the router's answer routes a note with no cue
word to the right beats. `generator/prefix.test.ts` must still pass with a note present. Router check
unit tests (unknown beat id, empty beats). Service and repository tests.

**Fixtures to re-record.** A new `worker/agents/router/fixtures/responses/router.json`, plus a
`router:fixture` script in the shape of `analyst:fixture` (invented notes on the rate limiter's
recorded spec, each printed against its expected routing). The assembled-prompt snapshots
(`core/agents/__snapshots__/*.prompt.txt`) are built with no note, so they do not change; add one
`scriptwriter.with-note.prompt.txt` beside `scriptwriter.with-rule.prompt.txt`. Add `router.v1` to
`PROMPT_VERSIONS` and to the design doc's "Agent system prompts" section **word for word** —
`prompts/verbatim.test.ts` compares them. `stage-job.test.ts`'s "pack == prompt" holds; the pack-size
snapshots grow only when a note exists.

**Risk.** Medium-high, the highest in the plan. It adds a table, a model role, a prompt, and touches
every agent's input, and it risks the Generator's prefix cache. It is also the step whose value is
least certain: if steps 1-4 get human actions to 0-1 on the two acceptance runs, the router may be
solving a problem that no longer occurs. Build it last and judge it on those runs.

---

## Step 6 — Advanced toggle

**What changes.** A collapsed **Advanced** toggle, off by default, on G1-G4, holding the raw JSON edit
(`JsonEditBox`), the finding codes and categories, fact and number ids, the paths that today sit in
`title` tooltips, and the per-agent cost breakdown (`CostMeter`'s per-role rows; the video total stays
visible). The default view keeps prose and one total.

**Files.** `web/components/gate/{GateDecisionPanel,GateFindings,CuratorBadge,ScenesGate,SceneBeatDetail,DraftGate,BeatSheetGate,ResearchGate}.vue`,
a new `AdvancedPanel.vue`, `web/components/CostMeter.vue`, `web/lib/gate-view.ts`. The toggle's state
belongs in localStorage beside `studio.colorMode` (`lib/color-mode.ts` is the pattern), so it is not
re-opened every page load.

**Tests.** `GateView.test.ts` and each gate body's test: codes are present but behind the panel, and
the default view has none.

**Fixtures.** `ui:screens` screenshots `g3`, `g3-light`, `g4`, `g2`, `g1`, and the checks that assert
on findings by name (`readabilityCheck`, `beatSheetGateCheck`, `scenesGateCheck`) need their selectors
updated. Budget one `ui:seed` + `ui:screens` pass.

**Risk.** Low, but it is the step most likely to break `ui:screens` in small ways. It comes after step
4 so the panel is built once against the final layout.

---

## Step 7 — human-actions counter

**What changes.** The metric the whole plan is judged by, in two places.

- **Definition** (pure, `packages/shared/src/memory/` or beside the eval metrics): a human action is a
  `gate` event with `decidedBy: 'user'` and a `decision.action` of approve, reject, edit, regenerate or
  fix. The count that matters is **actions before the G4 approval**; the G4 approval is reported
  separately, since it is the one action the design wants.
- **Run page:** a line near the cost meter — "2 human actions" with each action and its gate on hover,
  from the run's own events (already streamed).
- **Eval report:** a `humanActions` total beside `humanStops`, which already has its own section
  ([report.ts:121](apps/studio/src/core/eval/report.ts#L121)) and compare row. Add it to
  `EvalTotalsSchema` with `.default(...)` as `fallbacks` and `clarity` do, so `--compare` still reads
  an older report's JSON and shows the column as n/a.

**Almost free.** `collect.ts` already gathers `gate` events and `GateEventFact` already carries
`decidedBy` and `action` ([collect.ts:150-162](apps/studio/src/core/eval/collect.ts#L150)). This is a
pure function over existing facts plus a line of rendering.

**Files.** `core/eval/{metrics,report}.ts`, `core/services/run-timeline.ts` or a new
`core/services/human-actions.ts`, `shared/api/run-detail.ts`, `web/lib/run-page.ts`, `RunView.vue`,
CLAUDE.md's eval "Measured:" paragraph.

**Tests.** `core/eval/metrics.test.ts` (a video with an edit and an approval counts 1 before G4),
`acceptance/eval-report.test.ts`, a web test for the line.

**Fixtures.** None.

**Risk.** Low. The only judgement is what counts: a regenerate that changed nothing still cost the
person an action, so it counts; an auto-fix (`decidedBy: 'auto'`) never does.

---

## Acceptance

**(a) Run #5 from its current G3 state** reaches no blocking findings with one "Fix automatically",
and no beat without a finding changes. Checked by hand against the live data dir after step 2, not in
CI: it calls the real model and is not deterministic. Record the before/after badge sets and the
changed-beat list in the step's commit message. The CI equivalent is
`acceptance/gate-auto-fix.test.ts`.

**One of its three findings could not be repaired at all, and that is now fixed.** v9, the gate's
current subject, blocks on three badges, all repairable owners and none `needsPlanChange`:
`claim_drops_condition` on `halving_summary` (Scriptwriter), `visual_contradicts` on
`sorted_first_mid` and `label_on_wrong_element` on `spec_card` (both Generator). The first was
unsatisfiable as the check stood: `num-1`'s context is "… when n ≈ 2^20 ≈ 10^6", whose condition
clause yields the single stem `n`, so no wording of the card could clear it — which is why that beat
cycled through two repair rounds and two hand edits. Fixed before step 1 in its own commit: key-word
stems under three letters are dropped, a condition's values are read instead, and a clause requiring
neither words nor numbers is no condition. Run #5's real card passes now, so acceptance (a) turns on
the two Generator findings, which is what this plan is about.

**(b) Two new real runs with default gates** need 0-1 human actions before the G4 approval and stay
under the cost cap. Run them after step 4 (steps 5-7 are judged on their result). **No batch run.**

---

## Design doc and severity table

The design doc is the master (rev 248) and its wording ships in the same commit as the code.

- **Step 3** contradicts five lines: the summary table's "Per-gate auto-approve checkbox or manual
  review" (25), "Each gate has an auto-approve checkbox" (65), "Each gate is skipped when its
  auto-approve flag is set and there are no blocking issues" (1436), "`--auto` approves gates 1-3 when
  nothing blocks; gate 4 needs `--auto-final`" (1455), and New run's "auto-approve checkboxes with an
  'auto-approve all' toggle" (1668). The mechanism is unchanged; only the default moves, `--auto`
  stops meaning anything and `--manual-gates` appears.
- **Step 1** has nothing to contradict in the design doc — `edit_curate`'s `repair: false` is stated
  only in CLAUDE.md ("then the Curator with repairs off") and in the pipeline table; both change. The
  P1C.9 orchestrator block (1436-1442) gains a line that a gate edit is repaired and scoped like any
  other round.
- **Step 2** adds a fifth gate decision, so `GATE_DECISION_ACTIONS` and the P1C.9 gate-API wording both
  change, as does CLAUDE.md's gate-API bullet.
- **Step 5** needs `router.v1` added to the design doc's "Agent system prompts" section **word for
  word** (`prompts/verbatim.test.ts` compares the file with the doc) and a new call role in its LLM
  client section. This is the step with the most doc surface.
- **Step 6** touches the Phase 1D U5 gate-3 description (1705-1706) and U7's settings description.
- **Step 7** adds a line to the eval report's measured list, and the phase-1 "done when" list should
  gain the 0-1 human-actions target beside "passed the gate reviews with only small edits".

**The severity table needs no change at all.**

- Step 4's "overridable" is derivable from what the table already says: a review badge
  (`source: 'review'`) is overridable, a code finding never is, and validity codes are code findings.
  State it in the one-table section as a derived rule. A third column would be a second axis to keep
  in step with the first, for nothing.
- Step 1 changes which beats a repair reaches, not any code's `repair` or `gate` rating.
- Step 2's auto-fix respects `gateBlocking` unchanged; it only tries once before stopping.
- A note (step 5) is not a check and has no rating.

**Rule 9, "keep process light", holds.** The override reason and the auto-fix attempt both ride on the
existing append-only `gate` event. No approval chain, no audit register. **Rule 5** holds: step 2's
refactor moves pure helpers into shared so core can read them; nothing new runs in a request handler.

## Out of scope

Logged in `docs/TODO.md` rather than done here:

- The Generator does not exit the compared middle item when a range is dropped (run #5's
  dog-never-exits defect itself, as opposed to who gets blamed for it).
- The Scriptwriter's "show the cited number as written" wording.
- `claim_drops_condition` does not accept a condition written in words.
