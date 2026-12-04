# P1C.14 / P1D.11: external stages, build plan

The build plan for answering a pipeline stage in an external chat model (ChatGPT, Gemini, Claude
on the web) instead of the in-app agent: export the stage's prompt pack, paste the chat's answer
back, check it exactly as the in-app answer is checked, and let the run go on. Written
2026-12-03, amended as the steps landed. The design doc's "P1C.14 decisions" (rev 243) is the
spec; this file is how it is built.

**Scope (amended):** phase 1 covers **research, direct and script** only. The plan's E7
(Generator) and E8 (Curator) are dropped; external Generator and Curator stages are a TODO in
`docs/TODO.md`.

## Decisions

- **D1. Prompt assembly and checks live in core as stage contracts.** The prompt builder,
  templates, variables, sections, output schemas, the three stages' input builders and checks, and
  `normalize` / `evaluateAnswer` / `repairMessage` moved to `#core/agents`. The worker keeps only
  the model call. The server can then build packs and check answers at once (no LLM loop, TTS or
  render runs there, so rule 5 holds).
- **D2. An external stage is a step that waits; its input is frozen when exported.** At such a
  step `decide` returns `await_input`: the run is `awaiting_input` with no job queued. The first
  export creates the `run_steps` row (`awaiting_input`, `created_by = external`) with its input,
  saved check context and pack. Answers are checked against that frozen step, never a rebuilt
  one. "Rebuild pack" skips the old step and freezes a new one.
- **D3. The server validates the answer; the stage's own job finishes it.** A good import stores
  the answer and sets `step_requests[<step>].external = { stepId, label, answerPath }`; the
  orchestrator queues the usual job, whose `ask` reads the saved answer instead of calling a model
  and re-runs the same check. Everything after the call is the in-app code path.
- **D4. Every import attempt is an `llm_calls` row:** model `external:<label>`, $0, the pack as
  the prompt file, the pasted text as the response, a failed attempt with `invalidOutputError`.
  The LLM viewer, call counts, cost per role and the eval see external work with no new plumbing.
- **Context (decided before E3, built in E4):** each stage's check context is saved beside its
  frozen input (`<stage>/context-<step>.json`, in-app runs too), in a small strict schema holding
  only what that stage's check reads. Checks always read it back, never rebuild it.

## The pack

```
# Explainer Studio prompt pack · run 42 · director · step 311 · sha 1a2b3c · 61,204 chars ≈ 17.5k tokens
(How to use: paste everything below SYSTEM into a new chat; reply with the JSON only.)
===== SYSTEM =====
<system message, byte-identical to the in-app call>
===== USER =====
<user message, byte-identical, a regenerate's FEEDBACK included>
Return only JSON matching the schema.
```

- The catalogue is never trimmed (the closed lists make the answer checkable).
- Above `PACK_ATTACH_ABOVE_CHARS` (100k) the UI and CLI say to attach the pack as a `.txt` file
  instead of pasting it. The rate limiter's Director pack is just past it.
- Sizes (`chars`, `estTokens` at 3.5 characters a token) are in the header and the API, and
  recorded per topic in `worker/jobs/__snapshots__/prompt-pack-size.<topic>.json`.

## Import

1. **Extract** with the shared normalizer (fences, prose, aliases, numeric strings), plus: a later
   fence is tried when the first does not parse; a parse error names the line, column and text; an
   answer that stops inside its JSON is reported as cut off, probably by the chat's output limit.
   These apply to in-app answers too.
2. **Check** with `evaluateAnswer` over the frozen step's contract (same schema, aliases, check).
3. **On failure** the response is a 200 with `ok: false`, the issues and a `fixMessage` (the
   in-app repair message, at most `MAX_FIX_ISSUES` (40) issues, blocking first, then "… and N
   more"). 400 is a malformed request; 409 a run not waiting at that stage, no pack exported, or
   an answer to a pack rebuilt since (`stepId`).

## After a good import

- Steps carry `created_by = external` and `source_label` (migration 0013).
- An external script makes spec version 1 `external` with its label; later versions (TTS,
  Generator, Curator) stay the agent's.
- Which stages are external: `settings.external = { stages, label? }` (run override and snapshot,
  patchable between jobs); a one-off is `step_requests[<step>].external = true | false`. Parts
  inherit it; a part's wait for the part before it comes first.
- The Curator still reviews imported work: nothing skips curate or the gates.

## API, CLI, UI

**API** (`shared/api/external.ts`)

- `GET /api/runs/:id/stages/:stage/prompt-pack`: freezes the step on first read; the same pack
  (step, sha) after.
- `POST /api/runs/:id/stages/:stage/prompt-pack/rebuild`.
- `POST /api/runs/:id/stages/:stage/import` (`text`, `label?`, `stepId?`, `checkOnly`).
- `POST /api/runs/:id/stages/:stage/mode` (`external`, `label?`): the step the run is at, only
  that one. To external cancels its queued job (a cap-paused run's too); to in-app queues it.
- Gate decisions: `approve` takes `externalNext` (the Director after G1, the Scriptwriter after
  G2); `regenerate` takes `external` (Researcher, source, Director). Elsewhere a 400.

**CLI**

- `studio run … --external research,direct,script`
- `studio gate <run> approve --external-next`, `gate <run> regenerate … --external`
- `studio external <run> export [--stage] [--out <file|->] [--rebuild]`
- `studio external <run> import [<file>|-] [--stage] [--label] [--step] [--check-only]
[--fix-out <file>] [--dry-run <dir>]`: a passing import follows the run.
- `studio external <run> mode in-app|external [--stage] [--label] [--dry-run <dir>]`
- A run waiting for input prints its export and import commands and exits 0.

**UI (P1D.11)**

- `ExternalStagePanel` replaces the run page's planned panel: size line, Copy, Download `.txt`,
  the attach advice above 100k characters, a label picker, the paste box, Check (issues by human
  label, never a JSON path), Copy fix message, Import and continue, Rebuild pack, Switch to
  in-app, and one line saying the pack carries source text to a third-party chat.
- Gates: "Approve and do the next stage externally" (G1, G2) and "Redo externally" (G1
  Researcher, G2 Director).
- New run options and the run settings panel: a per-stage external toggle.
- An "external · <label>" badge on the timeline's step and the gate header.
- `awaiting_input` in Runs' "needs you" section and in the run banner.

## Build steps

| Step    | What                                                                                                                                                                    | Acceptance                                                                                                                                                                                                                       | Landed               |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| **E1**  | Move prompt assembly, the three stages' inputs and checks, `evaluateAnswer` and the normalizer to `#core/agents` (a pure move)                                          | Every prompt and message snapshot byte-identical; typecheck, lint, tests green                                                                                                                                                   | `f89b608`            |
| **E2**  | `StageContract` per stage (`freezeInput`, `prompt`, `schema`, `aliases`, `check`); research, direct and script become prepare → ask → finish with ask = `callJson`      | Job tests unchanged; per topic, contract prompt == in-app prompt                                                                                                                                                                 | `f67f43e`            |
| **E3**  | `awaiting_input` run and step status, migration 0013, `settings.external`, the step request, the snapshot field, `await_input` in `decide` and `apply`, the mode switch | `decide.test` per stage (waits, imported → enqueue, part order, paused, cancelled, back to in-app); a run with `external: ['direct']` waits at `direct` with no job; cancel and rerun from there                                 | `97071c5`            |
| **E4**  | Saved check contexts; `exportPromptPack` and `renderPromptPack`, freeze and rebuild, sizes, the GET route, `studio external export`                                     | Pack messages == `BuiltPrompt` for the three stages; ends with the line; same sha on repeat; size snapshot committed; a check from a saved context matches the in-app check                                                      | `92a6f4b`            |
| **E5**  | `checkStageAnswer`, the fix message, `llm_calls` rows, the normalizer additions, the import route with `checkOnly`, `studio external import --check-only`               | Fenced answer with prose passes; invalid JSON gives a fix message with line and column; a truncated answer is flagged cut off; issues match in-app `evaluateAnswer` on the same text; 409 when not waiting                       | `ffdec55`            |
| **E6**  | The imported path in `runStageJob`; a passing import hands off to the stage's job; spec provenance; Gate 2 reads a saved context                                        | Round trip per stage with the tokenizer's recorded answers pasted fenced (zero model calls for that role); imported Director → G2 → approve → in-app script → G3; mixed run: research external, Director in-app, script external | `b3b70e6`            |
| ~~E7~~  | ~~Generator: per-beat import~~                                                                                                                                          | Dropped from phase 1 (TODO)                                                                                                                                                                                                      | —                    |
| ~~E8~~  | ~~Curator: pass packs and imports~~                                                                                                                                     | Dropped from phase 1 (TODO)                                                                                                                                                                                                      | —                    |
| **E9**  | CLI: `run --external`, gate flags, follow output                                                                                                                        | `cli.test`: tokenizer `--external direct --dry-run`, export to a file, import from stdin, run follows to G2                                                                                                                      | `3cdeba9`            |
| **E10** | UI (P1D.11), and `studio external <run> mode`                                                                                                                           | `lib/external-stage` and view tests; `ui:screens` `externalStageCheck`: clipboard read back == API pack, broken paste → issues and Copy fix message, fixture plan → Import and continue → G2 live with the badge; light and dark | `c7fcbe3`, `cb6f367` |
| **E11** | CLAUDE.md "External stages" section, TODO follow-ups, this table; a dev-entrypoints smoke test (Vite config with plain Node, the server entry under tsx)                | `pnpm test` fails when shared stops loading under Node type stripping (checked on the pre-`6f2843a` `json-scan.ts`)                                                                                                              | `53a8b9b`            |

## Changes from the plan, as each step reported them

**E2**

- Three stages, not five; generate and curate keep their own jobs.
- The contract also carries the step's `inputPath` and `outputPath`, so the server's freeze writes
  the same files.
- The Director's and Scriptwriter's checks read the channel handle and reference names when the
  input is frozen, not at call time.
- `ResearchJobDeps`, `DirectJobDeps` and `ScriptJobDeps` became one `StageJobDeps`.

**E3**

- Context persistence moved to E4 (it needs serialisable context schemas, which is freeze work).
- The mode switch's `label` sets `settings.external.label`, the default for later imports.
- Small additions: the CLI follow loop stops on a waiting run; Runs and the status colours show
  `awaiting_input`; the eval report treats it as waiting; drizzle-kit's generated 0013 was fixed
  by hand (it selected the new column from the old table).

**E4**

- No sha in the size snapshot (the research prompt holds fetch dates); same-sha is tested by
  freezing twice.
- The previous part's narration is prompt-only, not in the saved context; its version id is in
  the step input.
- A frozen step takes the run's default label, else `external` (the DB requires one); the import
  sets the real one.

**E5**

- A passing import did not move the run yet (that landed with E6).
- A check-only import writes nothing, no `llm_calls` row either.
- The prompt file of an import's call is the pack's own `.txt`; the LLM viewer reads it back.
- Import attempts belong to no job (`isExternalModel`).
- The JSON scanner moved to shared (`text/json-scan.ts`), used by the normalizer and the web's
  JSON edit box.
- The import takes an optional `stepId` (a rebuilt pack is a 409).
- `--accept-advisories` left out (only Generator and Curator imports needed it).

**E6**

- The CLI's import follows the run after a passing import, and takes `--dry-run`.
- A Director step frozen before E4 has no saved context: G2 builds it from the run with the same
  builder the freeze uses.
- A source renamed after the Director step reaches G2's checks only through a new step.
- The pasted text is saved as `runs/<id>/<stage>/answer-<step>.txt`.

**E9**

- `externalNext` and `external` are gate-decision API fields (not CLI-only); the decision record
  carries `external: true`; a 400 where they do not apply.
- A plan with parts approved with `externalNext`: every part writes its script externally (the
  parent's `script` request moves to each part).
- `regenerate --external` stops at the Director; the Scriptwriter at G3/G4 is not offered.
- The interactive gate prompt has no external option (use the flags). A CLI command to switch a
  waiting stage back to the app came with E10 (`external <run> mode`).

**E10**

- The external label is data, not derived in the page: `TimelineStep.externalLabel` (the stage's
  newest frozen or finished step made externally, or the run's default label while it waits
  before any export) and `GateSubjectDto.externalLabel` (a step or spec version
  `created_by = external`). The scenes and draft gates show it only for an external spec
  version; their curated subject is the app's own, so in practice only G1 and G2 show it.
- "Redo externally" is on the action bar's Researcher and Director regenerates; a source's
  re-fetch row has no external button (the API's `external` works on it).
- The panel shows the outcome and the issues; the fix message itself is only copied, not
  shown (it names JSON paths, for the chat).
- The settings panel's toggles are enabled only between jobs (at a gate, waiting for an answer,
  paused), as `PUT …/settings` allows; the stage the run is waiting at switches from the panel.
- The run settings snapshot lists the external stages and the default label.

**E11**

- The CLAUDE.md section gathers what the orchestrator notes held (waiting, packs, imports,
  hand-off) under one "External stages" heading, with the flow and a test list; the orchestrator
  keeps a pointer.
- Added: `src/server/dev-entrypoints.test.ts`, after `6f2843a` (shared stopped loading under
  Node's type stripping, which only `ui:screens` caught). It loads Vite's config with plain Node
  and starts the server entry under tsx in child processes; the worker entry is a TODO.
- Smaller follow-ups found along the way are one TODO entry ("External stages: smaller
  follow-ups"), beside the Generator and Curator one.
