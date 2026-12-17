# Explainer Studio

## Product

A local, single-user app that generates YouTube Shorts (9:16, 45–90 s) explaining system design and
AI topics for engineers. One channel, two series (System Design, AI). Runs are started manually;
output is an MP4 + SRT that is uploaded by hand.

The LLM writes story and structure only. A fixed renderer, a growing library of primitives and
patterns, and a layout engine produce every pixel.

Full design and the build plan (prompt IDs such as P0.3 and P1A.3) live in
`Tech Explainer Studio Design and Claude Code Prompts.md`, **the master design doc** (the shared
online copy is archived at rev 248). Edit it directly: when a change needs design-doc wording (a
prompt, a decision, a requirement), write it there in the same commit, keeping its existing style
and structure. Prompt files must still match it word for word (`verbatim.test.ts`).

## Pipeline

```text
Topic + links -> Source ingestion
  -> Researcher    (cited fact notes)                          -> Gate 1: research
  -> Director      (topic class, devices, hero metric, beats)  -> Gate 2: beat sheet
  -> Scriptwriter  (narration, headlines, tags)
  -> TTS           (Kokoro, audio + word timestamps)
  -> Generator     (board scene JSON per beat)
  -> Curator       (validation, fact/quality review, auto-repair) -> Gate 3: scenes
  -> Draft render  (low-res, per beat)                         -> Gate 4: draft
  -> Final render  -> MP4 + SRT
```

- Every gate has an auto-approve checkbox per run; otherwise it waits for review in the UI. The
  default profile (`DEFAULT_AUTO_APPROVE`, the simple-review plan step 3) is gates 1-3 on and the
  draft off, so one video costs one review; `MANUAL_AUTO_APPROVE` (`studio run --manual-gates`)
  is the older all-manual profile, and fixture runs pin it (`fixtureRunSettings`).
- At any gate the user can edit (form or raw JSON) or regenerate a single beat with feedback.
- Agents, TTS and rendering run in the worker. Everything that touches pixels or audio is
  deterministic code.

## Repo layout

```text
apps/studio/            one Node app, four entrypoints
  src/server/           Hono HTTP API (thin handlers; enqueue work, never do it)
  src/worker/           job runner: agents, TTS, render (separate process)
  src/cli/              `pnpm studio`: start and drive runs from a terminal (see "Studio CLI")
  src/core/             Node-only code shared by server + worker (config, data dirs)
  src/web/              Vue 3 + Vite SPA (Vue Router, Pinia, Tailwind v4; see "Web app")
  drizzle/              generated SQL migrations (drizzle-kit)
  tts-python/           Kokoro-82M env (uv, pinned) and its JSON-lines server (see "TTS")
packages/shared/        Zod schemas, catalogues, inferred types (consumed as TS source)
packages/renderer/      Remotion compositions (React), the theme system and the asset library (see "Renderer")
data/                   runtime data: SQLite DB, runs/, topics/, assets/, exports/ (gitignored)
docs/TODO.md            follow-ups logged instead of done
```

Prerequisites: `nvm use` (Node 24, from `.nvmrc`), then `corepack enable pnpm` so `pnpm` resolves to
the version pinned in `packageManager`. Re-run it after switching Node versions; do not install pnpm
globally.

Commands (from the repo root): `pnpm dev` (server, worker and Vite via `concurrently`),
`pnpm build`, `pnpm typecheck` (each tsconfig project with `-p`, never `--build`: build mode
judges a project up to date from its own `include` files, so a change in `shared`, which the
others import as source, went unchecked), `pnpm lint`, `pnpm format`, `pnpm test` (one package at a time:
each Vitest already uses every core, so running the three together only made them compete and
timed out the pipeline tests, for no time saved), `pnpm studio …` (the CLI). The visual regression
test is separate: `pnpm --filter @explainer-studio/studio test:visual` (see "Golden fixtures").
TTS: `pnpm tts:setup` (needs `uv`; installs nothing global) and `pnpm tts:doctor` (see "TTS").

Dev ports: the UI is on http://localhost:4310 (`WEB_PORT`, Vite, `strictPort`) and the API on 4311
(`PORT`, Hono, bound to 127.0.0.1 only). Vite proxies `/api` to `127.0.0.1:<PORT>`; both defaults
come from `EnvSchema`.

## Architecture rules

1. **No code per video.** Every video is a `VideoSpec` JSON. The renderer is generic and reads any
   spec. Code changes only when a primitive, pattern, layout or theme is added.
2. **The LLM never outputs coordinates or sizes.** It outputs logical content (beats, elements,
   patterns, labels, events, focus). The layout engine computes positions, sizes, focus and camera.
3. **Cross-package types are Zod schemas in `packages/shared`.** Infer TS types with `z.infer`;
   never hand-write a duplicate interface. Validate at every process and network boundary.
4. **Registries, not switch statements.** Primitives, patterns, layouts and themes are each
   registered with an id, a Zod props schema and an LLM-facing description. Adding one must not
   require edits anywhere else: catalogues, prompts and validation all read from the registry.
5. **Heavy work runs only in the worker.** LLM loops, TTS and rendering never run in a request
   handler. The server validates input, enqueues a job and returns. ESLint enforces the import
   boundaries between `server`, `worker`, `core` and `web`.
6. **One LLM client.** Every LLM call goes through a single client that logs the prompt, response,
   token counts (cached/uncached/output) and cost. No direct SDK calls elsewhere.
7. **Variety comes from many small composable primitives and patterns.** Never add a generic
   catch-all scene type (e.g. "nodes + arrows in a row") that topics fall back to. When nothing
   fits, record a missing-primitive request in the backlog; do not fall back to a generic scene.
8. **Every animation event is anchored to a narration word** via TTS word timestamps (word index or
   word + occurrence within the beat), or explicitly to a beat start or end plus an offset. Never
   anchor to a fraction of scene time.
9. **Keep process light.** No approval hash chains, audit trails, ADR registers or publishing
   integrations. UI review gates and cited research notes are enough.
10. **Agent prompt convention.** Every agent prompt follows the convention below.

### Agent prompt convention

- **Versioned templates per agent.** Each agent has its own template module with a version
  (e.g. `director@v3`), assembled from named sections. Never one giant string. The version is
  recorded with each LLM call.
- **Closed lists.** Every id the model may use (primitive, pattern, layout, device, action, asset)
  is injected from the registry and stated as exhaustive: "Use only these ids. There are no others."
- **Hard rules as short DO / DO NOT sections.** Short, imperative bullets, not prose.
- **Common mistakes.** A short list of 5–8 mistakes to avoid, specific to that agent.
- **Placeholder examples.** Example values are written as `<example-...>` placeholders so the
  model can't copy them verbatim.

```text
## ALLOWED PRIMITIVES (exhaustive: use only these ids)
- <id>: <one-line LLM-facing description>   # injected from the registry
## DO
- Anchor every event to a word in this beat's narration.
## DO NOT
- Output coordinates, sizes or colours.
## COMMON MISTAKES
- Inventing a primitive id that is not in the list above.
## OUTPUT SHAPE
{ "beatId": "<example-beat-id>", "elements": [{ "id": "<example-element-id>", "primitive": "<example-primitive-id>" }] }
```

## VideoSpec

- Schema and validation live in `packages/shared/src/spec`. Validate with `validateVideoSpec`
  (any stage) or `validateRenderableVideoSpec` (before rendering). Both return
  `{ ok, spec, errors, warnings }`; each issue is `{ path, code, message }` with a JSON path.
- `errors` make a spec invalid. `warnings` never do (e.g. `target_length_mismatch`).
- **Agent output:** errors and warnings the table repairs on count as failures and trigger the
  repair loop; the others are `soft` (listed in a repair turn, never the reason for one). Which
  is which is the one table (below).
- **One table, two columns** (`CHECK_RATINGS`, shared `checks/severity.ts`, reliability-1 fix
  1): every check code has `repair` (the agent whose check raises it retries on it, `repairsOn`;
  else soft) and `gate` (blocking or advisory at G2, G3 and G4, `gateSeverity(code, level)`;
  `term_shown_late` by level, `LEVEL_CHECK_CODES`; `sources_disagree` by the run's disagreement
  rule, `SETTING_RATED_CHECK_CODES`). The Director's, Scriptwriter's and Generator's checks read
  `repair`; G2's split (`splitPlanIssues`) reads `gate`; the Curator (G3, G4) reads
  `laterGateSeverity(code, level, owner)`: `gate`, except that a plan rule on the plan
  (`PLAN_RULE_CODES`, `isPlanRule`: the Director's codes and `layout_mode_not_allowed`) is
  advisory there (G2 decided it), while the plan's accuracy and originality codes
  (`PLAN_ACCURACY_CODES`: `unknown_fact`, `number_not_in_notes`, `mixed_system_numbers`,
  `incident_*`, `example_value_*`, `reference_*_reused`) keep blocking. **Validity codes** (`VALIDITY_CHECK_CODES`:
  the spec renders broken: `child_before_container`, `release_without_lock`,
  `recover_without_reject`, `route_moves_exceed_stops`, `morph_without_change`, `unknown_zone`,
  `unknown_layout_mode`, `events_under_ending_card`, `pin_unresolved`) are repaired and
  blocking everywhere. Repaired, advisory at the gates (`REPAIRED_ADVISORY_CHECK_CODES`): the
  Generator's board craft (crowded boards, a line crossing a card, a draw cut short, focus and
  motion nudges, cross-board variety: the post-pass retries on these), `off_angle` and
  `hook_number_repeated` (a hook number said again later is usually a deliberate callback, so
  G3 and G4 badge it; the repair loop leaves it alone). Neither
  (`ADVISORY_CHECK_CODES`): `key_element_too_small`, `unknown_asset`, `subtitle_word_too_wide`,
  judgement calls (`hook_repeated`, `narration_describes_visuals`, `topic_term_unclear`),
  the beginner guardrails `tag_not_spoken` (asked for once by the Curator all the same,
  `ADVISORY_ROUND_1_REPAIRS`) and `ending_term_not_introduced` (asked of nobody),
  the fallbacks (`number_dropped`, `term_dropped`, `term_declared`, `term_over_budget`, the
  board and tag ones),
  research-gate notices and the Curator's own advisory checks. Everything else is repaired and
  blocking: every other plan and script rule, research problems, unreadable or hidden text,
  numbers and script items not as written, missing attribution, originality, length over
  target. A code not in the table is repaired and blocking; tests keep it complete
  (`checks/severity.test.ts`, renderer `curator-checks.test.ts`: every code a fixture raises,
  and the Curator rates it so).
- **Derived from the table, not a third column** (the simple-review plan, step 4): what a person
  may approve over. A review badge (`source: 'review'`) is the model's judgement about a video
  that renders, so "Accept anyway" waives it with a one-line reason; a code finding never is, and
  a validity code is a code finding, so it is covered already (`overrideRefusal`, shared
  `curator/verdict.ts`).
- **User edits at gates:** a save succeeds when `ok` is true; the UI shows the warnings.
- A narration "word" is whatever `narrationWords()` returns. Word anchors and timed word lists
  both count words this way.
- **Length:** `meta.targetLengthSec`, a run's `lengthOverrideSec` and every `settings.video`
  length stay within `VIDEO_LENGTH_LIMITS_SEC` (15–170 s); a timed track past 170 s is the error
  `timing_too_long`. Prompts state only the configured range (`settings.video`), never the cap.
- `meta.format` is `full` (default) or `card` (title header, 16:9 diagram window, headline,
  subtitles). The Director recommends it (`plan.meta.format`); a run's `settings.format` wins.
  The LLM `meta` spec part (`llmJsonSchema('meta')`) leaves it out. **A card format nobody
  reviews is demoted** once the boards exist (`demoteCardFormat`, the `board_backlog`
  transition): with the run's scenes gate on auto and no `settings.format` of its own, a spec
  whose boards hold more than `CARD_MAX_BOARD_UNITS` (3) things at once
  (`cardBoardOverflow`, renderer `catalog/beat-checks.ts`, counted as `board_too_busy` counts
  them) is saved again as `full`, with the beats and counts in the version's note and a `warn`
  log line; `retime` and `curate` then read it. A format the run set is the person's choice and
  a run whose gates wait keeps the card (G3 shows the stills). Tests:
  `orchestrator/effects.test.ts`, renderer `beat-checks.test.ts`.
- `meta.part` (`PartRefSchema`: `{ index, count }`, optional) marks a part run's spec as part n
  of N of a multi-part video. Code sets it (the `spec` transition, from `runs.part_index` and
  `part_count`); the LLM `meta` part leaves it out. The title block shows it (PART n/N) and the
  checks read it (below: Director checks' `part` context, the Curator).
- A scene's `transitionIn` (cut, fade, slide, zoom-in, zoom-out) applies only to a beat that
  starts a new board; on a `continuesPrevious` beat it is ignored and warned
  (`transition_on_continuing_beat`). `zoomFrom` (with `zoom-in` only, never on a continuing or
  first beat; `invalid_zoom_from`) names an element of the previous board: a semantic zoom.

## Story catalogues

`packages/shared/src/catalogues` (P1C.4): versioned data files with LLM-facing text, the closed
lists for the story layer. `topic-classes` (one entry per `TOPIC_CLASSES`: summary, invented
example topics, `allowedLayoutModes` most typical first, `preferredDevices`, `assetFamilies`
most typical first: the Generator's per-beat asset fill, P1C.12, not in the Director's lines), `devices` (25
narrative devices: `DEVICE_IDS`, `DeviceId`), `layout-modes` (ids, zones, `maxUnits`, text) and
`metaphor-worlds` (7 worlds with `{ concept, metaphor }` mappings).

- Each file lists its ids once (`as const`), its entry schema takes `id` from that list and
  `defineCatalogue` validates it at import: entries must be exactly the ids, in order; text is one
  line. **Bump the catalogue's `version` when an entry changes.**
- **Layout mode data lives only here.** The renderer's `layout/modes.ts` joins each entry with
  its placement behaviour (`Record<LayoutModeId, …>`, so a mode without a placer fails
  typecheck); `LAYOUT_MODE_IDS` is re-exported from there.
- Ids the code relies on are typed against the catalogue (`CHAPTER_DISPLAY_DEVICES` and
  `ENDING_DEVICES` satisfy `DeviceId`).
- **Story ids are validated** in `validateVideoSpec` (`integrity/story.ts`): an unknown device
  (`story.devices`, `beats[].device`), metaphor world, beat layout mode or ending device
  (`story.ending.kind` must be one of `ENDING_DEVICES`) is an `unknown_reference` error; an
  explicit layout mode (story beat or scene) outside the topic class's `allowedLayoutModes` is
  the warning `layout_mode_not_allowed` (a beat that takes its pattern's mode is not checked).
  `withRegistryChecks` adds `unknown_reference` for `suggestedPatternIds` and for a
  `missingPrimitiveRequests[].fallbackUsed` that is neither a primitive nor a pattern.
- **Prompt block:** `renderStoryCatalogues()` (shared, pure) writes a `CATALOGUE VERSIONS` line
  and one closed list per catalogue; `catalogueBlock(registries?)`
  (`@explainer-studio/renderer/catalog`) appends every primitive and pattern as compact JSON,
  one per line, in `buildCatalogue` order (code-unit sort, never `localeCompare`). It is
  deterministic for any registry insertion order and leaves assets out.
  `catalogues/__snapshots__/story-catalogues.txt` holds the story part: review its diff.
  **The Generator's block** is `generatorCatalogueBlock(registries?)`: `renderLayoutModeCatalogue()`
  (layout modes and their version only: no devices, topic classes or worlds), every primitive
  as above, every pattern with `params.at` reduced to a pointer at its `anchors`
  (`withAnchorPointer`; the word-anchor shape is stated once, `GENERATOR_ANCHOR_NOTE`), then
  ASSET FAMILIES (`GENERATOR_ASSETS_NOTE`: how to read the per-beat ASSETS list, then the closed
  `ASSET_FAMILIES`; P1C.12: no asset ids, so the block never changes with the library). About
  30k tokens at 3.5 characters each; `catalog/__snapshots__/generator-catalogue-size.json` records
  its size per section (review the diff), and a test keeps it under 35k.

## Database

- SQLite via Drizzle + better-sqlite3. Schema: `apps/studio/src/core/db/schema.ts`; DB file:
  `<DATA_DIR>/studio.db`. Enum columns take their values from the Zod enums in `packages/shared`.
- **Transactions begin `IMMEDIATE`** (`openDatabase` makes it `db.transaction`'s default). Server
  and worker write one WAL file: a deferred transaction that reads, then writes after the other
  process committed fails at once with `SQLITE_BUSY_SNAPSHOT` (no `busy_timeout` wait); a gate
  edit failed that way on a worker heartbeat. Only a read-only transaction passes
  `{ behavior: 'deferred' }` (`getRunDetail`). `core/db/client.test.ts` pins both.
- After changing the schema, run `pnpm --filter @explainer-studio/studio db:generate`.
- Migrations are applied only by `db:migrate`, which `dev` and `start` run before the server and
  worker start. Neither process migrates itself, so they never race on the shared file.
  `migrateDatabase` turns foreign keys off while they run (a table rebuild drops a table that
  `restrict` references point at; the generated `PRAGMA foreign_keys=OFF` does nothing inside
  the migrator's transaction) and runs `foreign_key_check` after.
- **Until the first real video exists**, migrations may be regenerated from scratch (delete
  `apps/studio/drizzle/` and regenerate) instead of stacking new ones; wipe local `data/` when you
  do. P1C.9 step 1 was the last such regeneration: **after the first real run, migrations are
  append-only:** never edit or delete an applied migration.
- **`runs`** hold the run's own overrides (`settings`, `RunSettingsSchema`) and its **settings
  snapshot** (`resolved_settings`, below), and, for a part of a multi-part video, `parent_run_id`,
  `part_index` and `part_count` (all three or none; a CHECK holds it). `gates` carry what they
  review: `spec_version_id` (scenes, draft) or `subject_step_id` (research, beat sheet).
  `run_steps.created_by` is `agent`, `user` (an edit saved at a gate) or `external` (P1C.14),
  with `source_label` set iff external (migration 0013, a CHECK as on `spec_versions`). `runs.step_requests`
  (`StepRequestsSchema`) holds extra payload a gate decision left for the run's next job at a
  step, used once; `gates.carried_from` marks an approval kept for a new subject because a later
  gate's decision reran this gate's steps.
- Large JSON and text live in files under the data dir (`runs/<run_id>/`,
  `topics/<topic_id>/sources/<source_id>/<content_hash>.txt`). The DB stores paths relative to the
  data dir; use the helpers in `#core/data-files.ts`.

## Server and worker hand-off

Server and worker are separate processes that share only the SQLite file. **They talk through
tables, not IPC**: no channel exists between them under `concurrently`, and either can restart
without the other noticing.

- **`jobs`** (server → worker). The server inserts a job in the same transaction as the rows it
  acts on (e.g. `startRun` writes the run, its first job and a `run_status` event atomically).
  `run_id` is null for jobs outside a run (asset seeding, reference analysis, drafting).
- **`events`** (worker → server). Append-only progress log; each event has a run, a job or both.
  Types and payloads are a discriminated union (`EventBodySchema`), validated on write.
  `GET /api/events` tails it by `id` and relays it over SSE (event id = SSE id), filtered by
  `runId` or `jobId` (not both). Start cursor, first match wins: `Last-Event-ID` (reconnect),
  `?after=` (pass `lastEventId` from `GET /api/runs/:id`, so page loads never replay history), a
  full replay for one run or job (fallback), else live only.

Worker (`src/worker`): a poll loop claims one job at a time (atomic `UPDATE … RETURNING`,
honouring `run_after`) and runs its handler from `src/worker/jobs/registry.ts`. Every transition
writes a `job_status` event in the same transaction (`#core/services/jobs.ts`).

- **Handlers** declare `type`, a Zod `payloadSchema` and optional `failsRun` (default true: a failed
  job fails its run). Unknown types and invalid payloads fail the job with a clear error.
- **Delivery is at-least-once**, so handlers must be idempotent.
- **Progress** goes through a per-job throttle: at most 1 event per second, leading + trailing (the
  latest dropped value is written when the window ends). `pct: 100`, status and log events always
  pass through.
- **Shutdown** (SIGTERM/SIGINT, including `tsx watch` restarts) aborts the handler's `signal`; a job
  that throws after the abort is requeued and its attempt refunded.
- **Cancel** (P1C.9): each job gets its own signal (`watchCancel` in `runner.ts`), also aborted
  when its run is cancelled (checked every `CANCEL_POLL_MS`, 1 s); a job that throws after that is
  `cancelled` (`cancelRunningJob`), never requeued.
- **Cost cap** (P1C.9): a handler that throws `RunBudgetReachedError` (`#core/errors.ts`, from the
  LLM client) is requeued with its attempt refunded and its run set `paused` with a `run_status`
  and a `warn` log event (`pauseForBudget`). The claim skips a paused run's jobs. A run that
  already ended (cancelled while the job ran, before its cancel poll) is not paused: its job is
  cancelled, since requeued it would be claimed and hit the cap again for ever.
- **Worker lock** (P1C.9b; `worker_lock`, one row, `#core/services/worker-lock.ts`): only its
  holder claims jobs. The worker loop is `startWorker` (`src/worker/runtime.ts`), shared by the
  worker process and the CLI. A worker takes the lock when it is free, its holder's heartbeat is
  older than `LOCK_STALE_MS` (30 s), or its holder's process is gone on this host; it renews it
  every `LOCK_HEARTBEAT_MS` (5 s) and stops claiming once a renewal finds it taken. Otherwise it
  waits on standby and tries again on the same beat (the dev worker while a CLI runs; a CLI
  while `pnpm dev` runs: it attaches). The row records `kind` (`worker` | `cli`) and `llm_mode`
  (`live` | `dry_run`). Stopping releases it.
- **Crash recovery** runs when a worker takes the lock (so with one worker at a time): every
  `running` job is stale. It is requeued, or failed once it has used `MAX_JOB_ATTEMPTS` (3) hard
  crashes; then `sweepRuns`.
- **Handlers get dependencies** through `createJobHandlers({ db, dataDir, tools })`
  (`jobs/registry.ts`); `JobContext` carries only the job, payload, progress, log and signal.
- **Settings snapshot** (`ResolvedRunSettingsSchema`, shared `domain/resolved-settings.ts`):
  `startRun` resolves the run's overrides over the app settings over the defaults once
  (`resolveRunSettings`, pure; a conflict is `RunSettingsConflictError`, a 400) into
  `runs.resolved_settings`: video (the prompt variables), timing, tts voice and speed, research
  budget and disagreement rule, the model per role and the price table, render presets and the cost cap
  (`budget.maxRunUsd`, default $0.75), and asset drafting (`assets.autoDraft`, default on; a
  snapshot from before it reads the default). **Every job reads `run.resolvedSettings`; handler deps
  carry no settings.** The LLM client takes a run's model and prices from it; render jobs its
  presets. The server reads `settings.json` on each run start (`appSettings` in `AppDeps`), so
  an edit applies to the next run and never to a running one. Machine settings stay with the
  process: API key and base URL, timeouts, `maxConcurrent`, render concurrency, the Python path.
  Scripts start their runs from their config (`seedFixtureRun(..., config)`).
  `settings-snapshot.test.ts` is the acceptance test. A run may override the model per role
  (`settings.llm.models`, partial). Between jobs, `PUT /api/runs/:id/settings` merges a
  `RunSettingsPatchSchema` onto the run's overrides and its snapshot (`patchRunSettings`, pure):
  only the named fields change, and settings.json is read only for the price of a model the
  snapshot has none for (none there: a 400).

### Orchestrator (`#core/orchestrator`, P1C.9)

- **Order** (`pipeline.ts`, `PIPELINE`: a table keyed by `PIPELINE_STEP_IDS`, shared
  `domain/pipeline.ts`): ingest → research → gate_research → direct → gate_beat_sheet → split →
  script → spec → tts → generate → board_backlog → retime (tts again: landing holds) → curate
  (repairs on) → stills → gate_scenes → draft → gate_draft → final → done. Each step is a job (its
  type, stage and which spec version its payload pins: none, latest, the curated one, the one a
  gate approved), a gate, a transition, `children` or the end. `children` (a parent waiting for
  its parts), `repair` (a gate's "regenerate beat", step 5) and `edit_retime` → `edit_curate`
  (a gate edit: TTS again, then the Curator with repairs on, scoped to the beats the edit
  changed, then stills) are entered only explicitly; a job step may name its `next`. `repair` is the `repair` job (`jobs/repair.ts`:
  `repairBeats` on a gate's one-beat requests; an agent that cannot answer leaves the beat as it
  was, logged), then `curate`.
- **`decide(snapshot) → action`** (`decide.ts`, pure, table-driven): enqueue, advance, effect,
  open / approve / carry a gate, await review, finish, or idle. A gate auto-approves only when
  its `autoApprove` flag is on (by default gates 1-3) and nothing blocks; a rejected gate cancels
  the run; a paused, cancelled or finished run is idle. `regenerateRoute(gate, target)` is the regenerate routing
  (which step reruns, which gates reopen: the deciding one and every later one; an earlier gate
  the rerun passes keeps its approval with the new subject, `carry_gate`).
- **`advanceRun(tx, dataDir, runId)`** (`advance.ts`): snapshot (`snapshot.ts`: the run's
  `pipeline_step` and `step_job_id`, its jobs, the gate row and what it reviews and what blocks
  it), decide, apply, repeat until idle (at most 50 actions). It runs **in the transaction that
  ends a job** (`completeJob` / `failJob` take an `advance` hook; the runner's `RunnerDeps.advance`,
  set by the worker) and in the one that records a gate decision (the gate services). A state it cannot
  work from (`OrchestratorStateError`: no spec version, no curation) fails the run with the
  reason logged. It then moves on the runs this one unblocks (its parent, its next part).
  `sweepRuns` at worker startup advances every queued or running run with no active job.
- **Events:** every step entered is a `run_status` event with `step`; a gate opened or decided is
  a `gate` event (`status`, `decidedBy`, `blocking`). Claiming a queued run's first job sets it
  `running`.
- **Gates:** each row stores what it reviews (`gateSubject`): research and beat sheet the
  newest finished step (`subject_step_id`), scenes the curated version (`report.final`), draft the
  version the scenes gate approved (`spec_version_id`). Blocking (`gateBlocking`, step 9; gates 1
  and 2 through `#core/services/gate-checks.ts`, which the gate view shares): research the notes'
  check findings plus thin research and sources that disagree (`researchGateFindings`, shared
  `research/gate.ts`: fewer than `THIN_RESEARCH.minFacts` (6) facts, no numbers, under
  `minSourceChars` (3,000) characters across the sources read, one `sources_disagree` per
  `disagreement` open question that blocks under the run's `research.disagreementBlocks`
  (`numbers`, the default: its `numberIds` (researcher@v4) name a research number; notes from
  before v4, without the field, fall back to the chunk rule: its question states a quantity, or
  it cites a chunk a research number comes from, `disputedNumbers`; `all`; `none`; run override
  over app setting), the others advisory `warnings` printed at the top of G1, first among them
  `angle_not_covered` (a `not_covered` open question the Researcher marked `serves`: the sources
  do not cover what the angle needs; never blocking), then `number_dropped` (the step's
  fallbacks, see "Researcher"); more than `MANY_SOURCES` (5) sources read only
  warns; a thin fetched page (not pasted text or an upload) warns `source_thin`, one per source: `sourceQuality`, shared
  `research/source-quality.ts`, on its pinned text drops link-only lines, link labels and site
  boilerplate (subscribe, upgrade, share, "you might like"), and under `THIN_SOURCE_CHARS`
  (1,500) of what is left, or under `MIN_SUBSTANTIVE_SHARE` (half) of its text, it is thin:
  `points_at_image` (its text points at a diagram it does not contain), `mostly_boilerplate`,
  `short`; the warning says what to do and lists the facts and numbers whose chunks all come
  from thin sources; `ResearchSourceStat.read` carries `substantiveChars`, `thin` and
  `pointsAtImage`, and the CLI's source table marks it `THIN`), beat sheet
  `planIssues` (an agent's plan passes them to finish its step, so they block a user's edit),
  scenes the Curator's blocking badges, draft the final's blockers (`render_draft` writes them to `runs/<id>/final-check.json`,
  `#core/services/final-check.ts`, since only the worker can compute `finalRenderBlockers`).
- **Transitions** (`effects.ts`): `split` records the plan's missing-primitive requests in the
  backlog (`recordMissingPrimitives`, once per run and name) and, for a plan with parts, creates a
  child run per part (`parent_run_id`, `part_index`, `part_count`; the parent's settings and
  snapshot; a finished `direct` step whose plan is `partPlan(plan, n)` and whose input is the
  parent's, so it reads the same research) starting at `script`; the parent waits at `children`
  and finishes when every part has (`done` only if all are). Part n+1's script waits until part
  n is done or its scenes gate is approved (step 9), so a recap reads approved narration. `spec` assembles plan + script (`assembleScriptedSpec`, the run's format
  override, series number = the Director's `nextNumber` + part offset, a part's `meta.part`,
  `partRefOf`) as the next version (`saveSpecVersionIn`; `created_by = external` with the
  script step's `source_label` when an external chat wrote the script, P1C.14 E6, else
  `agent`). `board_backlog` records the
  Generator's missing-primitive requests in the backlog and its asset requests in
  `asset_requests` (P1C.12: `specAssetRequests`, `#core/assets/run-asset-requests.ts`: one per
  id the latest spec's boards still use and the library lacks, with the beats using it;
  `recordAssetRequests` keeps one row per id and run, refreshed), and with the run's
  `assets.autoDraft` on, each requested id the library has no row for becomes a draft with a
  `draft_asset` job (`queueRequestedDrafts`, at most `MAX_AUTO_DRAFTS_PER_VIDEO` (3) per video,
  parts counted together; a `log` event per draft). Nothing is ever approved by a gate. `partPlan` keeps each part's own devices (only those on its beats), its
  chapters and length; earlier parts end on `cliffhanger_ending` (no spec card or CTA, so no
  ending card), only the last part gets the plan's ending.
- **Parts end to end** (step 8): each part runs from `script` to its own export. `runPart`
  (`#core/services/parts.ts`) gives a part's agents its place: part n of N, its title and main
  idea from the parent's parts plan, the part before (the narration of `recapSourceVersion`: the
  version its scenes gate approved, carried approvals included, else its latest; per beat: the
  recap's material) and the part after (title and idea: the cliffhanger's question). The
  Scriptwriter's user message carries it as `part` (`previousPart`, `nextPart`; the step input
  records `part.previousSpecVersionId`), and so do the Curator's Scriptwriter repairs (each
  `script` sub-step's input records the `previousSpecVersionId` it read).
  **Stale recap** (step 9, `staleRecapBadge`): when part n's approved narration later differs
  from the version part n+1's recap beat (`recap_opening`, else the first) was last written from
  (the newest of the script step's and a recap revision's `previousSpecVersionId`), part n+1's
  scenes and draft gates show an advisory `recap_stale` badge on that beat naming the changed
  beats; the fix is a beat regenerate of its narration, which reads part n as it is now.
- **Gate API** (step 4; `#core/services/gates.ts`, `gate-decisions.ts`, `gate-edits.ts`,
  `run-settings.ts`; routes `server/routes/gates.ts`; shapes `shared/api/gates.ts`):
  - `GET /api/runs/:id/gates/:gate` (`readGate`): the row, `waiting` (the run is
    `awaiting_review` at that gate step), the subject (`{ kind: step | spec_version, id,
version }`: a step's `version` is its place among the run's finished attempts at that
    stage, `stepVersion`, `stepSubjectDto`; an edit's `saved` is the same shape) and
    its content (research: the notes and `sources`, one `ResearchSourceStat` per source read,
    its characters, chunks and chunks sent, fetch date (`extractedAt`), the chunks the token
    budget left out (`read.omittedChunks`) and its text's data-dir path (`read.textPath`), then
    each failed source with its error; and `citedChunks`, every chunk the notes cite with its
    source and text, `citedChunks` in shared `research/cited.ts`), `checks`
    (research: `researchNotesProblems`; beat sheet: `planIssues`, `#core/checks/plan.ts`, the
    Director's own check list less its advisory codes; scenes and draft: the Curator's code
    issues, when its report's `final` is that version), `badges` (part runs add `recap_stale`),
    `blocking` (lines `<code> at <path>: <message>` for gates 1 and 2) and the same as
    `{ path, code, message }` in `blockingIssues` (gates 1 and 2; empty at 3 and 4), `warnings` (research:
    `sources_many`; beat sheet: `hook_repeated` and `topic_similar`, see "Memory"),
    `regenerated` (below), `fix` (what "Fix automatically" would do, below), the stills and draft of that version (data-dir paths, from their manifests, `#core/render-manifests.ts`;
    each still with a `version`, its `stillKey` shortened, null while it is drawn again: a
    still drawn again on the same subject, an asset approved, gets a new URL and no other does),
    and the run's cost in total and per role (`runCostByRole`).
  - `POST` (`decideAtGate`, one transaction with `advanceRun`): only on a gate the run waits at
    (else 409, `ConflictError`). `approve` and `edit` name the `subjectId` they were made on: not
    the gate's current subject (and, for scenes and draft, the run's latest version) is a 409.
    `reject` cancels the run. Each user decision (approve, reject, edit, regenerate, fix) writes
    one `gate` event with `decidedBy: user` and `decision` (`GateDecisionRecord`: action, `note`
    (notes or a regenerate's feedback), `subjectId`, an edit's `savedId`, a regenerate's
    target, beat, fields; an edit's is written before the run moves on, `editAtGate`'s
    `onSaved`); an edit, regenerate or fix leaves it `pending`. `edit` takes `notes`; any
    decision takes `proposeRule` (see "Memory"). The response carries `eventId` (null when a fix
    changed nothing), `proposalJobId` and `fix`.
  - **External from a gate** (P1C.14 E9): `approve` takes `externalNext` (the next external
    stage, shared `NEXT_EXTERNAL_STAGE`: the Director after G1, the Scriptwriter after G2, waits
    for an external answer once: `withExternalStep` sets `step_requests[<step>].external`; on a
    plan with parts `split` moves the parent's `script` request to every part) and `regenerate`
    takes `external` (the rerun's stage, `EXTERNAL_REGENERATE_STAGES`: researcher, source,
    director). Elsewhere either is `ExternalNotAllowedError` (400, nothing changes). The
    decision record carries `external: true`. Acceptance: `acceptance/external-decisions.test.ts`.
  - **Regenerate** (`regenerateAtGate`, `gate-regenerate.ts`; step 5): the run goes back to
    `regenerateRoute(...).from`, reopening the deciding gate and every later one (`reopenGate`);
    an earlier approved gate the rerun passes is marked `carried_from` the deciding gate
    (`markCarried`; kept through `carry_gate`, shown as `carriedFrom` in the gate payload). What
    the rerun needs goes to `runs.step_requests` and into that step's job payload when the
    orchestrator queues it (then cleared). Paths: research gate `researcher` (`research`
    `{ feedback }`) or `source` + `sourceId` (`ingest` `{ refetchSourceIds }`, then research,
    with the feedback when given); beat sheet `director` (`direct` `{ feedback }`); scenes and
    draft `scriptwriter` (`script` `{ feedback }` → spec → tts → generate → retime → curate),
    `generator` (`generate` `{ redraw: true, feedback }` → retime → curate) or `beat` +
    `beatId`, `fields` and `feedback` (required): `repair` `{ requests }`
    (`repairRequestsFor`: one request per agent owning a named field, the feedback as issue
    `reviewer_feedback`; `plan` is a 400) → `curate` `{ scope: { sinceSpecVersionId } }` →
    stills → the scenes gate (carried at the draft gate) → the draft, whose cache re-renders only
    the clips whose inputs changed. A field that belongs to another target is a 400. Only the
    agents owning the named fields run (`regenerateAgents`, shared
    `curator/regenerate-agents.ts` with `regenerateRunsLine`, the line the CLI and G3 print): a
    `board`-only fix never calls the Scriptwriter.
  - **Regenerate outcome** (`#core/services/regenerate-outcome.ts`, shared
    `curator/repair-outcome.ts`): a beat regenerate's `repair` payload carries its decision's
    `gate` event id (`decisionEventId`), recorded in the repair step's input, so the step that
    carried it out is found by that id, never by time. Each request is `changed` or `unchanged`
    with a reason (`requestOutcomes`, in `RepairOutput.requests`; a failed repair, an agent's
    answer still invalid and nothing saved: every request `unchanged`, the first hard issue as
    the reason, `failedRequestOutcomes`). The `gate` event that follows the decision carries it
    as `regenerated` (`RegenerateOutcomeSchema`): the gate reopening on a new version, waiting
    again on the same one (nothing saved), or approving itself. `readGate` returns it as
    `regenerated` while the regenerate is the gate's latest decision; the CLI prints one line per
    request at the top of the gate (`↻ b2 board: changed`, `✗ b2 board: unchanged: <reason>`).
  - **Fix automatically** (the simple-review plan, step 2; `#core/services/gate-fix.ts`): a fifth
    decision, `fix`, sends the gate's own blocking findings back to the agents that own them as
    one scoped repair round, on the beats carrying them and no others. `planGateFix(tx, dataDir,
run, gate, blocking)` is read-only and asked before acting: null when nothing blocks, else
    `{ beatIds, requests, specVersionId, reason }`, where a `reason` is the one sentence to show
    instead of starting a job (`whatBlocks`: the video is at its cap, the review's findings were
    made on another version, or no finding is the Scriptwriter's or the Generator's — the
    Director's and the Researcher's need a plan change, so the sentence names them and where to
    go instead). `startGateFix` takes `regenerateRoute(gate, 'beat')`: this gate and every later
    one reopen, an earlier gate the rerun passes keeps its approval, `step_requests.repair =
{ requests, decisionEventId }` and `curate = { scope: { sinceSpecVersionId } }` (no
    `badgeOnlyBeatIds`: these beats are exactly the ones being fixed), a `log` event naming the
    beats and their codes, then `moveTo('repair')`. The outcome comes back as the decision's
    `regenerated` lines, like a beat regenerate's. A refused fix writes no gate event, starts no
    job and answers `{ fix: { beatIds: [], reason }, eventId: null }`; `readGate` carries the
    same `fix`, so the UI and the CLI show the sentence without spending a round.
    **Auto mode tries it once** (`decide`'s `auto_fix` action, applied by `advanceRun`'s
    `autoFix`): at a gate whose `autoApprove` is on, nothing held, with `autoFixable` (a plan
    with no reason) and not `autoFixTried`, the run fixes itself with a `gate` event
    `decidedBy: auto` before asking anyone; then it stops for the person. Neither flag is
    stored: `autoFixTried` (`snapshot.ts`) is an auto `fix` decision event newer than this
    gate's newest _user_ decision — deliberately not "since the gate last opened", since a fix
    reopens the gate itself and that window would loop for ever.
  - **Accept anyway** (the simple-review plan, step 4; `#core/services/gate-override.ts`):
    `approve` takes `override: { reason }` (one line, at most 400 characters), recorded on the
    decision (`GateDecisionRecord.override`). It is allowed only while every finding that blocks
    the gate is the review's judgement: `gateOverrideRefusal` reads what `gateBlocking` counts
    and says where each came from (scenes: the report's blocking badges with their `source`; G1
    and G2: their agent's check findings; G4: the final render's blockers, every one a check),
    and the pure `overrideRefusal` (shared `curator/verdict.ts`) gives the one sentence naming
    the checks that cannot be waived, else null. `readGate` carries that sentence as
    `overrideRefusal`, so the page offers the button exactly where the server would take it; a
    decision against it is `OverrideNotAllowedError` (400, nothing approved). The CLI is
    `gate <run> approve --reason "<why>"`. Acceptance: `acceptance/gate-auto-fix.test.ts`.
  - **Edits** (`editAtGate`): the whole subject, parsed with its schema (`InvalidEditError`, 400
    with issues; nothing saved). Notes and plans become the user's finished step
    (`run_steps.created_by = user`, reading the replaced step's input file; a plan's step also
    gets its own saved check context, `direct/context-<step>.json`, the replaced step's, which
    its checks read); the gate reopens on it and the response carries the checks' findings. A spec (`prepareSpecEdit`, pure) moves a
    narration-edited beat's untouched board onto the new words (`remapAnchors`; anchors that
    cannot move are reported, `anchor_word_removed`), drops the timing when narration changed
    (else only its event cache), must validate with the registry checks (warnings returned), and
    is saved as the user's version; the run goes to `edit_retime` (narration changed, or a board
    while `landingSec` > 0) or `edit_curate`, then stills and the scenes gate (at the draft gate,
    scenes keeps its approval, `carry_gate`, and the draft renders again). An edit identical to
    the subject saves nothing. **The curate that follows repairs** (the simple-review plan, step
    1): `editSpec` writes `step_requests.edit_curate = { scope: { sinceSpecVersionId } }` (the
    version the edit was made on, keyed by step, so it survives `edit_retime` on the way
    through), so the review re-reads only the beats the edit changed and repairs them, while
    every other beat's findings carry over (`mergeRoundReview`) instead of being asked about
    again. No `badgeOnlyBeatIds`: the person edited these beats deliberately, so their findings
    are repairable, and a repair that changes one of them is named on the run page
    (`editRepairLines`, `#core/services/regenerate-outcome.ts`; `RunDetailDto.editRepair`,
    `editRepairNotice`).
  - `PUT /api/runs/:id/settings` (`updateRunSettings`): only for a run waiting at a gate or for
    an external answer, or paused, with no job queued or running (409). Merges the named fields (`patchRunSettings`, see
    "Settings snapshot"), so the next job uses them and finished steps keep theirs, logs every
    changed leaf (`settingsChanges`), then advances the run (an auto-approve switched on).
- **Cancel and resume** (`#core/services/run-control.ts`; step 6): `POST /api/runs/:id/cancel`
  (`cancelRun`, one transaction): the run and its active parts `cancelled`, their queued jobs
  `cancelled` (with `job_status` events); the running job is stopped by the worker within about
  a second. A terminal run is a 409. `POST /api/runs/:id/resume` (`resumeRun`): a failed run is
  `running` again at the step it failed at with no step job, so the orchestrator queues that
  step's job again (resumable jobs reuse what they finished: the Generator's beat steps, a
  repair's steps); a resumed part reopens its failed parent at `children`; a parent itself, or a
  run that is not failed, is a 409.
- **Cost cap** (steps 7-8): the cap is per video (`videoBudget`, `#core/services/budget.ts`): a
  single run's `budget.maxRunUsd`, or a multi-part video's parent's, over the parent's and every
  part's spend (`videoCostUsd`). The LLM client stops whichever run is about to call at the cap
  (see "LLM client") and the worker pauses that run. Raising the cap with `PUT
/api/runs/:id/settings` (allowed while paused, its requeued job in the queue, and on a parent
  waiting at `children` for a `budget`-only patch) resumes every paused run of the video when the
  new cap is above what the video has spent (`resumeUnderCap`: a `run_status` event and a log
  line on each, either way). A part's own `budget` patch is a 400 (set it on the parent). Gate
  payloads show the cost per role.
- **External stages** (P1C.14): a step that waits for an answer from an external chat model
  (`await_input`, run `awaiting_input`); see "External stages" below.
- **Dry run:** `LLM_DRY_RUN_DIR` (env, or the CLI's `--dry-run`) makes the worker replay
  `<role>.json` recordings from that directory (`workerTransport`) instead of calling the API.
  `dry-run:dir [--topic]` writes a fixture topic's recordings, Curator round included
  (`topicDryRunFixtures`), into `<DATA_DIR>/dry-run/<topic>/` and prints the CLI command.
- **Rerun** (`rerunRun`, `#core/services/run-control.ts`; the CLI's `resume --from|--only`): a run
  that is not busy (waiting, failed or done; never cancelled, paused or with a job active) goes
  back to one of `RERUN_STEPS` (`stills` included: a missing asset approved at gate 3, P1C.12
  A5; `rerunRunIn` takes the caller's transaction); every gate after it is reopened, earlier ones keep their
  approvals; a Generator rerun redraws every board (`generate: { redraw: true }`). `--only` holds
  the next gate for a review once (`runs.hold_gate`: `decide` does not auto-approve it; an
  approve or reject at it clears it) and turns a curate on the way to it to `repair: false`, so
  no other agent is called. A parent reruns up to its beat sheet, a part from its script.
- **Tests:** `decide.test.ts` (every transition, regenerate routes, parts, paused and cancelled);
  `worker/orchestrator.test.ts`: the tokenizer from topic to export with every gate on auto (the
  stage sequence and events pinned; both recorded topics' disagreements are about a choice, not a
  quantity (`numberIds` empty, hand-tagged on the recorded notes with their `angle` tags), so
  gate 1 approves itself; a run that does wait on a disagreement is approved as the user by
  `approveDisputedResearch` in `#core/orchestrator/testing.ts`, as `Harness.drain` does unless
  `approveDisputed` is off), a gate that waits and resumes on approval, the parts split,
  the startup sweep, a state problem, the pipeline's job types against the registry, the dry-run
  switch. The all-auto run replays the topic's recorded Curator round (`curateRound`,
  `agents/curator/fixtures/<topic>/round/`: the review, its repairs' Scriptwriter and Generator
  answers, the second review), so gate 3 passes with the real Curator; the other tests answer
  with `reviewOf` (`agents/curator/testing.ts`: a claims audit and story pass that flag nothing).
  Record a round with `curate-round:fixture [--topic] [--record] [--timeout]`: the same run with
  the Curator live (and the Scriptwriter and Generator once their recordings run out), recorded
  only when it passed gate 3 with nothing blocking.
  `src/acceptance/` (it may import server and worker; `Harness`: the API over a dry-run worker
  whose replay queues persist across drains, each drain appending the answers a test gives it):
  `gates.test.ts`: a run paused at the beat sheet resumes on approve, reject, a plan edit (one
  with a check finding stays blocked with auto-approve on, a clean one approves itself), a
  regenerate, a scenes edit re-timed and curated again, stale approves (409), and a settings
  update at a gate that changes only the named model; `regenerate.test.ts`: every regenerate
  path (feedback in the rerun's prompts; one beat at the scenes and draft gates with every other
  beat byte-identical, the draft re-rendering only that clip, the scenes gate carried from the
  draft gate); `run-control.test.ts`: a worker killed mid-generate finishes after a restart
  (`Harness.restart`: stale jobs requeued, runs swept) paying each beat once, a cancel during
  generate ends the run on the worker's next cancel poll with nothing queued after (a wall-clock
  bound of the poll interval plus 9 s; the exact poll is `runner.test.ts`'s, with fake timers), a failed run resumes, and a cost
  cap below the Director's cost pauses at `direct` until raised. `Harness.hangAfter` holds a
  role's calls in the next worker (abortable, or for good: a killed process). `parts.test.ts`
  (step 8): a hand-written two-part tokenizer plan (part 1: b1-b4 ending on a cliffhanger; part
  2: a recap beat with a hand-written board, then b5-b7), saved as a gate-2 edit, gives two part
  runs that reach their drafts (each spec's `meta.part`, the cliffhanger and the ending card's
  spec card only on part 2, no part-edge findings, HUD text checks clean, part 2's Scriptwriter
  prompt holding part 1's narration and its recap quoting it); a cap set between part 1's spend
  and the parts' combined spend, on the parent while it waits for its parts, pauses part 2 at
  `curate` (part 1 at its draft), and raising it resumes part 2; with the scenes gate off, part 2
  writes no script until part 1's scenes are approved, a G4 narration edit of part 1 gives part
  2's gates a `recap_stale` badge, and regenerating the recap beat (its prompt holding the edited
  narration) clears it. Jobs run one at a time there so each `curate` gets a quiet review of the
  spec it pins (`runParts`). `sources.test.ts` (step 9): pasted text and a CSV added through
  the API, other files and non-http URLs refused; the Researcher reads the pasted text under its
  title and the CSV as labelled rows, its notes cite the pasted chunk and a CSV row's value as a
  research number, and the thin research waits at gate 1 with the reasons and each source's
  length and chunks; a disagreement naming numbers (`numberIds`, a hand-made one on the store
  timeout) keeps gate 1 from approving itself, unless the run sets `disagreementBlocks: none`,
  also when switched with a settings update while the run waits there; the recorded choice
  disagreement only warns, beside the recorded notes' `angle_not_covered` questions.

### Source ingestion (`src/worker/ingest`, job in `jobs/ingest.ts`)

- **`ingest` job** (the run's first job, payload `{ refetchSourceIds? }`: sources a gate's
  re-fetch names are fetched again even though extracted, and only those repin their new text to
  the run (`recordRunSources(..., repin)`); a failed re-fetch keeps the earlier text): extracts
  every source of the run's topic (a URL, an upload, or pasted text: `SOURCE_KINDS`)
  that is `pending` or `failed`, one at a time; `extracted` ones are reused, never re-fetched
  (re-fetching is the explicit retry, P1D.2). A source that fails gets `status: failed`, `error`
  (what happened and what to do, e.g. "HTTP 403: the site blocks automated access, so paste its
  text as a source instead, or upload the page as a file …") and `error_code`
  (`SOURCE_FAILURE_CODES`), plus a `warn` log event; the job carries on. Then `recordRunSources`
  pins the extracted versions to the run (`run_sources`): the set the Researcher reads, with a
  `warn` above `MANY_SOURCES` (5). The job fails (and the run) only when no source is usable, or
  the topic has none.
- **Adding sources** (`#core/services/sources.ts`; `GET|POST /api/topics/:id/sources`): JSON
  `AddSourceRequestSchema` (`url`, http(s) only; or `text` with a `title`, at most
  `PASTED_TEXT_MAX_CHARS`), or multipart form data (field `file`, an `UPLOAD_EXTENSIONS` name,
  at most `MAX_SOURCE_BYTES`; anything else is `InvalidSourceError`, a 400). Pasted text and
  uploads are written content-addressed under the topic (`writeDataFileOnce`) before the row;
  pasted text is a `kind: 'text'` row whose `file_path` is `PASTED_TEXT_FILE_NAME` and whose
  `title` is the one given, kept by ingestion. Its origin (`sourceOrigin`) is that title. The
  run's angle / notes steer the story but are never a citable source. The CLI adds sources the
  same way (`pnpm studio run … --source <url|file> --text "<title>=<file|->"`).
- **Outputs** (content-addressed by the normalized text's sha256, written atomically, skipped when
  present): `topics/<t>/sources/<s>/<hash>.txt` and `<hash>.chunks.json`
  (`SourceChunksFileSchema`). The row gets `text_path`, `content_hash`, `title` and `extracted_at`
  (the fetch date). Uploads live at `sourceUploadPath(topic, fileHash, name)`, written before the
  row is inserted; only `UPLOAD_EXTENSIONS` are read (.md, .markdown, .txt, .pdf, .docx, .csv,
  .json).
- **Fetching** (`fetch.ts`): http(s) only, the given URL only (redirects followed, nothing
  crawled), an honest `USER_AGENT` (`Mozilla/5.0 (compatible; TechExplainerStudio/1.0)`: an automated client,
  never a browser string; a site that refuses it is a 403, "paste or upload instead"), `FETCH_TIMEOUT_MS` (20 s) per attempt including the body, `MAX_SOURCE_BYTES` (15 MB)
  checked on Content-Length and while streaming. Timeouts, 429 and 5xx are retried up to 2 times
  with the shared rules in `src/worker/http/retry.ts` (backoff 1 s, 2 s; Retry-After honoured up
  to 60 s), the same ones the LLM transport uses. GitHub repo, `tree`, `blob` and `raw` URLs are
  read as raw markdown (`github.ts`: README through the API, files from
  raw.githubusercontent.com); other GitHub pages are HTML.
- **Extraction** (`extract.ts`): format from PDF magic bytes, then content type, then file name,
  then an HTML sniff. HTML: jsdom (no scripts, no subresources), then **`refusePaywalled`**
  (`paywall.ts`, before anything is removed): JSON-LD `isAccessibleForFree: false` (item or
  `@graph`), a Substack post whose `preloads-json` audience is `only_paid` or `founding`, or a
  paywall element (`.paywall`, `[data-testid="paywall"]`) fails the source as `paywalled` with
  the paste or upload hint (the bare word is not enough: a free post's config names
  `paywall_free_trial_enabled`; `fixtures/diagram-post.html` and `paywalled-post.html`: a real
  newsletter page's markup with invented words), then **`removeHiddenContent`**
  (`hidden.ts`) drops what a browser would not show (`template`, `noscript`, `script`, `style`,
  embeds, `[hidden]`, `aria-hidden="true"`, and `display: none` / `visibility: hidden|collapse` /
  `content-visibility: hidden` from inline styles and the page's own `<style>` rules), so hidden
  text never reaches the Researcher; then Readability and `domToText` (`#` headings, `- ` items,
  `a | b` rows, fenced `pre`). Markdown is kept minus HTML comments (`markdown.ts`). Tables in
  `.docx`, `.csv` and `.json` become **labelled rows** (`tables.ts`, `labelledRows`): `Columns:
a; b`, then one paragraph per row, `- a: 1; b: 2`, so a row is citable alone and a chunk never
  splits one. Word (`docx.ts`): mammoth's HTML (images dropped) through `domToText` with
  `tables: 'labelled'`; title the first `h1`. CSV (`csv.ts`): RFC 4180 quoting, the delimiter
  the header uses most of `,` `;` tab; the first non-empty row is the header. JSON (`json.ts`):
  a list of records becomes labelled rows under `# <path>` (nested fields `a.b`, value lists
  joined), an object's plain values `key: value` lines; a file that does not parse is
  `unreadable`. Pasted text is plain text under its given title. PDF: the text
  layer via `unpdf` (`pdf.ts`); its title is the Info title, else the first run of the largest
  upright text on page 1 (`pdf-title.ts`, ≤ 120 chars; rotated margin stamps are skipped).
  **Derived titles** (`derived-title.ts`, pure): a fetched source whose document gives no usable
  title (none, or an address: `isUrlLikeTitle`, shared) is titled, in order, by a document id in
  a URL path segment that is only the id or opening its first `<h1>` (`RFC 5861`, `PEP 8`, BCP,
  STD), that `<h1>` (`ExtractedDocument.heading`, read before Readability), a PDF's file name, a
  GitHub repo's name (`githubRepoName`, `github.ts`: repo, `tree`, `blob` and raw URLs;
  `github.com/alex/what-happens-when` → "what-happens-when", not "Github"),
  else the site name (`siteNameFromHost`: `rfc-editor.org` → "RFC Editor"); an upload without one
  by its file name. Never a raw URL (the RFC 5861 page, no `<title>` or `<h1>`, was titled by its
  URL and its source line failed `source_label_bare`). A title the document does give but that
  says too little — one word, or nothing but the site's name, `isBareSourceLine` on the site name,
  the rule a source line is held to — gets what the page is about added (`qualified`): its first
  `<h1>`, else its last path segment as a phrase (`pathSegmentName`): "Acme Cloud" → "Acme Cloud ·
  Request matching". A heading that is itself bare is skipped for the path segment (a nav heading
  on a page with several `<h1>`s), a heading that already says the title stands alone ("Uber" →
  "Uber Marketplace Matching"), and a title that already says what was found is left as it is, so
  a name is never doubled. **A README's title is the first heading of any form**
  (`markdown.ts`, `headings`): a `#` heading, or a line ruled underneath or between rules
  (`====`, `----`, rst's `~` and `^`), which is a Setext heading in markdown and how
  reStructuredText writes one — GitHub's readme endpoint returns the repo's README whatever its
  file name, so a README.rst is read by its title instead of falling through to the repo name.
  Such a title is `titleDerived` (sources
  column, `SourceDto`, `ResearchSourceStat`): G1 marks it, and `PATCH
/api/topics/:id/sources/:sourceId` (`RenameSourceRequestSchema`, never an address;
  `renameTopicSource`) renames any source, no longer derived; a derived title never replaces
  one that is not (`markSourceExtracted`), so a re-fetch keeps a rename. Research steps are read
  with each source's current title (`withCurrentTitles`, `#core/services/research-notes.ts`), so
  a rename reaches the Director, the Scriptwriter's source lines and `bareSourceNames`. Every
  format then goes through `normalizeText` (NFC, invisible
  and control characters removed, whitespace canonical); under `MIN_TEXT_CHARS` (200, shared) is
  `empty` (a JavaScript-only page: "probably built by JavaScript … paste its text as a source
  instead"), and the run carries on with the other sources.
- **Chunks** (`chunk.ts`, pure): whole paragraphs packed to about 1,200 characters (max 2,000;
  longer paragraphs split at sentence ends), a `#` heading never ends a chunk, a short tail joins
  the chunk before. Ids are `source-<id>#chunk-<n>` from 1 (`sourceChunkId` in shared); each
  chunk is `text.slice(start, end)`.
- Tests use saved fixtures in `ingest/fixtures/` (an article with planted hidden instructions, a
  README with HTML comments, a PDF built by `fixtures/pdf-builder.ts`, a JavaScript-only page, a
  CSV and a JSON file, a page titled by nothing but its site (`site-title-post.html`), and
  `.docx` files built by `fixtures/docx-builder.ts`; all text invented, except `rfc5861.html`
  and `what-happens-when-readme.rst`: real pages, trimmed, for derived titles) and
  `ingest/testing.ts` (`fakeWeb`: a URL-routed fake `fetch` and a recording `sleep`).

### Render service (`src/worker/render`, jobs in `jobs/render.ts`)

- **Jobs:** `render_beat_draft` (`{ specVersionId, beatId }`), `render_draft`, `render_final`,
  `render_stills` (`failsRun: false`), all `{ specVersionId }`. The run is `job.run_id`; each
  renders exactly the pinned `spec_versions` row (it must belong to that run; newer versions are
  ignored). `loadRunRenderInput` resolves series and handle from the DB, assets via
  `prepareRenderAssets` and narration at `timing.audioFile` (relative to the data dir).
  Outputs: `runs/<id>/beats/<beat>.draft.mp4`, `runs/<id>/draft.mp4`,
  `runs/<id>/stills/<beat>.png`, `exports/<id>/<topic-slug>.mp4`, `.srt` and `.png`.
- **Finals export:** `render_final` writes the MP4 and, in the same browser, its poster
  (`exports/<id>/<slug>.png`, `exportThumbnailPath`: the hook's key frame, `posterBeatId` (the
  first beat that is not a recap), at the draft preset's size, like its still), then the SRT
  (`render/srt.ts`: `formatSrt` over `targetSubtitleCues`, the very cues the video burns in,
  same theme and format), then records the `exports` row (`recordExport`: duration, the run's
  LLM cost, title, `thumbnail_path`). The row is
  written last, only once both files exist, and is refreshed (not duplicated) when the job
  reruns. A run with an exports row cannot be deleted (`RunHasExportsError`, `restrict` FK).
  Then, for a pipeline video (a finished `direct` step), its metadata (see "Export metadata";
  `RenderJobDeps.llm`/`prompts`, absent in render-only tests): never a reason to fail the job.
- **Every output records its spec version** (`{ specVersionId, version }`) in a JSON sidecar
  (`render/manifests.ts`; schemas in `#core/render-manifests.ts`): a clip's `.draft.json` (with its cache key), `draft.json`,
  `stills/stills.json` and `<slug>.json`. The version is not part of the cache key: a reused
  clip keeps the version it was made from, and `draft.json` lists each clip's.
- **Remotion renders silently; ffmpeg muxes narration.** Each beat clip gets its own slice (its
  frame span's offsets), the joined draft and the final get the whole WAV from 0 s. Video is
  always stream-copied (H.264 yuv420p from Remotion); audio is AAC 48 kHz, `+faststart`.
- **ffmpeg** is Remotion's bundled binary, run only through `render/ffmpeg.ts` (internal
  `RenderInternals.callFf`; the build is trimmed, so check a filter exists before using it).
- **Bundle once per process** (`getRendererBundle`); one browser per job. Remotion sits behind
  `RenderEngine` (`engine.ts`), so handlers are tested with fakes (`render/testing.ts`). Only
  the worker may import `@remotion/renderer` / `@remotion/bundler` (ESLint).
- **A lost browser is retried once** (`withSession`, `engine.ts`): a render call that fails
  because headless Chrome went away (`isBrowserLost`: target or session closed, disconnected,
  browser closed, page crashed) closes that session, opens a fresh browser and runs the same
  call again, once per session (`BROWSER_RETRIES`); never after an abort or for any other
  error. The job logs it as a `warn` (`RenderRun.onBrowserRetry`, `browserRetryLine`); a second
  loss fails the job as before. Draft clips, stills, the final and its poster, and asset sheets
  all go through it. The fake engine drops its browser on chosen calls (`dropBrowserOn`, the
  error `TARGET_CLOSED`) for `render.test.ts` and `engine.test.ts`.
- **Draft cache:** a beat clip is re-rendered only when its key changes: `beatRenderInputs` (its
  `continuesPrevious` chain, every beat's span and chapter, global fields, the next semantic
  zoom), the chain's assets, props, preset, encoding, `rendererSourceHash()` and the hash of
  its narration slice. `render_draft` refuses to join when beat spans do not sum to the video.
- **Still cache** (Phase 1D U5): `render_stills` draws a beat's still only when its `stillKey`
  (the clip key's inputs without encoding or narration, plus the key frame) differs from the one
  `stills.json` recorded (`keys`; absent in older manifests: every still is drawn), or its file
  is gone; the others keep their file untouched, so they keep their ETag. Keys about to be
  replaced are dropped from the manifest first, so a render stopped halfway never vouches for a
  new PNG under an old key. `renderStills` returns `{ frames, rendered, reused }`.
- **Finals refuse** (`finalRenderBlockers`): no timing, registry errors, `unknown_asset`,
  missing logos or asset files that failed to load. Placeholders and markers are draft-only.
  `loadRunRenderInput` runs the registry checks against the approved library (imports, uploads,
  approved drafts; P1C.12 A5), not the seed set: `approvedRegistries(db, dataDir)`
  (`#core/assets/library.ts`), the one source for the Generator (its check requires
  `registries`), the Curator's code checks, gate 3 and 4 edits (`prepareSpecEdit`), missing-asset
  suggestions and `studio render`. The Director's and Scriptwriter's checks validate specs with
  no boards (no asset ids) and keep the default registries; so does the timing step, which
  refuses only on errors. `acceptance/approved-assets.test.ts`: an imported Lucide icon and an
  approved draft raise no `unknown_asset` in a gate 3 edit, the Curator's code checks or the
  Generator's check (the core set plus one import seeded through `seedAssets`, so the pipeline
  test stays light).
- **Outputs are atomic** (`writeAtomically`: a `.partial` file, then rename) and `ctx.signal`
  cancels Remotion and ffmpeg.
- `pnpm --filter @explainer-studio/studio bench:render [--concurrency N]` renders the
  rate-limiter fixture (cold draft, one-beat edit, unchanged draft, final, stills) with a
  synthetic narration track, prints time and peak RSS (process tree, Chrome included) per phase,
  and checks streams, frame counts, `+faststart` and that the output's silences match the source.

### TTS (`src/worker/tts`, Python in `tts-python/`)

- **`TtsProvider.synthesize(text, voice, speed, { signal })`** returns `{ wavPath, words,
durationSec, cached }`, one call per beat. `words` has one entry per `narrationWords(text)` word
  (that normalized text), in seconds from the start of `wavPath` (24 kHz mono 16-bit PCM, owned
  by the cache: copy it, never edit it). Voice and speed come from the run's snapshot
  (`resolvedSettings.tts`): speed is the run's `tts.speed`, else `settings.tts.speed` (1.0).
- **Kokoro-82M runs in Python** (`tts-python/kokoro_server.py`), started lazily by the worker and
  reused: JSON lines over stdin/stdout (`ready`/`fatal` handshake, then `synthesize`). The real
  stdout is reserved for the protocol. Env pinned by `uv.lock` (Python 3.12 in `.uv-python/`),
  model files by `models.lock.json` (revision + sha256); runtime loads only `models/`, offline,
  on CPU. Only English voices (`a*`, `b*`): Kokoro times tokens only for those.
- **Supervisor** (`kokoro-client.ts`, `tts-process.ts`): calls are serialised; startup and
  per-request timeouts; errors carry the server's stderr tail; a process that dies, hangs or
  breaks the protocol is restarted once and the call retried, a second failure is thrown. An
  error the server reports for a request is not retried; an abort kills the process.
- **Word timings** come from Kokoro's own per-token `start_ts`/`end_ts` (no forced aligner).
  `alignWords` places each token in the spoken text and spans each word over its tokens. **A
  word with no spoken token fails the synthesis** (`word not spoken: X`); never interpolate
  (Kokoro drops words it cannot read). Kokoro gives a following pause to the word before it, so
  `trimToSpeech` pulls word edges in to audible speech (WAV RMS envelope) where a silence of
  ≥ 60 ms sits inside the span. `wordTimingProblems` checks coverage, order and bounds.
- **Pronunciations** (`<DATA_DIR>/config/pronunciations.json`, `PronunciationsSchema`; missing
  file = `DEFAULT_PRONUNCIATIONS`) respell one whitespace token at a time before synthesis
  (edge punctuation and `'s` kept; a key with capitals matches only that case). The plan keeps
  each original word's range in the spoken text, so timings map back to the original words.
- **Cache** (`<DATA_DIR>/tts/cache/<key>.wav|json`, shared by runs): the key hashes text, spoken
  text, voice (+ its file hash), speed, `TTS_PIPELINE_VERSION` and the model identity read from
  `uv.lock` and `models.lock.json`, so a hit never starts Python; the running server must report
  the same identity. Only checked results are cached. Bump `TTS_PIPELINE_VERSION` when mapping,
  trimming or the server output changes.
- **Timing step** (`src/worker/timing`, P1B.2) and the **`tts` job** (`jobs/tts.ts`, payload
  `{ specVersionId }`): the job synthesises each beat (passing `ctx.signal`), `timeNarration`
  places the beats on one track and the job saves the timed spec as the run's next version
  (`saveSpecVersion`, skipped when identical, so reruns are safe) with the track at
  `runs/<id>/audio/narration-<hash>.wav`. Pauses come from one block, `settings.timing`
  (`beatGapSec` 0, `landingSec` 0, `endTailSec` 0.5), overridden per run by `settings.timing`
  on the run (both resolved into `resolvedSettings.timing`); nothing is hard-coded. A beat's scene ends at
  `max(narration end, settled + landingSec)` (landing only when > 0; `settled` is
  `beatSettledOffsets`: its own last non-exit event played out, draws included, default theme),
  the next beat starts `beatGapSec` later, and the track ends `endTailSec` after the last scene.
  Settled offsets are measured on a first pass and do not depend on where a beat sits, so a
  second pass adds the holds. The track is the beats' PCM with silence of exactly those lengths
  (`buildNarrationTrack`); `timing.pauses` records the values. Without scenes (TTS before the
  Generator) there are no landing holds: re-run the job once scenes exist (TTS is cached).
  Anchors that match no word fail with the closest word.
- `pnpm tts:doctor` checks uv, Python, `uv sync --check`, model checksums, the bundled espeak-ng
  (it reads words missing from misaki's dictionary; the server refuses to start without it), a
  test synthesis and the real-time factor. `… tts:fixture [--no-render]` synthesises the rate-limiter fixture
  per beat into `<DATA_DIR>/tts/fixture/rate-limiter/` (WAV, words, Audacity label track for
  spot checks), times it with `settings.timing` (`narration.wav`, `timed-spec.json`), writes
  `subtitles.srt` and renders `draft.mp4` with the narration and one sentence per sample voice into `<DATA_DIR>/tts/voice-samples/`.
- Tests never need Python: `testing/fake-tts-server.ts` speaks the same protocol (Node runs it
  with type stripping) and can crash, hang, fail at startup or drop a word.

### LLM client (`src/worker/llm`) and agent prompts (`src/worker/agents`)

- **Where things live** (P1C.14 E1): what builds a prompt or judges an answer is pure and lives
  in `src/core/agents` (`#core/agents`), so the server can export a stage's prompt pack and check
  a pasted answer: the prompt builder, variables, templates and prompt files, output schemas,
  `sections.ts`, the normalizer, `answer.ts` (`evaluateAnswer`, `repairMessage`,
  `formatIssues`, `blockingIssues`, `invalidOutputError`, `CheckAttempt`, `AnswerContract`),
  `types.ts` (`BuiltPrompt`, `ChatMessage`, `OutputIssue`), and the Researcher's, Director's and
  Scriptwriter's input builders and checks (`researcher/input.ts`, `select-chunks.ts`,
  `load-sources.ts`, `director/input.ts`, `check.ts`, `scriptwriter/input.ts`, `check.ts`). The
  worker keeps the client, transports and every job; the other agents (Generator, Curator,
  Analyst, Reference, Asset, metadata) and every agent's fixtures and `testing.ts` stay in
  `src/worker/agents`.
- **Stage contracts** (P1C.14 E2; `#core/agents/stage-contract.ts`): research, direct and
  script each have a `StageContract` (`researcher/contract.ts`, `director/contract.ts`,
  `scriptwriter/contract.ts`): `stage`, `role`, `schema`, `aliases`, the step's `inputPath` /
  `outputPath`, `inputSchema`, `contextSchema`, `freezeInput(deps, run, { feedback })` (`{ input,
promptContext, context }`: the step input file's content, what only the prompt reads, and the
  check context, E4) and, pure on that, `prompt(templates, frozen)` and `check(saved)`.
  **The check context is saved and never rebuilt:** a small strict schema per stage holding only
  what its check reads (research: nothing; direct: run id, series, the notes, the sources'
  identity (`check-context.ts`: `CheckSourceSchema`), video settings, channel handle, references'
  names to avoid; script: also topic title, format override, the part's index and count and the
  plan), written beside the input as `<stage>/context-<step>.json` (`stageContextPath`) whenever
  an input is frozen, in-app runs included (`writeFrozen`), and read back with `readFrozen`
  (input and context parsed with their schemas) for every check. A part's previous narration is
  prompt-only (the prompt or pack holds it; its version id is in the step input). `promptContext`
  is not saved: the prompt is, in the call's prompt file or the pack. `answerContract(contract,
saved)` gives `evaluateAnswer` / `callJson` the schema, aliases and check together;
  `STAGE_CONTRACTS` (`stage-contracts.ts`) maps each external stage to its contract. The three
  jobs are `runStageJob` (`worker/jobs/stage-job.ts`): prepare (a new step, its input and
  context frozen, written and read back) → ask (`callJson`, checked against the saved files) →
  finish (output written, summary logged). `stage-job.test.ts`: per fixture topic and stage, the
  contract's prompt equals the job's sent prompt, its frozen input and context the saved files,
  and the check from the saved context judges each recorded answer as the in-memory freeze's does
  and as the job did (repair turns included). With an imported answer in its payload the job
  skips prepare and ask (see "Hand-off"). Gate 2's beat-sheet checks read the Director step's
  saved context too (`beatSheetContext`, `gate-checks.ts`: `readSavedContext`; a step frozen
  before E4 has none and is read from the run now, `directCheckContext`, the builder the freeze
  uses), so a source renamed after the Director step reaches G2's checks only through a new step.
- **`createLlmClient({ db, dataDir, llm, transport }).callJson({ role, prompt, schema, runId?,
stepId?, aliases?, check?, signal?, log? })`** is the only way to call a model (rule 6). The
  model and its price come from the run's snapshot (`resolvedSettings.llm`), or from the client's
  own `llm` for a call outside a run. Each attempt: normalize the answer, validate it
  with `schema` and run `check` (e.g. registry checks) on it, both together: `check` also runs on
  JSON that fails the schema, so it takes `unknown` and must accept any shape (a throw there is
  ignored). On failure all the errors go back in one assistant + user turn, at most
  `MAX_REPAIR_ATTEMPTS` (2) times (a call's `maxRepairs` sets fewer), then
  `LlmOutputInvalidError`. `role` is a call role (`LLM_CALL_ROLES`, shared `config/llm.ts`):
  every model role plus `metadata`, which has its own prompt and cost line but runs on the
  Scriptwriter's model (`modelRoleOf`). `check(value, { final })`:
  `final` is true on the last attempt, so a check may mark what it would have repaired `soft`
  and handle it after the call (the Curator drops unverified issues instead of failing).
- **Transports:** `httpTransport` (`createLlmTransport(config.llm)`) posts to
  `<baseUrl>/chat/completions` in JSON mode. It retries 429/5xx up to 2 times (1 s, 2 s, or
  `Retry-After` up to 60 s; `src/worker/http/retry.ts`), and a body cut off mid-stream
  (`LlmBodyCutOffError`) like a 5xx, separately from repairs. Each request times out after
  `llm.requestTimeoutSec` (600; a machine setting from `<DATA_DIR>/config.json`, not part of
  the run snapshot) and honours the caller's `signal`. A missing key fails before
  any request. `dryRunTransport(fixtures)` / `loadDryRunFixtures(dir)` replay recorded responses
  per role, in order, and run through the same validation, logging and cost. A role recorded
  per key (`{ [beatId]: DryRunResponse[] }`, the Generator) replays from the queue of the call's
  `replayKey` (`CallJsonRequest.replayKey`, passed on `TransportRequest`, written to the prompt
  file; HTTP ignores it), so calls made in parallel replay deterministically; `recordedInOrder`
  reads a role recorded in call order, `recordKeyedResponses` (fixture scripts) records per key.
  A **Scriptwriter revise call** (a Curator repair) is matched to the queued answer for its own
  beat and, when none covers it, answered with the beat exactly as its prompt says it stands
  (`reviseAnswer`): it is the one call whose number and order follow the checks rather than the
  pipeline's shape, since `tag_not_spoken` asks about every beat whose tag its narration never
  says. The acceptance `Harness`, which keeps its queues across drains, calls `reviseAnswer` too.
- **Cost cap:** before each request (and again once a semaphore slot is free) a run's call
  compares its video's spend with the video's cap (`videoBudget`: the run's, or for a part its
  parent's cap over the parent and every part); at or over it, nothing is sent and
  `RunBudgetReachedError` is thrown (no `llm_calls` row; `capRunId` names the run to raise it
  on). Calls already in flight finish, so a video can end slightly over its cap.
- **Concurrency:** at most `llm.maxConcurrent` (default 3) requests in flight, across every role:
  one FIFO semaphore per client (`llm/semaphore.ts`) around each HTTP request (the wait is not
  part of `durationMs`; an abort while waiting leaves the queue).
- **Every attempt is an `llm_calls` row** (`#core/db/repositories/llm-calls.ts`): role, role
  prompt and preamble versions, `attempt`, model and served model, cached / uncached input,
  output (reasoning included) and reasoning tokens, cost, normalizer fixes, error. A failed
  request is logged too, then rethrown. Files: `runs/<id>/llm/<key>.prompt.json`
  (messages and versions) and `.response.json` (content, reasoning content, usage);
  `llm/` outside a run. The API key never reaches disk (a test scans the data dir); errors
  redact it. `runCostUsd(db, runId)` sums a run.
- **Cost** (`cost.ts`): cache-hit input, cache-miss input and output at the model's
  `llm.prices`, times `offPeak.multiplier` when the request starts outside the peak windows.
  Usage reads DeepSeek's `prompt_cache_hit/miss_tokens`, else OpenAI's `cached_tokens`.
- **Reasoning content** (`reasoning_content`) is stored in the response file and billed as
  output; it is never parsed as the answer, even when the answer is empty.
- **Normalizer** (`normalize.ts`; also for pasted external JSON): a fixed list of fixes, each
  recorded as a `NormalizerFix` and sent to `log`: strip code fences and surrounding prose (the
  first fence whose body parses, P1C.14: a chat answer may show an example fence first; a last
  fence with no closing line is read too);
  rename declared aliases (`{ at: '$.script[*]', from: 'title', to: 'headline' }`, only when
  the target key is absent); turn a plain decimal string into a number where the schema reports
  "expected number" (never inside unions). Nothing else is changed or guessed. Text it cannot
  read fails with a `code` on the issue (`ExtractErrorCode`): `no_json`, `json_syntax` (with
  the line, column and text where it breaks, counted in the answer as written, from shared
  `syntaxErrorOffset`) or `answer_cut_off` (`endsTooSoon`: the JSON stops before it ends, an
  unclosed fence, object or string: "cut off, probably by the output limit").
- **Prompts:** `core/agents/prompts/<name>.v<n>.md` are verbatim copies of the design doc's "Agent
  system prompts" section (`verbatim.test.ts` compares them; Prettier ignores them). Change the
  doc first, add the next file, bump `PROMPT_VERSIONS` and delete the file it replaces: only
  live versions are kept (a test checks it; each call's prompt file holds the full messages it
  sent, and git keeps the old files). `buildPrompt(templates, parts)` puts
  preamble, role prompt, the role's output JSON Schema (`ROLE_OUTPUT_SCHEMAS` in
  `agents/output-schemas.ts`, rendered with `z.toJSONSchema`, input side), catalogue and
  style rules in the system message and the run's input in the user message (the Director's
  also carries its memory and reference videos, P1C.11), so the static prefix caches. A new agent registers its output schema there and
  passes the same schema to `callJson` (the Curator does not: its two passes put their shapes in
  the user message, `outputSchemaSection`, so both share one system prompt). `{{name}}`
  takes values from the run's `resolvedSettings.video` (run override →
  app settings → defaults 45, 150, 90, true, 4, 2.56, `beginner`; `explanationLevel` is
  beginner | intermediate | expert and fills the preamble's audience line); an unknown, unfilled or malformed
  placeholder throws `PromptBuildError`. `core/agents/__snapshots__/<role>.prompt.txt` holds each assembled
  prompt with the defaults: review the diff when one changes.

### Researcher (`src/worker/agents/researcher`, job in `jobs/research.ts`)

- **`research` job** (payload `{ feedback? }`: a gate's regenerate note, recorded in the step
  input and sent as the user message's last section, `withFeedback`, `agents/sections.ts`): reads the chunks of the versions pinned to the run
  (`loadRunSources`: `run_sources` → `<hash>.chunks.json`), applies the source token budget,
  builds the prompt (user message: topic, angle = `topics.notes`, series and the sent chunks as
  JSON, so a source cannot forge chunk boundaries) and calls `callJson` with
  `ResearchNotesSchema` and `check: researchNotesProblems` (plus `angleTagProblems` when the
  topic has an angle: `angle_tag_missing` on any item of `ANGLE_TAGGED_LISTS` without one), so
  check failures are repaired like schema errors.
- **Steps:** every attempt is its own `run_steps` row (`#core/db/repositories/run-steps.ts`,
  stage `research`; never reused), whose id goes on its `llm_calls` rows. Files:
  `runs/<id>/research/input-<step>.json` (`ResearchInputSchema`: chunks sent, budget, chunks
  left out) and `notes-<step>.json`. A step still `running` when the job starts again was
  interrupted and is marked failed. **Gate 1 input** is `latestResearch(db, dataDir, runId)`
  (`#core/services/research-notes.ts`): the newest `done` step's notes and input, validated.
- **`ResearchNotes`** (`packages/shared/src/research`): mechanism (summary + steps),
  `plainSummary` (the mechanism in plain words), 1–2 `analogies` (`analogy`,
  `matches`, `breaksDown`), `glossary` (`term`, `plainMeaning`, cited), facts
  (`fact-<n>`, confidence), numbers (`num-<n>`, `value` exactly as the chunk writes it, unit,
  context, one `sourceChunkId`, optional `asOf`; researcher@v5 asks for a value a narrator can
  say, so a chunk's power is written out in digits, never as `10^6`), trade-offs, rejected
  alternatives,
  misconceptions, failure modes (edge case / failure mode / incident with date and publisher),
  2–4 hooks and open questions (`disagreement` / `not_covered`; a disagreement lists the research
  numbers it is about in `numberIds`, empty for a choice: `unknown_number_id`,
  `number_ids_off_disagreement`). researcher@v4: facts, numbers, trade-offs, rejected
  alternatives, misconceptions, failure modes and open questions carry `angle` (`ANGLE_TAGS`:
  `serves`, `background`, `off`; optional in the schema, so older notes parse). Only the
  Director's notes keep `angle` and `numberIds` (`notesWithoutChunks(notes, { planning: true })`);
  the Scriptwriter, Generator and Curator read the notes without them. Every item cites chunks
  except `plainSummary`, analogies and open questions with nothing to cite; analogies and
  uncited open questions may carry no number, and `plainSummary` only numbers whose value
  matches an entry in `numbers` (same token comparison as `number_not_in_source`). Fact and number ids are slugs, so `factIds` and stat card
  `sourceRef`s can point at them.
- **Checks** (`researchNotesProblems(notes, chunks)`, pure, shared so gate edits and imports
  run them too; takes any JSON value, so the LLM client runs it before the schema passes):
  `unknown_chunk` (a citation not among the chunks sent), `number_not_in_source`
  (a number's value not in its chunk: digit tokens compared, words matched as text; the message
  names up to `MAX_CHUNK_HINTS` (3) other sent chunks that state it, only those writing it with
  its unit ("4MB", "4 MB") when any do, the cited source's nearest first: reliability-1 run 3
  kept a wrong citation through both repairs when told only "cite the chunk that states it"),
  `unsourced_number` (a quantity in any text that none of the item's own cited chunks states;
  a number's `asOf` and an incident's `date` may come from any chunk of the cited source;
  analogies and open questions that cite nothing also carry no number written as a word,
  `numberWordTokens`, everyday "one", "two" and "three" excepted, so "twenty-two" still fails)
  `duplicate_id` and `number_value_not_numeric` (a `numbers[].value` has a digit or reads as a
  spoken number, `numberMentions`; "thousands" or "many" belong in facts). Numbers are digit runs with `.`/`,` groups, grouping commas ignored,
  whole tokens only, a bare power read as its value (`10^6`, `10^{6}` and either inside `$…$`
  normalize to 1000000, so a chunk's power and a note's "1,000,000" compare equal; a side that is
  not a plain digit run, `n^2`, `2^n`, `10^-9`, is no power) (`numbers.ts`). **Digits glued to letters are identifiers and skipped**
  (`IPv4`, `L7`, `p99`, `SHA-256`, `HTTP/2`, `UTF-8`, `O(1)`), and so is a status code (100-599)
  after "HTTP", "status" or "error" (`HTTP 429`) or a registered one (`HTTP_STATUS_CODES`) after
  "a" with no unit after it ("a 304 keeps the old copy"; "a 200 ms" stays a quantity); a
  one-digit count glued to a noun for the video's own structure is skipped too ("a 3-line spec
  card", `isStructuralCount`: line, row, column, card, panel, beat, slide, bullet, box, cell, tab;
  not "4-step"); digits followed by letters stay quantities (`50ms`, `10k`, `5xx`). Glossary entries are checked like any cited item.
- **Unverifiable numbers on the last attempt** (a fallback): the contract's check marks
  `number_not_in_source` soft on the last attempt and checks the rest on the notes without those
  numbers (`dropUnverifiedNumbers`, shared `research/drop-numbers.ts`), and its `settle`
  (`settleResearchNotes`) saves them so: each number dropped with its id from any `numberIds`, a
  `number_dropped` fallback. Imports are judged as a first attempt, so they never drop. Test:
  `researcher/contract.test.ts` on run 3's saved input and three answers.
- **Fallbacks** (shared `domain/fallbacks.ts`, `#core/services/fallbacks.ts`): a step finished by
  code doing less than asked instead of failing the run. `StageContract.settle` returns them;
  `runStageJob`'s `finish` writes `<stage>/fallbacks-<step>.json` (`stageFallbacksPath`, only
  when there are some) and a `warn` log line each. Gate 1 shows the research step's as advisory
  warnings (`number_dropped`, path `$.numbers`); the thin-research rule reads the saved notes,
  so a drop can still block. The eval report counts them by `<stage>:<code>` (`RunFacts.fallbacks`,
  `repairs.fallbacks`, totals `fallbacks`, a line under Repairs and a compare row). The
  Generator's board fallbacks (`board_split`, `board_kept_best`) and tag fixes (`tag_snapped`,
  `tag_removed`) are written the same way by the `generate` job (see "Generator") and by a
  repair (with `board_kept_earlier`; see "Repairs"). The Scriptwriter's `term_dropped`,
  `term_declared` and `term_over_budget` are written the same way by its own `settle` (see
  "Scriptwriter").
- **Source token budget** (`settings.research.sourceTokenBudget`, default 60,000 estimated
  tokens at 4 characters each; `select-chunks.ts`, pure): above it, each source gets a max-min
  fair share, keeps its first `KEEP_FIRST_CHUNKS` (2) chunks even past its share (so the budget
  is soft with many sources), then fills the share with the chunks most relevant to the topic
  and angle (distinct query terms matched, then density, then order; plurals folded,
  stopwords dropped). Kept chunks stay in source order. Left-out chunks are recorded in the
  step input and logged as a `warn`.
- **Fixture:** `agents/researcher/fixtures/rate-limiter/` holds three invented sources
  (an article, a library README and a post-mortem that disagree on fail open vs closed) and
  `responses/researcher.json`, the dry-run answer `jobs/research.test.ts` replays. It is
  hand-written until recorded: `pnpm --filter @explainer-studio/studio research:fixture
[--level beginner|intermediate|expert] [--record]` runs ingestion and the Researcher on those sources against the configured model
  in a scratch data dir (`<DATA_DIR>/research/fixture/rate-limiter/`, its own DB), prints the
  log, check result and cost, and with `--record` replaces the dry-run answer (every attempt,
  repairs included). `fixtures/oversized-source.ts` builds the long source of the budget test.

### Director (`src/worker/agents/director`, job in `jobs/direct.ts`)

- **`direct` job** (payload `{ feedback? }`: a gate's regenerate note, recorded in the step
  input and sent as the user message's last section, `withFeedback`, `agents/sections.ts`): reads the run's latest research notes (`latestResearch`; none
  fails the job), its memory (`directorMemory`, `#core/services/director-memory.ts`: active style
  rules scoped `director` or `all`, usage and structures of the last `RECENT_VIDEOS` (5)
  exported videos, past exported topics, similar topics; see "Memory") and the run's length /
  parts / level / format settings, then calls
  `callJson` with `DirectorPlanSchema` and `check: directorCheck(...)`. The prompt carries the
  summaries-only catalogue (`directorCatalogueBlock()`, renderer: ids, family, summary, when /
  when not; patterns also layout mode, formats and anchor names; no props or params, ~10k
  tokens) and style rules as section 5; the user message holds topic, angle, series and its next
  number (`nextSeriesNumber`), the length instruction (fixed `lengthOverrideSec`, else the
  configured range), parts, format, recently used ids and combos, past topics and the notes
  without chunk ids, and up to three reference videos (`references`, before the notes; see
  "Reference library"), recorded in the step input as `DirectorInput.references`.
- **Steps and files** like the Researcher: one `run_steps` row per attempt (stage `direct`),
  `runs/<id>/direct/input-<step>.json` (`DirectorInputSchema`) and `plan-<step>.json`. **Gate 2
  input** is `latestDirection(db, dataDir, runId)` (`#core/services/direction.ts`). The job writes
  no spec version: the orchestrator's `split` and `spec` transitions turn the plan into runs and
  specs.
- **`DirectorPlan`** (`packages/shared/src/director`) is shaped like a spec: `meta` (title, topic
  class, recommended `format`, `targetLengthSec` unless there are parts), `lengthReason`, `story`
  (the Story layer; code fills `ending.seriesNumber`) and optional `parts` (`part`, `title`,
  `mainIdea`, `beatIds`, `targetLengthSec`). `specFromPlan(plan, { id, series, formatOverride,
seriesNumber })` makes the spec; with parts its `targetLengthSec` is the parts' total within the
  hard limits. Plan lengths carry no hard cap in the schema (prompts state only the range).
- **Story fields the Director fills:** `runningExample` (one sentence), `beats[].continuesPrevious`
  (a suggestion for the Generator: the beat keeps the previous board), `beats[].newTerms`
  (glossary terms introduced), `beats[].source` (real-incident footnote, carried into the
  script), `beats[].exampleValues` (up to `MAX_EXAMPLE_VALUES_PER_BEAT` (3) values the beat makes
  up so the mechanism is concrete, which the Scriptwriter may say and the Generator may draw as
  written; step d, see its checks below), `rejectedAlternative.chosenBeatId`, `ending.specCard`
  (3 lines of at most 40 chars).
- **Checks** (`directorPlanProblems`, shared, pure; `planIssues` (`#core/checks/plan.ts`, which
  `directorCheck` wraps and the beat-sheet gate runs on edits; `planCheckDeps` builds its
  context from the step's input) adds the spec and registry
  checks and `hudTextWarnings` on a placeholder renderable spec, also when the spec has reference
  errors (its shape is checked), so one repair covers both; paths pointing into the plan):
  research ids exist (`unknown_fact`); at beginner a beat cites at most
  `BEGINNER_MAX_FACTS_PER_BEAT` (3) `fact-*` ids, numbers aside (`too_many_facts_in_beat`), and
  `BEGINNER_MAX_NUMBERS_PER_BEAT` (2) research numbers, counted by id: each `num-*` id (and
  hook number) once whatever its value lists ("one, one and three" is one number), plus the
  research numbers its intent states that no cited id holds (`numberIndex` /
  `researchNumberOf`, `script/note-values.ts`; dates aside) (`too_many_numbers_in_beat`; both limits are hinted in `factIds`' schema description); new terms match the glossary case-insensitively
  (`unknown_term`), at most 1 per beat and, per level, `NEW_TERM_LIMITS` (4 / 5 / no limit)
  **terms the video names** (`too_many_new_terms`, `termBudgetProblems`, the simpler-beginner
  plan step (a), `docs/simpler-beginner-plan.md`): the terms its beats introduce plus the
  glossary terms its prose only leans on (`proseFields`, `mentionsTerm`), the topic's own name
  free (`topicOwnTerms`, shared `script/terms.ts`: the video title's main term and the topic
  title's subject, which `topic_not_defined` makes the script say); the message names the
  introduced terms by beat and where the others are named; no beat's intent, source line, chapter title or question (from the chapter's first
  beat) or hero metric (from the first beat) names a later beat's new term (`term_before_intro`;
  one system per story (`director/systems.ts`): in a plan with a `real_incident` beat, the
  incident's sources are those its incident beats cite, and a beat citing a research number
  from any other source must set `beats[].exampleNumbers` (`mixed_system_numbers`, one problem
  per beat and source, naming the source by title);
  `containsPhrase`, `text/phrase.ts`: whole words, any case, plain plural); no glossary term on
  the ending card's spec-card lines or CTA goes unintroduced (`ending_term_not_introduced`,
  `unexplainedEndingTerms`, `director/ending-terms.ts`, the clarity measure's matcher; advisory
  and in nobody's repair table, the message quoting the term's `plainMeaning`); a beat's `source` is
  not bare (`source_label_bare`: one word, or only a source's site or library name,
  `bareSourceNames` / `isBareSourceLine` in `research/source-names.ts`; the Scriptwriter checks
  its lines the same way); `runningExample` at beginner; each video or part plans the override or a length in the
  range, beats sum to it ±10%, a `lengthReason` above `lengthReasonAboveSec`; parts are allowed,
  at most `maxParts`, numbered 1..N, cover every beat once in order, and keep each chapter,
  planted question and rejected / chosen pair inside one part; devices get what they need
  (`plantedQuestion`, `heroMetric`, chapter questions, a real incident's `source`, facts and an
  incident in the notes); a `failure_before_fix` device or a `rejectedAlternative` with its
  `chosenBeatId`; each video's hook (first beat after a recap) opens as `story.hook.kind` says
  (`HOOK_KINDS`; missing in older plans and specs = `problem`; the topic class plays no part): a
  `problem` hook names its one or two research numbers in `beats[].hookNumberIds` (schema
  `maxItems` `MAX_HOOK_NUMBERS`, 2) when the notes have numbers (`hook_without_number`); a
  `puzzle` hook's intent is a question with a "?" (`hook_not_question`) using at most
  `MAX_PUZZLE_HOOK_NUMBERS` (1) research number, ids and intent values together
  (`hook_too_many_numbers`); either way no `num-*` is left in its `factIds` (`hook_numbers_in_fact_ids`), and only hooks
  carry `hookNumberIds` (`hook_numbers_off_hook`); every number in the plan's prose (beat
  intents, planted question, rejected alternative, chapter titles and questions, running
  example, hero metric and story clock labels, spec card lines) is a research number value or a
  date the notes give, or, in a beat's own intent, one of that beat's invented example values
  (`number_not_in_notes`, `quantityTokens` as the Researcher's check: no
  derived numbers, identifiers such as p99 or HTTP 429 skipped); an invented value
  (`beats[].exampleValues`, step d) that states a number needs that beat's `exampleNumbers`
  (`example_value_not_marked`), is none the notes give (`example_value_in_notes`) and is not on a
  beat with a `source` line, which would credit that publisher for it
  (`example_value_with_source`; all three in `PLAN_ACCURACY_CODES`, so they block at every gate); the planted question's payoff is at least
  `MIN_PAYOFF_GAP_BEATS` (2) beats later; a device sits on at most `MAX_BEATS_PER_DEVICE` (2)
  beats (`recap_opening` and `cliffhanger_ending` aside, one per part) and every device in
  `story.devices` is on at least one beat (`devices_unused`), except the whole video's: the
  ending kind and `WHOLE_VIDEO_DEVICES` (hero_metric, roadmap, question_chapters; device
  catalogue); the `cta` has no digits
  and not the series name or label as whole words (code adds them; "AI" is not found in
  "explain"); the single video or last part closes with an ending device other than
  `cliffhanger_ending` and its `ENDING_REQUIREMENTS` (spec card: `specCard` and `cta`; callback
  and real-world closure: `cta`); earlier parts end on a `cliffhanger_ending` beat, parts 2+ open
  on a `recap_opening` beat; more than `MAX_RECENT_COMBO_REUSE` (1) beats reusing a recent
  `<device>/<layout>` combo (usage kind `device_layout`) flags each; a video (or part) with a
  recent video's hook and main pattern sequence is `structure_repeated`, with only the previous
  video's hook `hook_repeated` (neither repaired nor blocking in the one table: soft in the
  Director's repair turn, a G2 warning; see "Memory"); a beat whose cited `fact-*` / `num-*` ids
  are all marked `off` the angle is `off_angle` (repaired by the Director, a warning at the
  gates: a person may keep a context beat; untagged notes skip it). Per video (or part), with a
  `continuesPrevious` chain counted as one scene (its mode is its first beat's): a layout mode
  lays out at most `MAX_SCENES_PER_LAYOUT_MODE` (2) scenes (`layout_mode_overused`), two scenes
  in a row never share a mode (`layout_mode_repeated`), a pattern is suggested on at most
  `MAX_BEATS_PER_PATTERN` (2) beats (`pattern_overused`), and a video's first beat never
  continues (`continues_without_previous`); a `semantic_zoom` beat starts a new board, never
  continues the previous one (`zoom_continues_board`, reliability-1 fix 5: the Generator may set
  `zoomFrom` only on a beat that starts a board; repaired, blocking at G2); a scene spans at most
  `MAX_BEATS_PER_SCENE` (3) beats (`scene_too_long`), so chains cannot carry the whole video. The spec's
  `target_length_mismatch` is dropped (the plan checks length per video or part).
- **Fixture:** `agents/director/fixtures/rate-limiter/responses/director.json`, the dry-run plan
  `jobs/direct.test.ts` replays after ingesting the Researcher's sources and replaying its recorded
  answer (recorded from the configured Director model, repairs included; the job tests derive
  their expectations from it). Re-record with `pnpm --filter @explainer-studio/studio director:fixture
[--level beginner|intermediate|expert] [--record]` does the same against the configured
  Director model (the Researcher is replayed, never called) in
  `<DATA_DIR>/director/fixture/rate-limiter/`, prints each attempt's issues, the Director's cost
  and the plan, and with `--record` replaces the dry-run answer.

### Scriptwriter (`src/worker/agents/scriptwriter`, job in `jobs/script.ts`)

- **`script` job** (payload `{ feedback? }`: a gate's regenerate note, recorded in the step
  input and sent as the user message's last section, `withFeedback`, `agents/sections.ts`): reads the run's latest plan (`latestDirection`; none fails the
  job) and the notes of the research step that plan was made from (`researchOfStep(input.
researchStepId)`, not the newest research), the run's level and pace (`resolvedSettings.video`)
  and pauses (`resolvedSettings.timing`), and style rules (`activeStyleRules(db, 'scriptwriter')`,
  `#core/services/style-rules.ts`, shared with the Director), then calls `callJson` with
  `ScriptwriterOutputSchema` and `check: scriptwriterCheck(...)`. No catalogue section. The user
  message (`scriptwriterUserMessage`) resolves everything per beat: word budget, new terms with
  their glossary `plainMeaning`, hook numbers, facts and numbers, `source`; every number carries
  its source title (for source lines). Notes go without chunk ids (`agents/sections.ts`). A
  part run's message adds `part` (`runPart`: part n of N, `previousPart` with its narration for
  the recap, `nextPart` for the cliffhanger), and its checks build the spec with `meta.part`.
- **Steps and files** like the Director: stage `script`, `runs/<id>/script/input-<step>.json`
  (`ScriptwriterInputSchema`: the direct and research step ids, level, pace, pauses, budgets,
  style rules) and `script-<step>.json`. `latestScript(db, dataDir, runId)`
  (`#core/services/script.ts`) reads the newest. The job writes no spec version (the orchestrator's `spec`
  transition does).
- **`ScriptwriterOutput`** (`packages/shared/src/script`) is `{ script: [...] }`, the spec's
  Script layer with stricter limits: on-screen text takes `ON_SCREEN_TEXT_LIMITS`, which the
  `tag`, `stat_card`, `command_bubble` and `formula_card` props schemas also read (one source),
  at most `MAX_TAGS_PER_BEAT` (3) tags, stat cards cite `num-<n>` (their counts are checks,
  not schema limits, so a repair never lists one twice), and `headline.at` is left to its
  default.
- **Word budget** (`wordBudgets`): `(targetSec − landingSec − beatGapSec) × wordsPerSec`, ±15%
  (`WORD_BUDGET_TOLERANCE`), rounded; a video's (or part's) last beat has no gap, and the end
  tail is not taken. Words are `narrationWords`.
- **Checks** (`scriptProblems`, shared, pure, on any script layer): `narration_over_budget` /
  `_under_budget`, `sentence_too_long` (over `MAX_SENTENCE_WORDS`, 20), `numbers_per_sentence`
  (beginner only; a "from X to Y" range is one number, and a lone "one", "two" or "three" counts
  when a unit follows it, `NumberMention.measured`: "two seconds"), `numbers_per_beat` (beginner:
  at most `MAX_NUMBERS_PER_BEAT` research numbers in a narration; both density checks count a
  research number once whatever its value lists, `researchNumberOf`, and leave out
  lone everyday words and values the notes give only as dates), `digits_in_narration` (narration
  has no digits; stat cards, tags and source lines may), `example_not_labelled` (in a beat the
  plan marks `exampleNumbers`, the sentence that first says one of its example numbers, or the
  one before, has a marker from `EXAMPLE_MARKERS`, `script/example-markers.ts`),
  `example_tied_to_incident` (an example number is the beat's research numbers from another
  source and its invented `exampleValues` alike: no sentence that says one, nor the one before,
  names the incident's organisation: `incidentNames`, `script/incident-names.ts`, from the
  incident beats' source lines, their sources' titles and publishers and the names their
  narration uses; a narration sentence's first word counts only before another name word), `number_not_in_notes` (narration, headline, tags, stat card labels, formula
  caption, command; not sources or LaTeX; a number among the beat's own `exampleValues` passes), `stat_card_not_a_number`, `stat_card_value_mismatch`,
  `hook_number_missing` (the beat with `hookNumberIds` says each), `new_term_missing` /
  `new_term_too_early` (`mentionsTerm`, `script/terms.ts`: any of the term's forms, `termForms`: a term written
  "multiplexing / event loop" or "round trip (RTT)" is named by either side (a slash inside a word,
  "I/O", is not a split); whole words, any case, each word
  singular or with `s|es|ed|ing`), `term_not_declared` (a narration names a glossary term no
  beat introduces, the topic's own name aside, `topicOwnTerms`; the message quotes the term's
  `plainMeaning` to paraphrase with; only where the level has a term budget, so never at
  expert: the plan's budget and this check together bound what the viewer hears), `topic_not_defined` (beginner: the first
  `TOPIC_DEFINED_BY_BEAT` (2) beats of each video name `mainTerm` (`namesMainTerm`: also by its
  abbreviation or what the abbreviation stands for, "content delivery network" for "CDN", or a
  term of two words or more by its head noun, "a queue" for "message queues", "read replica" for
  "database replicas"), the longest of the topic's
  subject and glossary terms that `meta.title` names, else the subject; the plan has no
  main-term field, and the subject (`topicSubjectOf`) is the longest glossary term the topic
  title names (plural or singular: "indexes" names "index"), else its noun phrase: the title
  without its question and framing words, cut before its main verb ("How database indexes make
  queries fast" → "database indexes", "How Redis works" → "Redis"); a phrase still over
  `MAX_SUBJECT_WORDS` (3) is cut to 3 words and is a guess, so the finding is the advisory
  `topic_term_unclear` instead (never repaired, advisory in the one table), which never asks for a phrase word for
  word; skipped when a later beat's `newTerms` introduce it; regression:
  `script/topic-subject.test.ts` on U8 run #4's saved plan, notes and answer) `source_missing` (a planned `source`, or stat cards) `source_changed` (a planned
  `source` is kept word for word, unless it is bare), `source_label_bare` and
  `narration_describes_visuals` (narration naming colours, shapes or on-screen actions, "bar",
  "red", "shown": `visualWords`, `script/visual-words.ts`, whole words, technical terms such as
  "red-black" left out; never repaired and advisory in the one table: `soft` in the
  Scriptwriter's check, never the reason for a repair, and advisory at the Curator) and
  `claim_drops_condition` on stat cards (a card shows its number verbatim: when its `sourceRef`
  number holds only under a condition, `numberConditions`, the value or label names it by stem or
  states one of the values the condition states; blocking, the Scriptwriter's `stat_cards`; the
  same code the Curator's claim audit raises on narration). Budget and per-sentence messages name the rule a fix tends to
  break (one number per sentence; the beat's words left), so repairs do not oscillate. On-screen
  checks (`script/screen-checks.ts`): `stat_cards_per_beat` (`MAX_STAT_CARDS_PER_BEAT`, 1),
  `stat_cards_per_video` (`MAX_STAT_CARDS_PER_VIDEO`, 4, per part), `stat_card_not_spoken`
  (the card's number is said in its beat), `tag_repeats_stat_card`, `too_many_tags_continuing`
  (a `continuesPrevious` beat asks for at most `MAX_TAGS_CONTINUING` (1) tag: its board is
  already full), `tag_not_spoken` (beginner only, `unspokenTagProblems`, the simpler-beginner
  plan step e: a tag with a content word the beat's narration never says, one finding per tag,
  naming the words; `unspokenTagWords` and `TAG_STOPWORDS` in shared `script/tag-words.ts`, the
  matcher the eval report's clarity measure shares: grammar, degree and question words are free,
  so is any word with a digit (narration carries none), and both sides are stemmed, so "failing"
  meets "failed". Advisory and never the Scriptwriter's own repair; the Curator asks once, with
  `TAG_NOT_SPOKEN_FIX` in the message: reword the tag in the narration's own words, or say the
  word with a plain gloss and cut a sentence, never just drop the tag), `headline_not_concept` (a
  beat with `newTerms` has a `concept` headline "<term> = ...") and `headline_repeated` (two
  headlines share more than half the content words of the shorter, stopwords dropped). Codes,
  context and `planVideos` live in `script/context.ts`. `scriptwriterCheck` adds spec validation
  of plan + script, `hudTextWarnings` (headlines), `subtitleWarnings` and the layout's
  `text_truncated` (sources) on `previewSpec` (shared `spec/preview-spec.ts`: empty boards, estimated
  timing; the Director uses it too) and each on-screen item against its primitive's props
  schema (LaTeX via `latexProblem`), keeping only issues under `$.script`. An answer that fails
  only the output schema's limits is still checked against the spec's looser Script layer, so
  one repair covers both (the primitive checks then wait).
- **An unnamed planned term on the last attempt** (a fallback; shared `script/drop-terms.ts`,
  pure): a term the plan asks a beat to introduce (`newTerms`) that its narration never names
  makes `new_term_missing` soft on the last attempt, and the rest is checked on the plan without
  it (`withoutMissingTerms`, each beat judged on its own, so a term the script does name on
  another beat stays there and one no beat names leaves every list). `settle`
  (`termDropFallbacks`) records a `term_dropped` fallback per drop, naming the term and whether
  any beat introduces it, and the script is saved as written: `assembleScriptedSpec` leaves the
  dropped terms out of the story, so the Curator's term checks never re-raise them. Imports are
  judged as a first attempt, so they never drop; a repair at the Curator (`reviseCheck`) does
  not either. Tests: `scriptwriter/contract.test.ts` on topics-1 run 2's saved input, context
  and three answers ("H3"), and shared `script/drop-terms.test.ts`.
- **An undeclared term on the last attempt** (the other half of the same fallback; shared
  `script/declare-terms.ts`, pure, the simpler-beginner plan step (a)): `term_not_declared` is
  soft on the last attempt (`SETTLED_ON_FINAL`, `scriptwriterCheck`), and code settles it after
  the call. `undeclaredScriptTerms(plan, script, { glossary, topicTitle, level })` lists every
  glossary term a narration names that no beat introduces, in the order the video says them,
  each `declared` while the video's term budget has room: the count starts from what the plan
  already spends (`termSpend`, the Director's budget: the terms its beats introduce and the ones
  its prose only leans on, the topic's own name free), counting a term the script names once.
  `settle` (`termDeclareFallbacks`) records a `term_declared` fallback per declared term (its
  path in the beat's `newTerms`) and `term_over_budget` for the rest (the narration that names
  it), and the `spec` transition passes the same context to `assembleScriptedSpec`
  (`termContext`, `effects.ts`: the glossary of the research step the Scriptwriter read, the
  topic's title, the run's level), which declares them (`withDeclaredTerms`) after dropping the
  unnamed ones, so the spec introduces every term the viewer hears. The plan is not re-checked
  with the term declared: the beat then wants a concept headline ("<term> = <plain meaning>"),
  which the Curator asks for at gate 3 (`headline_not_concept`) rather than the step failing.
  Nothing is declared at the expert level (no budget). Tests:
  shared `script/declare-terms.test.ts` and `director/spec.test.ts`,
  `scriptwriter/contract.test.ts` (topics-1 run 2's last answer: "Routing engine" declared on
  beat-7 with 3 of 4 slots spent, and left over budget when its prose fills the fourth).
- **Numbers by value** (`numberMentions`, `script/number-mentions.ts`): digits (grouping commas,
  `10k`, `2M`, `2 million`) and spoken numbers ("ten thousand", "two point one", "twenty-four",
  "a hundred", pairs as years or codes: "twenty twenty-five", "four twenty-nine"; a decimal with
  a scale, "one point six million", scientific notation, "1.6 × 10^6", and a bare power, "10^6",
  as one number; a scale word alone, "million", is none), compared with
  the notes' values, `asOf` dates and incident dates by `numberKey`. A lone "one", "two" or
  "three" is everyday (never counted); identifiers are skipped as in `quantityTokens` (`p99`,
  "p ninety-nine", "HTTP four twenty-nine"). Ordinals are not read.
- **Fixture:** `agents/scriptwriter/fixtures/rate-limiter/responses/scriptwriter.json`, the
  recorded answer (repairs included) that `jobs/script.test.ts` replays after the Researcher
  and Director fixtures; the tests derive their expectations from it. `pnpm --filter @explainer-studio/studio scriptwriter:fixture [--level
beginner|intermediate|expert] [--record]` runs the Scriptwriter live (the others replayed) in
  `<DATA_DIR>/scriptwriter/fixture/rate-limiter/` and prints each attempt's issues, the cost and
  each beat's budget vs words, headline, narration, tags, stat cards and source. The fixture
  scripts share `scripts/agent-fixture.ts`.
- **Fixture topics** (`agents/fixture-topics.ts`, `FIXTURE_TOPIC_IDS`): `rate-limiter` (System
  Design; incident, many numbers) and `tokenizer` (AI; concept, no incident, few numbers). Each
  has invented sources in `researcher/fixtures/<topic>/sources/` and per-role recordings in
  `<role>/fixtures/<topic>/responses/<role>.json`. `research:fixture`, `director:fixture` and
  `scriptwriter:fixture` take `--topic <id>` (default `rate-limiter`) and write to
  `<DATA_DIR>/<agent>/fixture/<topic>/`; an earlier role replays its recording for the topic, or
  runs live when there is none (`chainTransport`), so an unrecorded topic runs the whole chain.
  `--record` writes only the script's own role, and with `--max-repairs <n>` only when that role
  needed at most `n` repairs (`shouldRecord`). The job tests use the rate limiter. Fixture runs
  pin `video.wordsPerSec` at 2.7 (`fixtureRunSettings`), the pace their Scriptwriter recordings
  were made at; the app default (2.56) is Kokoro's measured rate (`DEFAULT_VIDEO_SETTINGS`).

### Generator (`src/worker/agents/generator`, job in `jobs/generate.ts`; P1C.7)

- **`GeneratorOutputSchema`** (`packages/shared/src/generator`): one beat's board without what
  the plan decides (`beatId`, `kind`, `continuesPrevious`, `layoutMode`): elements, patterns,
  events, focus, `transitionIn`, `zoomFrom`, optional `missingPrimitiveRequests`. Every anchor,
  in events and in a pattern's `params.at`, is a word index (`GeneratorAnchorSchema`).
  `generatorScene(output, storyBeat)` adds the plan's fields (a layout mode only on a board's
  first beat) and drops the requests. Registered in `ROLE_OUTPUT_SCHEMAS`.
- **`assembleScriptedSpec(plan, script, ctx)`** (`director/spec.ts`): `specFromPlan` plus the
  script, the spec before TTS (the orchestrator's `spec` transition saves it; the Scriptwriter check
  uses it).
- **Prompt prefix:** the system message is the same for every beat of every run with the same
  settings, primitives and patterns, whatever the asset library holds: the catalogue in the
  block, per-run lists (logo slots, allowed layout modes, the beat's assets) and the beat in the
  user message. `generator/prefix.test.ts` builds a prompt per
  beat of both fixture topics (`generator/testing.ts`: `fixtureScriptedSpec`, from the recorded
  Director and Scriptwriter answers) and checks the system messages are byte-identical.
- **`generatorCheck(deps)`** (`generator/check.ts`, the `check` for `callJson`): the beat's
  board (`generatorScene`) spliced into the run's spec (scenes generated so far; empty
  placeholders elsewhere), then `withRegistryChecks(validateRenderableVideoSpec)`,
  `specLayoutWarnings` (run format, default theme) and `beatCheckWarnings`. It keeps this beat's
  issues (paths rewritten into the answer: `$.scenes[3].events[0]` → `$.events[0]`) and issues
  the answer causes in earlier beats of its board (diffed against the spec without it; the
  message says so). Near-identical asset ids (`nearIdenticalAsset`: case, `_`/`-`, plural `s`/
  `es`, an alias) are swapped first (`generatorAssetSwaps`, for the step to log). A warning
  whose code the one table does not repair on (`repairsOn`: `unknown_asset`,
  `key_element_too_small`) is **soft** (`OutputIssue.soft`: listed as advisory in a repair
  turn, never the reason for one, never a failure); every other warning, board craft that is
  only advisory at the gates included, is hard; validation errors are always hard.
- **Asset requests** (P1C.12; generator@v3): a board that uses a new asset id (drawn as a
  placeholder until a drawing is approved) carries `missingAssetRequests` (`MissingAssetRequestSchema`:
  `assetId`, one-line `description`, `family`, `closest`: the approved id it would use instead),
  kept on the scene (`BeatScene.missingAssetRequests`, so it follows the board through keep,
  remap and redraw). `assetRequestIssues` (renderer `catalog/asset-requests.ts`, in the
  Generator's spec checks): `asset_without_request` (at the use), `asset_request_known` (the id
  is approved or near-identical), `asset_request_unused`, `asset_request_closest` (not approved;
  suggests ids), `asset_requests_per_beat` (`MAX_ASSET_REQUESTS_PER_BEAT`, 1) and
  `asset_requests_per_video` (`MAX_ASSET_REQUESTS_PER_VIDEO`, 3 distinct ids, counted in beat
  order). They are hard, except on the last attempt (`CheckAttempt.final`), where they are soft
  and `settleAssetRequests` (`generator/asset-requests.ts`) fixes what code can after the call:
  drops a request for an approved or unused id or past one per beat, reads an unapproved
  `closest` as the best suggestion, each logged as a `warn`; the post-pass sees the per-video
  limit with every board in place.
- **Per-beat scene checks** (`catalog/beat-checks.ts`, `beatCheckWarnings`; warnings, the
  Curator reuses them): `focus_missing` (a board with no `focus` and no focus event),
  `beat_without_motion` (no event and no pattern), `beat_without_change` (P1C.8: no new element
  or pattern, no focus shift, no camera move; an empty new board), `zoom_from_unplanned`
  (`zoomFrom` off a `semantic_zoom` beat), `events_share_word` (more than
  `MAX_UNRELATED_CHANGES_PER_WORD` (2) changes with no target in common on one word),
  `events_under_ending_card` (an event or pattern anchor in the final beat's last sentence),
  `board_too_busy` (more than `MAX_BOARD_UNITS` (7) layout units plus overlay children at the
  beat's settled moment; 7 is the busiest golden or pattern board, `split_brain`, and a test
  recomputes it), `highlight_everything` (one highlight covering every unit of a board of 3
  or more) and `element_without_enter` (an element or pattern instance the beat adds has no
  `enter` on a word, so it shows before the narration names it; the beat's starting `focus` and
  anything pinned to, inside or following an element that enters on a word are exempt). A
  continuing beat that declares an inherited id again is `duplicate_id`
  (`validateVideoSpec`).
- **Schema metadata** (`common-props.ts`): `AssetIdSchema` carries `assetId`, `displayNumber()`
  marks numbers drawn on screen (with a `unit`: `sec` for durations; counter, timer, time bar,
  data values, pattern rates, holds and outages), `notScreenText()` marks LaTeX and
  `drawnText()` a patterned string that is drawn as written (`data_block` field names).
  `catalog/schema-leaves.ts` walks props and params against their JSON Schema and returns the
  asset, text and number leaves (anchors excluded), for any primitive or pattern.
- **On-screen text checks** (`catalog/screen-checks.ts`, `screenTextWarnings(spec, { notes })`;
  `generatorCheck` passes the run's notes): the script's tags, stat cards, formula card and
  command bubble (`SCRIPT_PRIMITIVES`) are each placed once as written (`script_text_missing`;
  a loose one that matches none is `script_text_changed`; tags compare without case). Text the
  Generator writes (every other leaf; script items are the Scriptwriter's) is checked for
  `screen_number_not_in_notes` (each counted number, and each `displayNumber` value, is a value
  the board's beats so far cite or say; `sec` values compare with research times converted by
  code, so 600 matches "10 minutes"; identifiers such as p99 and HTTP 429 and counts 0-3 are
  free; a counter's number (`steppingNumber`: `counter`, `counter_transition`) may also step a
  research value by 1 to `MAX_DISPLAY_STEP` (3), as a token being spent; the board's beats so far
  also carry their `exampleValues` (step d), a value in a time unit converted for a `sec` leaf,
  and the warning lists them; skipped without notes) and `label_term_too_early` (a glossary term a later beat
  introduces). Example numbers need no marking: code draws the EXAMPLE stamp (see Renderer).
- **Across boards** (`catalog/layer-checks.ts`, `layerWarnings`; the Generator's post-pass and
  the Curator): `pattern_repeated_on_focus` (consecutive beats focus a new instance of the same
  pattern) and `static_beats` (more than `MAX_STATIC_BEATS` (1) new board with nothing but stat
  cards).
- **Stat card beside the footnote:** a primitive's `besideFootnote(props, footnote)` hook gives
  the props to draw beside a beat's source line; `stat_card` drops its own source line
  (`source: ''`) when it matches. `beatWorld` applies it per drawn beat (`FootnoteMode` `beat`:
  only while the beat on screen has that footnote); layout sizes with `chain` (only when every
  beat from the one that adds it to the end of its board has it), so a card is never drawn
  larger than its box.
- **Spliced specs drop `timing.events`** (`spliceBoards`): the cache belongs to the boards the
  spec was timed with, and a stale one fails validation (`unknown_reference` under `$.timing`),
  which stopped every board check of a regenerate or repair on a timed spec before it ran.
- **The user message** (`generator/input.ts`, `generatorUserMessage`): sections VIDEO (title,
  running example, planted question), BEAT, SCRIPT, NARRATION WORDS (one line per
  `narrationWords` word: index, word as written, seconds from the beat's start; the beat's
  length; on the final beat, the words the ending card covers), RESEARCH (the beat's facts; the
  numbers its board may show, `boardNumberIds`, the same list the number check allows), TERMS
  (introduced so far with plain meanings, and `notYet`), BOARD (format, layout mode with zones
  and `maxUnits`: the plan's on a board's first beat, the generated first scene's on a
  continuing beat; logo slots), ASSETS (P1C.12, `beatAssets`, renderer `catalog/beat-assets.ts`:
  at most `MAX_BEAT_ASSETS` (60) approved assets, `- id (family): name; tags`: the ids the
  video's earlier visible boards use first, marked `[used in this video]` (at most 15), then
  `rankByWords` matches (exact words, plurals folded, the id's first word far above other id or
  name words and tags; at most two per first word) for the beat's key words (intent, new terms
  and their plain meanings, headline, tags, stat card labels), its narration, then the video's
  title and running example (35 matches in all), then core seed assets of the topic class's
  `assetFamilies`; sorted by family, then id); on a continuing beat, ON SCREEN and PREVIOUS BEAT; on a
  `semantic_zoom` beat, ZOOM FROM (the previous board's present components: a primitive that
  declares `zoomable` (cards, icons, data blocks, devices) and is not pinned, or a pattern
  instance and its zoomable inner elements; never tags or other annotations). ON SCREEN comes from
  `boardState(spec, previousBeatId)` (renderer `catalog/board-state.ts`, pure): every element and
  instance the board declared, its text, present or exited, held reject / lock (whole and per
  part), held highlight, actions and parts, which pins it can host (`catalog/pin-hosts.ts`,
  `primitivePinHost`: any side, a connector's middle only, none on a pattern instance or its
  inner elements), inner ids with `innerActions`, the focus, the units against `maxUnits` and
  the board's scale headroom (`space left`), as the previous scene leaves the screen. `generator/board.ts`
  (`spliceBoards`, `placeholderScene`, `boardStart`) is shared with the check. Snapshots in
  `generator/__snapshots__/` (rate limiter beat4, continuing; tokenizer b3, semantic zoom) show
  what the model reads: review their diff.
  **KEEP** (`keptIds`, `generator/kept-ids.ts`, pure, over `carriedIds`): on a redraw, the ids
  the beat's board declares that a later beat of its chain (or a `semantic_zoom` beat after it)
  acts on — in that beat's event targets, focus, `zoomFrom`, or the props and params pointing at
  them — and whatever those reach through this beat's own props. The answer may change how each
  one looks, move it or add an exit, never rename or drop it: a redraw replaces the whole board,
  so a renamed id leaves the later beat pointing at nothing (`unknown_element`) and the spec
  invalid. `BeatRequest.keepIds` (part of the input hash, since it is part of the prompt) is set
  wherever `ownBoard` is — every redraw: a regenerate, a broken dependent, the post-pass and
  icon retries, `redrawBeat` — and the first pass over a video has no later boards, so the
  section is left out.
- **`generate` job** (`jobs/generate.ts`, payload `{ specVersionId, beatId?, feedback?, redraw? }`;
  `redraw`: every beat drawn again with the feedback, no beat step reused (a salt per job)):
  draws every board of the pinned spec version (it must have a script; timing is used when
  present) from the notes of the plan's research step, with registries whose assets are the DB's
  approved rows (`loadAssetLibrary` → `buildAssetRegistry`; the prompt lists and the checks use
  the same ones), and saves the spec with its scene layer (and the beats'
  `missingPrimitiveRequests` in `story`) as the run's next version; `recordMissingAssets` writes
  `missing-assets.json`.
  - **Order** (`generator/schedule.ts`, pure): a beat waits for the previous one when it
    continues that board or is a `semantic_zoom` beat (`beatDependency`); other chains run in
    parallel under the client's `llm.maxConcurrent`. The first call runs alone
    (`createWarmUp`), so the rest hit the cached prefix. A beat sees only its ancestors' boards
    (`visibleScenes`), so its input never depends on which parallel chain finished first. A
    failed beat fails the job after the others settle.
  - **Steps:** one whole-stage `run_steps` row per job (`beat_id` null; `generate/input-<step>.json`,
    `GenerateInputSchema`, and `output-<step>.json`, `GenerateOutputSchema`: beats by outcome
    `generated` / `reused` / `kept`, `retried`, the saved version, warnings, the job's usage) and
    one per beat attempt (`beat_id`; `generate/<beat>/input-<step>.json` with `reason` and
    `inputHash`, `scene-<step>.json` with the scene, asset swaps and requests;
    `generator/beat-step.ts`, `drawBeat`). **Resume:** a finished beat step with the same
    `inputHash` (model, prompt versions and messages, check kind, a regenerate's job id) is
    reused without a call. `latestDoneStep` ignores beat rows; `doneBeatSteps` lists them.
    `latestGeneration` (`#core/services/generation.ts`) is gate 3's read.
  - **Layout fallbacks** (reliability-1 fixes 3 and 4; `generator/layout-fallback.ts`,
    `split-board.ts`, pure; `BeatStepContext.layoutFallback`, on in the `generate` job and the
    Curator's repairs, reliability-2 fix A): when a beat's last repair still fails and every failing code is a
    layout code (`LAYOUT_FALLBACK_CODES`, shared `domain/fallbacks.ts`: `text_too_small`,
    `key_element_too_small`, `too_many_elements`, `overlap`, `avoid_zone`, `connector_crosses`,
    `text_covered`; never validity, numbers, script text, registry or asset codes), or those and
    `pin_host_refused` (`FALLBACK_TRIGGER_CODES`, reliability-2 fix E: a last repair that moved a
    tag onto a stat card keeps the earlier board instead), the step keeps a board instead of
    failing the run, with no new call (`recordingCheck` keeps each parsed answer with its issues;
    `boardFallback`), only ever one failing on layout codes alone: (a) **split**: on a continuing
    beat, the best answer that, moved onto a fresh board (`splitBoard`: `continuesPrevious` false, the chain's
    layout mode, only the inherited elements it refers to in props, events and focus and what
    those refer to, each entering on word 0, the earlier boards' asset requests for ids they
    draw; never when it needs an inherited pattern instance), passes every check; (b) else
    **kept_best**: the answer with the fewest failing issues (the later on a tie), its issues
    left for the post-pass (one retry, kept only when it leaves fewer blocking issues,
    `betterThan`; a board crowded only by a later `kept_best` beat of its chain is not retried)
    and the Curator's loop; still unreadable, `text_too_small_on_screen` blocks G3, so an auto
    run waits there instead of failing. The board carries `fallback` (`BeatScene.fallback`,
    `BoardFallbackSchema`: kind and codes; kept and remapped with the board, gone once it is
    drawn again); the job output lists them (`GenerateOutput.fallbacks`), writes them as step
    fallbacks (`board_split` / `board_kept_best` at `$.scenes[i]`: the eval report counts them)
    and logs each; G3 and G4 badge them, read live from the gate's spec (`boardFallbackBadges`,
    `#core/services/board-fallbacks.ts`, advisory, Generator). `boardStart` reads a drawn
    board's own `continuesPrevious` before the plan's, so the beats after a split continue the
    new board. **A split board stays split** (`own-board.ts`, reliability-2 fix A): a redraw of
    a beat whose drawn board starts a board the plan continues (`splitBoardOf`; a regenerate, a
    post-pass or icon retry, a revalidate, a repair) passes `BeatRequest.ownBoard`: the model
    gets the plan's continuing prompt as before, and every answer is split again by code and
    checked there (`ownBoardPlacement`, `generatorCheck`'s `ScenePlacement`: issues mapped back
    onto the answer, `answerIssue`), keeping the split's mark; only `kept_best` applies (run 3's
    b6 rejoined its crowded board and failed). Tests: `layout-fallback.test.ts` (reliability-1's saved contexts and answers,
    `fixtures/reliability-1/`: runs 1 and 6 split, run 5 kept), `split-board.test.ts`,
    `jobs/generate.test.ts` (`crowdedCountBoard`: a split, and a kept board whose retry is no
    better).
  - **Tags settled to the script** (reliability-3; `generator/script-tags.ts`,
    `settleScriptTags`, pure): before the last attempt's check (`generatorCheck` with `final`,
    `settleBeatTags`) and whenever an answer becomes a board (`answerBoard`: a no-op on an answer
    that passed), a tag that is not one of the beat's script tags as written is fixed by code: one
    that nearly is (`nearTag`: case, punctuation, plurals, one small word more or less, never a
    negation) is snapped to the script's text; any other (a second copy included) is removed with
    the event targets and focus naming it. Exact matches are taken first. A script tag missing is
    still `script_text_missing`, so a final answer that failed on a tag of its own now passes or
    takes a layout fallback (runs 3 and 5 of reliability-3). Recorded on the beat step's output
    (`tagFixes`, `TagFixSchema`), the job output's `tagFixes`, a repair beat's `tagFixes`, a log
    line each and the step fallbacks `tag_snapped` / `tag_removed` (advisory; the eval report
    counts them). Tests: `script-tags.test.ts`, `check.test.ts`, `jobs/generate.test.ts`.
  - **Post-pass:** with every board in place, each beat drawn in this job is checked again
    (`generatorSceneCheck` with `crossBoard`: also `layerWarnings`, and what needs the next
    board); one that fails (on a code the one table repairs on: `static_beats`,
    `pattern_repeated_on_focus`, `draw_cut_short`, …) gets one retry with its issues as FEEDBACK (the
    user message's last section), in beat order, and then the later beats of its chain are re-checked against the new
    board and redrawn only when they fail (`redrawBrokenDependents`, the regenerate's path); a
    retry that still fails keeps its board. Then **icon drift** (P1C.12, `unifyIcons`; renderer
    `catalog/icon-drift.ts`, `iconDrift` / `withIconSwaps`, pure): one thing (the same
    normalised `title`, `label` or `caption` beside the icon, on loose elements; logo slots never)
    drawn with different asset ids on different beats takes the id used most across every
    board, the earliest beat's on a tie, in code and only on beats drawn in this job (a
    regenerate conforms to the rest); a request whose id the board no longer uses is dropped. The
    changed beats are checked again, and one whose swap leaves a new blocking issue is drawn
    again once, told the icon (a failed redraw keeps the swapped board). Each swap is in the job
    output's `iconSwaps` (`IconSwapRecordSchema`: beat, path, title, from, to, `redrawn`) and
    logged. Boards in parallel chains never see each other, so this is how one thing keeps one
    icon. Every issue left, soft ones included, goes into the job output's `warnings` for gate 3.
  - **Regenerate** (`beatId`, optional `feedback`): that beat is drawn again (always called),
    the others are `kept` from the pinned spec (which must have every board); each later beat of
    its chain is re-checked against the new board and redrawn (`revalidate`) only when it fails.
  - The summary log line gives boards by outcome, calls, cost and cache hits against input
    tokens. `jobs/generate.test.ts` replays hand-written boards (`rateLimiterBoards()` in
    `generator/testing.ts`) through a transport that imitates the provider's prefix cache.
- **Fixture scripts:** `generator:timing [--topic]` synthesises the topic's recorded script with
  Kokoro into the committed `agents/generator/fixtures/<topic>/timing.json` (`TimingFixtureSchema`;
  `withFixtureTiming` places it like the TTS job, and refuses a script whose narration changed).
  `generator:fixture [--topic] [--level] [--beat <id>] [--record [--max-repairs <n>]]` runs ingest
  and the recorded Researcher, Director and Scriptwriter, saves plan + script + fixture timing
  as spec v1, then the `generate` job live (with `--beat`, only that beat and its chain; the rest
  replay the Generator recording) in `<DATA_DIR>/generator/fixture/<topic>/`, and prints each
  beat's attempts with issue codes (`llm_calls.error` lists them: `invalidOutputError`), usage
  and cache hits, the post-pass, assets and every board with its words. `--record` writes the
  keyed recording only when the job finished within `--max-repairs` per beat.
  `jobs/generate.test.ts` replays both topics' recordings (P1C.7's acceptance: every recorded
  call used, no retry, nothing for gate 3).
- **`draft:fixture [--topic] [--live] [--live-curate] [--timeout <sec>]`** (needs
  `pnpm tts:setup`): the whole pipeline to a draft through the real job handlers, in
  `<DATA_DIR>/draft/fixture/<topic>/` (rebuilt each run; the Kokoro cache stays in the main
  data dir): the recorded chain, spec v1, `tts`, `generate` (replayed; `--live` calls the
  model), `tts` again (landing holds), `curate` (replayed review only; `--live-curate`: the
  review and its repair loop live on their own client, the Scriptwriter and Generator repairs
  included, with Kokoro), then `render_draft` and `render_stills` of the curation's final
  version. Prints each stage's time, the curation (blocking set, each round's requests, every
  repaired beat's script and board outcome with its narration before and after, what was put
  back, why it stopped, gate 3's badges, cost) and the run's warning logs, and writes
  `contact-sheet.png` (one still per beat, `scripts/contact-sheet.ts`). Nothing is recorded.

### Curator (P1C.8; job `jobs/curate.ts`, its repair loop and `repairBeats`)

- **`curatorCodeChecks(spec, ctx)`** (`renderer/src/catalog/curator-checks.ts`, pure, exported
  through `catalog` so gate saves can run it): every code check on a finished spec (the re-timed
  spec after the Generator, or a gate edit), each finding a `CodeIssue` (shared
  `curator/issue.ts`): the `SpecError` plus `severity` (`blocking` | `advisory`) and `owner`
  (`scriptwriter` | `generator` | `director` | `researcher`; only the first two are ever
  auto-repaired, `REPAIRABLE_OWNERS`). A part's spec is checked as that part (`meta.part`, passed
  as the Director checks' `part`): `ending_kind` only on the last part, `cliffhanger_missing` and
  `recap_missing` on its own edges (advisory), no `no_failure_or_alternative` (the parent's plan
  had it); the review's VIDEO section says how the part opens and ends (`partLine`).
  `ctx` (`CuratorCheckContext`): theme, notes, topic title,
  series name and label, handle, resolved `settings.video`, `lengthOverrideSec`, pauses, recent
  usage (`directorMemory`: combos, patterns), source names and sources.
- **What runs:** validation errors (always blocking; then nothing else runs) and warnings
  (`withRegistryChecks`); `specLayoutWarnings` with the chain-level `text_too_small` replaced by
  `text_too_small_on_screen`; HUD text and subtitles; `beatCheckWarnings`,
  `screenTextWarnings` (with notes) and `layerWarnings`; `colourWarnings`;
  `sourceMissingOnScreenWarnings`; `patternVarietyWarnings`; `directorPlanProblems` on
  `planOfSpec(spec)` (shared: the spec as a one-video plan) less what only a plan has (planned
  length, parts: `PLAN_ONLY_CODES`); `scriptProblems`, less the word budgets once the spec is
  timed; then `timedLengthProblems`, `hookNumberRepeats` and `readabilityProblems` (shared
  `curator/`). De-duplicated by path and code.
- **Severity and owner:** each finding's severity is the one table's (`laterGateSeverity`, see
  "VideoSpec"): its `gate` column, so a script rule the Scriptwriter must meet also blocks G3;
  a plan rule on the plan is advisory (G2 decided it), the plan's accuracy and originality
  codes block (a Director-owned one goes to the gate, `nothing_repairable`); board craft the
  Generator repairs on is advisory here, validity codes block. The owner follows the path
  (`ownerOfPath`: `$.scenes` Generator, `$.script` and `$.timing` Scriptwriter, the rest Director).
- **New checks:**
  - **Length after TTS** (`timedLengthProblems`, timed specs only): a beat's scene span (narration,
    gap, landing; the last beat without the end tail) over `BEAT_OVER_TARGET_RATIO` (1.25) × its
    `targetSec` is `beat_over_target` (with words to cut at its measured rate); the beats over
    `VIDEO_OVER_TARGET_RATIO` (1.1) × the target (or the run's fixed length) are
    `video_over_target`; the whole video outside `settings.video`'s range is
    `video_out_of_range` (not with a fixed length).
  - **`hook_number_repeated`**: a later beat's narration says a `hookNumberIds` value (everyday
    one to three aside), unless it cites another research number with that value.
  - **`readability_low`**: Flesch reading ease (`text/readability.ts`, vowel-group syllables)
    below `READABILITY_THRESHOLDS` (beginner 60, intermediate 50, none for experts). Neither
    recorded topic goes below 60; jargon in short words scores well, so the review judges level.
  - **Colour** (`colourWarnings`): `focus_colour_off_focus` (an element a beat adds in the focus
    colour that is dimmed the whole beat; one pinned to a reported host is left out) and
    `ok_element_rejected` (a whole-element `reject` on an element drawn `ok`).
  - **`source_missing_on_screen`**: a beat with no `source` whose own board text (not the
    script's items) shows a research number; exempt: `exampleNumbers` beats (the stamp) and
    values an earlier beat of the board cited or said.
  - **`pattern_recently_used`**: past `MAX_RECENT_PATTERN_REUSE` (1), a pattern drawn in this
    video that a recent video used.
  - **`term_shown_late`** (`catalog/term-checks.ts`): a beat's `newTerms` term spoken before the
    board element whose text names it enters (Generator, at the element; entering on the term's
    own words is in time; an element left by an earlier beat or there from the start is shown; a
    pinned one comes with its host), or with nothing on the board naming it (Scriptwriter, at
    `tags`). A concept headline "X = plain meaning" naming the term before its "=" shows it from
    its anchor (by default just after the beat starts). Blocking at beginner, advisory otherwise
    (`LEVEL_CHECK_CODES`, `gateSeverity`).
  - **Text size after the camera** (`layout/on-screen-text.ts`, option B): on a chain the layout
    finds `text_too_small`, each beat is measured at board scale × the smallest zoom it holds
    (start framing and `focus` reframings; semantic-zoom pushes left out). The camera only
    zooms in (≥ 1), so this clears beats, never adds any: `text_too_small_on_screen` marks the
    beats still below `MIN_TEXT_PX`. The Generator still checks before the camera.
- **Tests:** seeded faults per check (shared `curator/curator.test.ts`, renderer
  `on-screen-text.test.ts`, `colour-checks.test.ts`, `screen-checks.test.ts`,
  `curator-checks.test.ts`) and the recorded topics (`agents/curator/code-checks.test.ts`, on
  `fixtureGeneratedSpec(topic)`: recorded plan, script and boards with the committed timing).
  The rate limiter raises only `beat_over_target` on beat1 (135%) and beat7 (127%); the
  tokenizer `focus_colour_off_focus` on b5 and b6 and `video_over_target` (112%).
- **The review's input** (`agents/curator/input.ts`, `curatorUserMessage`; the model is text-only):
  NOTES (no chunk ids, no hooks), VIDEO (title, level, lengths, hook and its numbers, running
  example, planted question, rejected alternative, devices, terms with their beats), the
  video-level CODE FINDINGS, then one section per beat: intent and plan, planned vs measured
  length and reading ease, narration, on-screen script text, the research it cites, NUMBERS
  (each number said or shown, screen text whole, with every `num-*` that has its value or "a
  date the notes give": a shared value is not a shared meaning), the BOARD and the beat's code
  findings. A second round adds `· CHANGED` to beat headers and ends with PREVIOUS ISSUES
  (`issue-<n>`) and CHANGED BEATS. Notes first, so a second round reuses the cached prefix.
  Snapshots: `agents/curator/__snapshots__/<topic>.message.txt` (review their diff).
- **Board descriptions** (`describeBoard`, renderer `catalog/board-description.ts`, pure, generic
  over the registries): what earlier beats of the board left on screen, then what this beat adds;
  each item with its screen texts and drawn numbers by prop path (`schema-leaves.ts`), colours,
  icons, refs (pins with their side, connector ends, each named by its target's first text,
  else its asset: `pin.to icon-disk (icon disk, top)`; a bracket's `parts` with where its brace
  is drawn: `only parts p1, p2, p3, brace drawn above them`, or across the whole element), a
  pattern's anchors and inner elements,
  this beat's events with the narration word each happens on (index and word as written), and
  its state as the beat ends; the focus over the beat. `reviewBeatTexts` gives the quote checks
  the same texts (narration, headline, tags, stat card values and labels, source line, each
  element's texts and values), so anything the message shows can be quoted.
- **Two passes** (curator@v4): the same system prompt and the same user message up to its last
  sections, `PASS <pass>` and its output shape, so the second call reuses the cached prefix.
  PASS claims (`ClaimsPassSchema`: `claims` and `issues` of `PASS_CATEGORIES.claims`,
  `unsupported_claim` and `number_wrong_meaning`) lists every narration sentence of every beat and
  every value a beat's new elements draw, one entry each with the label it is read with
  (`drawnValues`: a counter's start and end are two; zero and source lines left out; the
  message lists them under DRAWN VALUES), each `supported` with the ids that state it and
  `restates` (the claim's subject and verb next to the fact's, so a reversal shows), `no_claim`,
  or `issue` with an issue quoting it;
  PASS story (`StoryPassSchema`: `issues` of the other categories, `previous` in a second round;
  `label_on_wrong_element`, the Generator's, blocking: a tag or callout pinned to an element its
  words do not describe, with two `label` evidence items on different elements, the tag's and its
  host's, an icon's asset name quotable as its label: `CategoryRule.distinctLabels`).
  `reviewPassProblems` (shared `curator/claims-checks.ts`) is each pass's check:
  `curatorIssueProblems`, `category_not_in_pass`, and for claims `claim_missing` /
  `value_claim_missing` (coverage: a repair turn), `quote_not_found` on a claim or its label,
  `claim_restatement_missing`, `claim_ids_missing`, `unknown_research_id`,
  `claim_issue_missing` and `claim_drops_condition` (shared `curator/conditions.ts`: a supported
  narration claim citing a number whose context holds it only under a condition, a clause from
  when / whenever / if / unless / using / without ("when using pipelining"; not "with" or
  "under", which name parties and scopes), when neither the sentence nor `restates.claim` names
  one of its key words by stem **or states one of the values it states**: a narration in other
  words passes once the restatement names it. A condition is written in words, in numbers or in
  both: key-word stems under `MIN_KEY_STEM_LETTERS` (3) are dropped, since one or two letters name
  a quantity in a context ("when n ≈ 2^20 ≈ 10^6") and state no condition, and its values are read
  instead (`statedNumbers`: `numberMentions` plus a bare scale word, "million items", which that
  reader leaves out everywhere else, `bareScaleValue`). A clause left with neither key words nor
  numbers requires nothing and is no condition. Run #5's `num-1` was numbers only, so before this
  the only text that satisfied it held a standalone "n" and its stat card cycled through two
  repair rounds and two hand edits with a label already saying "million items").
  What the last, soft attempt leaves is a blocking code issue `claim_drops_condition` on the
  beat's narration for the Scriptwriter (`claimConditionIssues`, from the audit standing on the
  version, added to the code findings by the curate job). The story task names the Director as
  `missing_trade_off`'s owner.
- **Scoped rounds** (a second round, the repair loop's or a gate-scoped curate's, with the
  earlier audit carried: `CuratorRound.previousClaims`): both passes see only the changed beats
  plus, when one of them is the planted question's beat or its payoff, the other one as context
  (`roundBeatIds`), then OTHER BEATS (the rest's narration); PASS claims lists only the changed
  beats (`roundCoverage`, `ReviewCheckContext.coverage`) and the audit standing is the round's
  entries over the carried ones (`mergeClaims`); PASS story reports only on the changed beats
  (`scopedStoryTask`). A board-only round (every changed beat kept its script,
  `boardOnlyChange`) audits only the changed beats' drawn values (no call when they draw none,
  `hasDrawnValues`); the story pass runs as in any scoped round.
- **The review's output** (shared `curator/review.ts`): each pass's issues and, in a second
  round, `previous` statuses. Each issue: beat,
  category (`REVIEW_CATEGORIES`), severity, owner, `fields` (`FIX_FIELDS`, each owned by one agent:
  `FIELD_OWNERS`), evidence (narration, headline, tag, stat card or source quotes; a label quote
  with its `elementId`; a fact or number id; a note quote), problem and fix. `CATEGORY_RULES` give
  each category its owners, its severity cap per level and the evidence it needs;
  `capSeverity` lowers a severity past the cap (clarity blocks only at beginner).
- **Verification** (`curatorIssueProblems`, shared `curator/review-checks.ts`, pure, takes any
  JSON; the review's `callJson` check): `unknown_beat`, `quote_not_found` (quotes match
  case-insensitively with typographic quotes and dashes made plain, end punctuation ignored, and
  "..." for words left out, pieces in order), `unknown_element`, `unknown_research_id`,
  `evidence_missing`, `number_not_in_quote` (a `number_wrong_meaning` issue must quote text that
  states its number's value), `owner_not_allowed`, `field_not_owned`, and in a second round
  `previous_status_missing` / `unknown_previous_issue`.

- **`curate` job** (`jobs/curate.ts`, payload `{ specVersionId, repair, scope? }`; `scope:
{ sinceSpecVersionId, badgeOnlyBeatIds? }` (after a gate's one-beat regenerate): the first
  review is a second round scoped to the beats whose script or board differ from that version
  (`changedBeats`) against the issues and claim audit of the curation that ended on it, the
  others carry over, every beat carrying a repairable **blocking** finding is repaired (the
  simple-review plan, step 1: a finding carried from an earlier curation is still repairable, and
  discarding it reported `nothing_repairable` when the truth was that nothing _in scope_ was),
  while the advisory round-1 guardrails stay inside the scope (`RepairRoundOptions.advisoryBeats`,
  so no beat nobody touched is reworded for one), never a `badgeOnlyBeatIds` beat (the beat
  the person regenerated: its findings are badges, blocking ones still block auto-approve, even
  when the scope cannot apply), and the report records `scope`; the re-timed spec
  after the Generator; `repair` defaults to true): the code checks on the pinned version (context from the run: the plan's research
  step's notes and sources, series and handle, resolved video settings and pauses,
  `directorMemory` usage, the DB's approved assets), then the two review passes
  (`agents/curator/review.ts`, `reviewSpec`; check `passCheck`, soft on the last attempt), then
  `settleReview` per pass: unverified issues are dropped (`why: unverified`, with the reasons),
  so are issues that repeat a code finding on the same beat (`repeats_code_finding`:
  `hook_retold` over `hook_number_repeated`, `term_before_shown` over `term_shown_late`), and
  severities are capped. A spec that fails validation gets its
  errors and no review. One `run_steps` row per job (stage `curate`):
  `curate/input-<step>.json` (`CurateInputSchema`) and `curate/report-<step>.json`
  (`CuratorReportSchema`: the code issues and review issues standing on the final version, with
  dropped, capped, calls per pass and usage summed over every review and the last review's
  claim audit and coverage; the input version and `final` (the version the loop ended on),
  `rounds`, `stop`, `badges`, `blocking` and `cost` (review, repairs, total)).
  `latestCuration` (`#core/services/curation.ts`) is gate 3's read: `blocking` keeps the gate
  from auto-approving, `badges` (`GateBadgeSchema`: beat or null, `code` | `review`, code or
  category, severity, owner, message, `needsPlanChange`; a review badge's optional `evidence`
  and `fix`, filled when the gate is read from the report's review issue with the same beat,
  category and line, `withReviewDetail`, shared `curator/badge-detail.ts`: `reviewBadgeMessage`
  writes the line, `badgeProblem` takes the fix back off it) are what is left on each beat.
- **Repair loop** (in the job; pure parts in `agents/curator/loop.ts`): at most
  `MAX_REPAIR_ROUNDS` (2) rounds, each: `repairRequests` (one request per beat and owner from
  every blocking issue the Scriptwriter or the Generator owns on a beat: a code issue's fields
  from its path, `board` for the Generator; a review issue's own fields, its quotes kept, and in
  round 1 the advisory review issues whose category is repaired anyway (`repairsWhenAdvisory`:
  `above_level`, the simpler-beginner plan step b) with its `fixNote` appended
  (`categoryFixNote`, `ABOVE_LEVEL_FIX_NOTE`: how to pay for the gloss, since a gloss costs
  words; the severity is untouched, so it stays advisory at the gates), and the advisory code
  findings whose code is in `ADVISORY_ROUND_1_REPAIRS` (`curator/repair.ts`, the code side of the
  same rule: `tag_not_spoken` → `['tags', 'narration']`, the simpler-beginner plan step e; the
  check's own message carries the fix); a Generator review issue whose `label` evidence names an
  element an earlier beat of its `continuesPrevious` chain declared is filed on that beat instead
  (`chainBlame`, loop.ts, over renderer `sceneChain`: the latest declaring beat of the chain, a
  pattern's inner element counted on its instance; the simple-review plan, step 1 — a missing
  `exit` on beat 1 of a chain reads as a contradiction on beat 2, and asking beat 2 to fix beat
  1's board cannot work) →
  `repairBeats` → the code checks on the repaired version → a scoped review (second round:
  `previous` = the standing issues numbered `issue-<n>`, `changedBeatIds` = beats whose script
  was revised or board not kept) merged by `mergeRoundReview` (issues on unchanged beats carry
  over; on changed beats the new ones, plus an earlier one marked `not_fixed` and not filed
  again) → keep-best (`jobs/keep-best.ts`, `keepBest`; reliability-2 fix C): a changed beat
  with more blocking issues than before (`blockingPerBeat`) is put back and keeps its earlier
  issues. A new blocking cross-beat script finding (shared `CROSS_BEAT_SCRIPT_CODES`:
  `topic_not_defined`, `new_term_*`) on a beat the round did not revise counts on the revised
  beat whose earlier script, put back alone, clears it (`crossBeatBlame`, loop.ts, over
  renderer `curatorScriptProblems`). Only the worse beats go back (`restoreBeats`,
  `restoredBeatIds`, repair-beats.ts: script and board from the better version, re-timed,
  saved), so a continuing beat keeps its parent's new board; a beat whose put-back leaves a
  board broken (a validation error or validity code the current spec lacks, on estimated
  timing: an element the other board renamed) goes back with its whole board chain. A round is
  judged by `blockingKeys` (`<beat>:<code or category>`). Stops
  (`CURATE_STOPS`): `clean` (nothing blocking), `nothing_repairable` (only the Director's,
  the Researcher's or beat-less issues block: they go to the gate unrepaired, badged
  `needsPlanChange`), `no_progress` (a round leaves the same blocking set, or one whose every beat came back
  `kept`: `changedNothing`, no second review, `clean` when nothing blocks), `max_rounds`,
  `repair_failed` (an agent's `LlmOutputInvalidError`: issues to the gate), `repair_off`
  (payload `repair: false`; `curator:fixture` and the recorded replays use it) and
  `invalid_spec` (validation errors: no review). Tests: `jobs/curate-loop.test.ts` (seeded
  hook number fixed in one round by a remap; a Director issue to the gate; oscillation stops
  at `max_rounds`; keep-best then `no_progress`), with `uniformTts` (0.3 s a word);
  `jobs/keep-best.test.ts` (reliability-2 run 4's saved round, `jobs/fixtures/reliability-2/`:
  b2's revision dropped the main term and `topic_not_defined` stood on b1, which put b1-b3 back;
  now blamed on b2, nothing goes back and b2's and b3's fixes stay; b5 back alone on b4's new
  board; b2 widened to b1-b3 when b1's new board renamed what it points at; the revise check
  on b2's saved answer).
- **Fixture eval** (`agents/curator/fixtures.ts`): per topic `TOPIC_EXPECTATIONS` (must-find,
  may-find, must-not-flag with optional `allowedOwners`), matched by beat, category and evidence
  (an element id or a quote); `CURATOR_SEEDS`, one planted fault per review category
  (`visual_distracts` aside), each a pure edit of the recorded spec (narration edits keep the
  board's word anchors on their words and drop the timing layer). The studio script
  `curator:fixture [--topic] [--seeded <id>] [--replay] [--record] [--timeout <sec>]` runs the
  review (live, or `--replay`; `--timeout` raises `llm.requestTimeoutSec` for that run: the
  passes' reasoning can pass the default when the provider is slow) in `<DATA_DIR>/curator/fixture/<topic>[-<seed>]/` and prints the attempts, code findings, every issue with its evidence and fix, what was dropped,
  usage and the eval; `--record` writes `curator.json` and `eval.json` to
  `agents/curator/fixtures/<topic>/responses/` (a seed: `.../<topic>/seeds/<id>/`).
  `jobs/curate.test.ts` replays every recording and expects its recorded eval.

- **Repairs** (`repair/repair-beats.ts`, `repairBeats(deps, { runId, specVersionId, requests })`;
  the Curator's repair loop and a gate's "regenerate beat N" use it): each `RepairRequest`
  (shared `curator/repair.ts`: beat, owner `scriptwriter` | `generator`, allowed `fields`,
  issues) goes to its agent. In order: (1) each Scriptwriter request in beat mode
  (`agents/scriptwriter/revise.ts`: the script job's system prompt, the run input with the whole
  current script, REVISE beat X and a FEEDBACK section with the issues, allowed fields, word
  budget and measured length; the answer is the script schema with one beat; `reviseCheck`
  splices it and keeps the beat's Scriptwriter issues plus `repair_scope`, a field outside the
  request changed, and the cross-beat script rules (`CROSS_BEAT_SCRIPT_CODES`) it newly breaks
  on another beat, reported on its narration naming that beat; `spliceRevision` takes only the allowed fields; `REVISE_VISUAL_RULE`, design
  doc rev 225: a note only about what is drawn keeps the narration as it is, and narration never
  describes the screen); (2) every beat synthesised
  (`timing/narrate.ts`, shared with the `tts` job: unchanged beats are cache hits); (3) each
  changed narration's board remapped (`remapAnchors`, shared `spec/remap-anchors.ts`: LCS over
  `narrationWords`, word and `word_text` anchors moved, beat edges kept; a lost anchored word
  means the board is drawn again); (4) boards on an interim spec (remapped boards, placeholders
  where anchors were lost, timed without their holds): a beat whose revision changed only its
  tags has them rewritten on the board by code, with no call (`remapScriptTags`, shared
  `spec/remap-tags.ts`: each `tag` element's `props.text` replaced where the board's tags match
  the beat's old script tags one for one, the host, pin, zone, events and focus untouched;
  `board: 'remapped'`, logged — a tags-only fix used to cost a redraw through
  `script_text_missing`, and the layout still runs, so a reworded tag that no longer fits is
  caught and redrawn as usual); then a lost anchor or a Generator request (its
  issues are the feedback) is redrawn through the regenerate path; a remapped board (or one whose
  script changed around it) that gains an issue the Generator repairs on that it did not have before (one it
  does not, `key_element_too_small` or `unknown_asset`, only goes to the gate) is redrawn once with those issues as feedback, and kept as it was if the Generator cannot clear
  them (the Curator's code checks then badge them for gate 3); both through the regenerate path (`redrawBeat`, exported from `jobs/generate.ts` with `redrawDependents`,
  `beatBoardIssues`, `generatorStepContext`, `assetRegistries`), then the later beats of its
  board (and a following semantic zoom) that no longer pass; (5) re-timed with the final boards
  and saved as one version. Beats not named keep their script and board byte for byte.
  **A redraw never fails the repair** (reliability-2 fix A): layout fallbacks apply as in the
  `generate` job (a split board stays split, see "Layout fallbacks"); a redraw that ends in
  `kept_best` replaces the board only when it leaves fewer blocking issues than that board had
  (`keptBestIsBetter`, as the post-pass's `betterThan`; a lost-anchor beat's placeholder is
  compared as the board it replaced, `redrawBeat`'s `earlier`), else it is kept as failed; and
  a redraw still invalid after its repairs keeps the board it had (`redrawBeat` /
  `redrawDependents` return
  `Redrawn`: drawn, `fallbacks`, `failed`; the beat's later beats are not redrawn); a beat whose
  new words lost its board's anchors keeps its board and its narration revision is put back
  (`putBack`, re-synthesised from cache). So the round's other fixes are saved; an agent's
  `LlmOutputInvalidError` (`repair_failed`) now comes only from the Scriptwriter.
  **A repair never saves a broken video** (`soundBoards`, after every redraw, before the
  re-timing): a redrawn board that leaves the spec invalid where the version the repair started
  from was sound — a later beat of its own board naming an element the redraw renamed or dropped
  (run #5's `unknown_element`), or any other validity issue (`newValidityIssues`:
  errors and `VALIDITY_CHECK_CODES`, on estimated timing, as keep-best's `brokenBoards` reads
  them) — is put back as it was (`board: 'kept'` with `redrawFailed` naming the beats it broke,
  so the finding stays on the beat for the gate and the `board_kept_earlier` fallback is
  recorded), the rest of the round still saved. Redrawn boards only (a remapped board is the one
  that fits the new words); a beat put back whose narration also changed goes back with its
  words (`putBack`). Boards go back until the spec is sound, those on a broken board first and
  every remaining redraw when no board is named, so it ends at worst on the boards the repair
  started from. The last guard: a `timedSpec` that still throws saves nothing and returns every
  request `unchanged` with the reason (`failedRequestOutcomes`, a `warn` log line), so a repair's
  validation error never fails its run. Tests: `repair-beats.test.ts` ("a redraw the later beats
  of its board build on": the KEEP list in the prompt, and beat3's board kept when beat4 cannot
  be redrawn), `kept-ids.test.ts`.
- **Repair steps** (stage `repair`, `repair/steps.ts`): one row for the repair
  (`repair/input-<step>.json`, `RepairInputSchema`; `output-<step>.json`, `RepairOutputSchema`:
  per beat `script` kept | revised, `board` kept | remapped | redrawn, the narration before and
  after, the anchored words lost, the layout `fallback` a redraw took, `redrawFailed` (why the
  board was kept; a request on it is `unchanged` with that reason); the saved version; usage; the
  Curator's round report carries it) and its step fallbacks (`board_split`, `board_kept_best`,
  `board_kept_earlier` at `$.scenes[i]`) and one per beat and kind (`script`,
  `narrate`, `remap`: `repair/<beat>/<kind>-input|output-<step>.json`) whose input carries an
  input hash; a finished step with the same hash is reused, and the Generator's beat steps are
  reused by theirs (a repair's salt hashes its requests), so a resumed repair pays only for what
  it had not finished and a repeated one saves nothing new.
- **`repair:fixture [--topic] [--beat] [--code] [--timeout]`** (needs `pnpm tts:setup`): one live
  repair on a fixture topic's finished spec (the first `--code` finding, default
  `beat_over_target`, as a Scriptwriter narration request), with real Kokoro; prints the
  narration and measured length before and after, the board outcome, the code checks left and
  the cost. Nothing is recorded. Tests: `repair/repair-beats.test.ts` (dry run, `fixtureTts`:
  the timing fixture's words for known narration, 0.4 s a word for new text) and
  `repair/redraw-fallbacks.test.ts` (reliability-2 run 3's saved round, `fixtures/reliability-2/`,
  trimmed: as saved, b5 redrawn and b6 redrawn on its own board in one version; b5's answer
  never valid, its board kept and the rest saved; b6 crowded: its `kept_best` no better than its
  split board, which stays; with b6's board made worse, b6 redrawn after b5 takes `kept_best`).

### Memory (P1C.10: usage and topic history, style rules)

- **Usage history** (`usage_history`, kinds `USAGE_KINDS`): `render_final` records what the
  exported spec used (`usageOfSpec`, renderer `catalog/usage.ts`, pure: devices, each new
  board's layout mode, each beat's `<device>/<layout>` as the Director's combo check reads it,
  drawn patterns, primitives placed directly, metaphor world, topic class, `hook`, `ending`,
  `pattern_sequence`), plus `reference` rows for the reference videos its Director was shown
  (`referenceUsage`, from the plan step's input, P1C.11) in the transaction of its exports row (`recordExport({ usage })`, which
  replaces the run's rows: a re-export refreshes them). Only a run with a finished `direct` step
  records usage, so a scratch `studio render` run never becomes a video. Each part records its
  own at its export; the parent records nothing.
- **Structure** (shared `memory/fingerprint.ts`): `hookKey` is `<hook.kind>/<device>` of the
  first beat after any recap; `mainPatternSequence` the first `MAIN_SEQUENCE_PATTERNS` (3)
  distinct patterns in order, `a>b>c`, none under 2. A plan's comes from `suggestedPatternIds`
  (`planFingerprint`, one per part), an export's from what its boards draw.
- **Video window** (`#core/services/usage-history.ts`): `exportedVideos` groups exports by
  `videoKey` (`parent_run_id ?? id`: a multi-part video is one video), newest export first,
  only runs with usage rows, without the asking run's own video (itself, its parent and sibling
  parts). `directorMemory` / `recentUsage` read the last `RECENT_VIDEOS` (5): values per kind
  and `structures` (per video: title, hooks, sequences). The curate step input records what its
  variety checks read (`CurateInput.recent`).
- **Repeats:** combo reuse past `MAX_RECENT_COMBO_REUSE` blocks; `structure_repeated` (same
  hook and sequence as any recent video) blocks; `hook_repeated` (the previous video's hook,
  either series) is advisory; endings are recorded, never compared (the house ending repeats).
  At G3 they are advisory (plan rules: G2 decided them; owner director). `splitPlanIssues`
  (`#core/checks/plan.ts`) gives the beat sheet's `blocking` and `warnings`.
- **Topic history** (`#core/services/topic-history.ts`, shared `memory/topic-similarity.ts`):
  `topicSimilarity` on titles only (stemmed content words: the highest of Jaccard,
  containment when the shorter title has 2+ words, character-trigram Dice); at or above
  `TOPIC_SIMILARITY_WARN` (0.6) an exported topic (its newest export) or one still in progress
  is a `TopicMatch` (at most 3, closest first, exported ones first on a tie). `startRun` returns
  them as `warnings` (`POST /api/runs`: `CreateRunResponseSchema`; the CLI prints them) and logs
  each as a `warn` event; the Director's input records them (`memory.similarTopics`, also in
  its user message) and G2 shows them as `topic_similar`. Never blocking.
- **Usage API:** `GET /api/memory/usage?videos=N` (`UsageSummarySchema`, default 10, at most
  50: each video's hooks, endings and sequences, and per kind how many videos used each
  value), `pnpm studio usage [--videos N]` and the Memory page (U10, see "Web app").
  `RECENT_VIDEOS` lives in shared (`memory/fingerprint.ts`) so the page can mark that window.
- **Tests:** `acceptance/memory.test.ts` (each test drives at most one pipeline: the tokenizer
  to its export records its usage; the rate limiter (`Harness.useTopic`, with the Researcher's
  recorded citations moved to the new source ids) after a seeded export of the tokenizer's
  recorded video, so its Director and Curator read that usage; a tokenizer run after that export
  is warned about; G2 with a seeded previous hook (warning, auto-approves) and a seeded
  structure (an edit adding a pattern blocks)), `director-memory.test.ts`,
  `usage-history.test.ts`, `topic-history.test.ts`, renderer `usage.test.ts`, shared
  `memory/*.test.ts` and the Director's history checks.
- **Style rules** (`memory_rules`; `#core/services/style-rules.ts`, shared `memory/rules.ts`):
  scopes `director`, `scriptwriter`, `generator`, `curator`, `all` (the three writers, never
  the Curator: `agentsReached`, `scopesReaching`). `activeStyleRules(db, agent)` gives an agent
  its active rules, oldest first. Statuses: `proposed` → `active` (accept, optionally with an
  edited text or scope) or `rejected`; `active` ↔ `inactive`; a rejected rule is not edited;
  a wrong move is a `ConflictError`. At most `MAX_RULES_PER_AGENT` (12) active rules reach an
  agent (409 past it, naming the agent); a rule is one line of at most `MAX_RULE_CHARS` (160,
  `RuleTextSchema`). A proposal keeps its `note`, the Analyst's `reason` and its source run,
  gate and event (`source_event_id`, set null when the run goes). Code checks never read rules.
- **In prompts:** `styleRulesSection` (`agents/sections.ts`, `STYLE_RULES_HEADING`: the
  reviewer's standing preferences; a rule above wins over them) is last in the system message,
  after the catalogue, so the cached prefix holds and a new rule only appends (the Generator's
  prefix test checks it with rules). Each job reads the rules once and records them in its step
  input: Director (`memory.styleRules`), Scriptwriter, Generator, Curator
  (`CurateInput.styleRules`, both passes), a repair (`RepairInput.styleRules`: its Scriptwriter
  and Generator). `__snapshots__/scriptwriter.with-rule.prompt.txt` shows where one sits.
- **Proposals** (opt-in per note; `#core/services/rule-proposals.ts`): a decision with
  `proposeRule` (or `POST /api/memory/rules/propose { eventId }` later, 202) queues a
  `propose_rule` job for its event (`requestRuleProposal`: a gate decision with a note, else
  `InvalidProposalError` 400; one rule or queued job per event, else 409). The job has no run
  (`run_id` null, `failsRun: false`): no video's cost or cap, a cancel or pause never touches
  it. `jobs/propose-rule.ts`: the Analyst (`analyst.v2`, `ROLE_OUTPUT_SCHEMAS.analyst` =
  `AnalystOutputSchema`: a `rule` (text, scope, why) or `noRule` (`one_off`, `duplicate`,
  `unsafe`, `unclear`); the closed scope list `ruleScopesSection()` in the catalogue slot)
  reads `analystUserMessage` (`agents/analyst/input.ts`; `context.ts` reads it from the run:
  topic, gate, decision, note, an edit's changes as `editDiff` leaves (spec timing left out),
  the beat a regenerate names with its board as the Curator describes it, the rules there are)
  and is checked by `analystProblems` (`rule_too_long` past `MAX_RULE_WORDS` (20),
  `rule_multi_sentence`, `rule_names_video`: a beat id, a research id or the topic title;
  `rule_and_no_rule`, `no_rule_reason_missing`, `unknown_rule`). `settleProposal` turns a
  word-for-word repeat of a rule into `duplicate`. A rule is stored `proposed`; no rule is a
  `No rule (<reason>): …` log line on the job. A rerun finds the rule and calls nothing.
- **Rules API:** `GET /api/memory/rules?status&scope`, `POST /api/memory/rules` (by hand,
  active), `PATCH /api/memory/rules/:id` (`{ action?, text?, scope? }`), `DELETE` (204).
- **Analyst fixture:** `analyst:fixture [--replay] [--record]` runs `FIXTURE_NOTES`
  (`agents/analyst/testing.ts`: five invented notes on the rate limiter's recorded plan and
  spec, each as its decision event) through the job, live, in order, and prints each outcome
  against the expected one; `--record` writes `agents/analyst/fixtures/responses/analyst.json`.
- **Tests (rules):** `acceptance/memory-rules.test.ts` (decision events for an edit and a
  reject, a proposal from `proposeRule` and later from the API with its refusals; a reject
  note proposed, accepted and in the next run's Scriptwriter prompt, not its Director's, with
  the snapshot; every scope against every agent's prompts in a full run, curate and repair
  inputs included), `jobs/propose-rule.test.ts` (the recording, a repair, a duplicate, one
  proposal per event), `style-rules.test.ts`, the CLI (`cli.test.ts`: a terminal note to an
  active rule, then `rules`), shared `memory/*.test.ts`.

### Export metadata (P1D.9's deferred part; prompt `metadata.v1`)

- **What:** per export, 3 title options (one picked), a description ending in a "Sources:" line,
  and hashtags, for the person to edit and copy; nothing is uploaded. Shapes in shared
  `export-metadata/` (`ExportMetadataOutputSchema`, `EXPORT_METADATA_LIMITS`), DTOs in
  `api/exports.ts` (`ExportDto.metadata`).
- **The call** (`#worker/agents/metadata`: `input.ts` the user message, `context.ts` reads it
  from the run, `write.ts` `writeExportMetadata`): call role `metadata` on the Scriptwriter's
  model, costed on the run (the export's `cost_usd` is refreshed after it), the preamble and
  `metadata.v1` with the default video settings, `METADATA_REPAIRS` (1) repair. Input: the
  exported spec version's title, main term (`mainTerm` with the plan's research glossary), hook
  kind, ending, every beat's narration and headline, the run's sources (`runMetadataSources`: the
  run's pinned sources, a part's parent's, each title with its link for a `url` source), series,
  handle, level, the export's length. **It never throws:** a failed check after the repair, the
  provider, the cost cap (`RunBudgetReachedError`, so a done run is never paused) or an abort
  leaves the metadata `missing` with the reason (`missingReason`) and a `warn` log line.
- **Checks** (`exportMetadataProblems`, shared, pure, any JSON; the call's `check`, and warnings
  on a person's edit): `title_too_long` (over 60 characters), `hashtag_format` (`#` then
  lowercase letters and digits, a letter among them; `hashtagProblem` says why: a space,
  capitals, no `#`), `hashtag_count` (3 to 6), `number_not_in_narration` (each number in the
  titles and the description before its "Sources:" line, `numberMentions` by `numberKey`,
  everyday one to three free unless a unit follows), `sources_line_missing` and
  `source_missing` (every run source's title, and its link when it has one, on the "Sources:"
  line), `url_not_a_source` (any other link).
- **Storage** (`export_metadata`, migration 0012, one row per export; `#core/services/
export-metadata.ts`): status `generating` | `ready` | `edited` | `missing`, titles,
  `chosen_title`, description, hashtags, error, `spec_version_id`. Apart from `exports` because
  `recordExport` refreshes that row on a rerun; a rerun of the same spec version's final keeps a
  `ready` or `edited` row (`metadataNeeded`; "Metadata kept" log line) and writes `missing` or a
  new version's again. `exports.description` and `exports.hashtags` predate it and stay null.
- **API** (`routes/exports.ts`): `GET /api/exports` carries each export's metadata (null for one
  from before, or a scratch render); `PUT /api/exports/:id/metadata`
  (`UpdateExportMetadataRequestSchema`: 3 titles, the picked index, description, hashtags) saves
  it `edited` and returns the checks as `warnings` (the save succeeds anyway); `POST
/api/exports/:id/metadata/regenerate` (202 `{ jobId }`, `requestMetadataRegenerate`) queues an
  `export_metadata` job on the export's run (`failsRun: false`; requeued after a shutdown's
  abort) and marks it `generating` in one transaction; 409 while a metadata job or the run's
  final is queued or running (`metadataJobActive`), and for a scratch render. The version comes
  from the metadata row, else the final's sidecar (`exportSpecVersionId`).
- **Fixtures:** `agents/metadata/fixtures/<topic>/responses/metadata.json`, hand-written dry-run
  answers with no numbers (they pass whatever the Curator round repaired), in
  `topicDryRunFixtures`, the orchestrator test's transport and the `Harness` (its `drop` and
  `Answers` take `metadata`). Tests: shared `export-metadata/checks.test.ts`,
  `acceptance/export-metadata.test.ts` (a dry-run export gets metadata on the Scriptwriter's
  model and the run's cost; an edit with warnings kept through a rerun of the same final; a
  regenerate, 409 while one is queued; a failing model: two calls, metadata `missing`, the export
  and its files intact), the CLI's `metadataLines`, the web's `lib/export-metadata.test.ts`,
  `ExportsView.test.ts` and `GateView.test.ts`.

### Reference library (P1C.11: records, seeding, API, CLI, Director retrieval, originality)

- **`ReferenceRecord`** (shared `reference/record.ts`): a reference video's structure only:
  `title` (the topic in generic words, never the original's title), `series`, `topicClass`
  (+ `secondaryTopicClass`), `format`, `lengthSec` (only when the breakdown states one), `hook`
  (`kind`, `device`, `shape`), `arc`, `videoDevices` (`WHOLE_VIDEO_DEVICES`: hero_metric,
  roadmap, question_chapters), `beats` (`role`, `summary`, devices, patterns, primitives,
  `layoutMode`, `continuesPrevious`), `metaphorWorld`, `chapters` (beat indexes), `pacing`,
  `unmapped` (`kind`, snake_case `name`, `description`, `closest` id, `buildable` yes | phase_2
  | no) and `namesToAvoid` (`AvoidName`: text + kind brand | person | title | example |
  phrase; read only by code, never by a model). Devices, layout modes, worlds and classes are
  enums; patterns and primitives are slugs checked against the registries. Code derives
  `referenceDevices` (first use, hook first), `referencePatterns`, `backlogItems` (buildable
  yes or phase_2).
- **Checks** (`referenceRecordProblems(value, ctx)`, shared `reference/checks.ts`, pure, any
  JSON; the analyst's `check` and a person's edit): `unknown_reference` (pattern, primitive,
  `closest`), `unmapped_is_registered` (`catalogueKey`: case, `-`/`_`, plural),
  `unmapped_is_built_in` (`RENDERER_BUILT_INS`, `reference/built-ins.ts`: what code draws
  itself, matched by whole-word name phrases), `unmapped_duplicate`, `whole_video_device_on_beat`,
  `hook_device_missing`, `chapter_beat_out_of_range`, `length_not_in_breakdown`
  (`statedDurations`, ±5 s), and on every structure text (`referenceTexts`): `quoted_wording`
  (a quoted span over `MAX_QUOTED_WORDS`, 3), `copied_wording` (`COPIED_RUN_WORDS`, 6, in a row
  from a span the breakdown quotes), `name_in_structure` (a `namesToAvoid` entry or a name the
  person gave), `proper_noun` (a capital mid-sentence, or an all-caps or inner-capital word at a
  sentence start, outside `GENERIC_TERMS`) and `digits_in_text` (digits glued to letters, "3D",
  are identifiers).
- **Rows and files:** `reference_videos` (0007: `slug` unique, `origin` seed | pasted, `status`
  pending | ready | failed, `error`, list fields copied from the record, `seed_hash`,
  `attachments`); `references/<slug>/breakdown.md`, `record.json`, `attachments/<hash>.<ext>`
  (`#core/data-files.ts`). Only `ready` rows are shown to the Director. A saved record is
  settled (`settleReferenceRecord`): a device a beat carries leaves `videoDevices`
  (`withoutBeatDevicesInVideoDevices`, shared), and a `title` name that is only its breakdown's
  own heading is dropped (`withoutHeadingTitle`: it names our breakdown, not the original), so a
  seed's saved record can differ from its committed file (`savedSeedRecord`, and
  `seededRecord` with the names file's names, in tests).
- **Backlog link:** `saveReferenceRecord` (`#core/services/references.ts`) writes the record,
  copies title, class and devices, and `syncReferenceBacklog` (`repositories/backlog.ts`): a
  `missing_primitive_requests` row per buildable unmapped name (`reference_video_id`, `run_id`
  null, description with "(phase 2)" and "(closest: x)"), an `open` row whose name left the
  record deleted, planned / built / rejected rows kept.
- **The Backlog** (Phase 1D U11, `#core/services/backlog.ts`; shapes `shared/api/backlog.ts`):
  `GET /api/backlog?status=` groups every request (runs' and references') by `backlogKey`
  (shared `domain/backlog.ts`: case, spaces and punctuation folded to `_`, then `catalogueKey`),
  each group with its names as written, its requesters (a run with its video, `parent_run_id ??
id`; a reference; `removed` when gone) and `requests`, `videos` (distinct videos of ours, a
  multi-part video once) and `references`; ranked (`compareGroups`) by status (open, planned,
  built, rejected), then videos + references, then requests, then key; with `counts` per status.
  A group's status is the one set on it (`openRequests`: requests that came after it).
  `PATCH /api/backlog/:id` (`setBacklogStatus`) sets the request's whole group in one
  transaction. Tests: `backlog.test.ts`, `acceptance/backlog.test.ts` (a pasted breakdown, the
  recorded analyst's answer, grouped with the seed's names and ranked first).
- **The Reference analyst** (role `reference`, flash; `reference.v1`; job `analyze_reference`,
  `jobs/analyze-reference.ts`, `run_id` null, `failsRun: false`, payload `{ referenceId,
namesToAvoid? }`): system message = preamble (default video settings), role prompt, the record
  schema, `directorCatalogueBlock()` and `builtInsSection()`; user message
  (`agents/reference/input.ts`) = the breakdown as one JSON string, then the names the person
  marked. Screenshots never reach it. Its names are merged into the record (`withNames`). No
  answer passing: the reference is `failed` with the issues. A reference no longer `pending` is
  left alone (at-least-once).
- **Seeds** (`#core/services/reference-seed.ts`, from `prepareDatabase`; `seedReferencesDir`
  option, tests use `noSeedReferences()`): `apps/studio/seed/references/<slug>.md` +
  `<slug>.record.json` (the recorded analyst answer, reviewed) + `names-to-avoid.json`
  (`NamesToAvoidFileSchema`, per slug: each product's brand and the creator's channel, from the
  design doc; an entry with an empty `text` and a `todo` is a slot to fill by hand, skipped by
  seeding (`namesToAvoidOf`) and printed by `db:migrate` (`openNameSlots`): the failover's
  incident organisation). Never calls a model; rewritten only when the files' hash changes (it
  includes `SEED_SAVE_VERSION`: bump it when saving settles records differently), so an API
  edit stays until then; checked with the names (a failing record is `failed` with the reason,
  a missing record too).
- **`reference:fixture [--replay] [--record] [--timeout]`**: the analyst live on the six
  breakdowns in a scratch DB (`<DATA_DIR>/reference/fixture/`); `--record` (all six passing)
  writes the six `.record.json` and `agents/reference/fixtures/responses/reference.json` (run
  `pnpm format` after). About $0.02 for the six.
- **API:** `GET /api/references`, `POST` (JSON `CreateReferenceRequestSchema`, or multipart:
  `breakdown`, `title`, `namesToAvoid` as JSON text, `attachments` files; 202 `{ id, slug,
jobId }`), `GET /:id` (record, breakdown, attachments, backlog rows), `PUT /:id` (`{ record
}`, the same checks: `InvalidEditError` 400 with issues), `POST /:id/reanalyze` (202; 409
  while an analysis is queued or running, also for PUT).
- **Tests:** shared `reference/checks.test.ts` (one planted fault per code),
  `reference-seed.test.ts` (six ready, idempotent, edit kept, names merged, failures),
  `references.test.ts`, `jobs/analyze-reference.test.ts` (the recording replayed into the
  committed records, no screenshot in the prompt, a missing primitive to the backlog, a repair,
  a failure), `routes/references.test.ts`, `cli/references.test.ts`.
- **Retrieval** (`pickReferences`, shared `reference/retrieve.ts`, pure): the expected class
  (`expectedClass`: the previous plan's on a rerun, else the class whose `exampleTopics` the
  title is at least `CLASS_GUESS_SIMILARITY` (0.5) close to by `topicSimilarity`, ties to the
  series' class, else the series': its `default_topic_class`, a series setting (the seeded AI
  series: ai-ml; system-design: none), never a tag in code), the candidate devices (its `preferredDevices`
  plus what the notes support, counting only items not marked `off` the angle: an incident,
  failure modes, rejected alternatives, misconceptions, 3+ numbers), then `REFERENCE_SCORE` per reference: class +3 (secondary
  +1.5), +1 per shared device (at most 5), series +1, −2 for a hook or main pattern sequence
  (`referenceFingerprint`) a recent video used, −1 per recent video it was shown to
  (`DirectorMemory.recent.referencesShown`, from usage kind `reference`). Up to
  `MAX_REFERENCES` (3) at `MIN_REFERENCE_SCORE` (2) or more, never two with the same hook
  device; ties by class-preferred overlap, then slug. `scoreReferences` /
  `directorReferences` (`#core/services/reference-retrieval.ts`) run it on the ready records;
  the `direct` job sends the picks' briefs (`referenceBrief`, shared `reference/brief.ts`: a
  label "Reference A", class, format, length, why picked, hook, arc, video devices (only
  `WHOLE_VIDEO_DEVICES`), one line
  per beat with its devices, patterns (registry ones only) and layout mode, pacing; never the
  slug, title, names, unmapped items or primitives) in its user message after the INTRO's
  "References show structure only" line, and records `DirectorReferencesSchema` (expected
  class, candidates, picks with reasons, briefs as sent). `pnpm studio references pick (--run
<id> | --topic "<t>" --series <s>)` prints every reference scored. Acceptance:
  `reference-retrieval.test.ts` pins both fixture topics' picks (rate limiter: failover,
  live score, ride hailing; tokenizer: food delivery, failover, quick commerce).
- **Originality** (`referenceReuseProblems`, shared `reference/originality.ts`, pure): every
  ready reference's `namesToAvoid` (`referenceNamesToAvoid`, read live; code only) in the
  plan's title, prose, source lines and CTA (`directorPlanProblems`, context `references`), the
  script's narration, headline, tags, stat card labels, formula caption, command and source
  (`scriptProblems`), and at the Curator the boards' Generator text too
  (`boardOriginalityWarnings`, renderer `screen-checks.ts`): `reference_name_reused` (whole
  words, plain plural) and `reference_title_reused` (a `title` name, or a title worded at least
  `TITLE_REUSE_SIMILARITY` (0.75) alike: `titleWordSimilarity`, word Jaccard, not topic
  similarity, since titles on one topic share its words). A name the run's notes use is the
  topic's own (`notesTextOf`). Blocking everywhere: Director and Scriptwriter repairs, gate 2,
  and the Curator (the one table: `PLAN_ACCURACY_CODES`; owner by path).

API conventions: routes under `/api`, inputs validated with the `validate()` helper against schemas
from `packages/shared/src/api`, list responses wrapped as `{ items }`, and every error is
`ApiErrorSchema` (`{ error: { code, message, issues? } }`). Domain errors from core
(`NotFoundError` 404, `RunHasExportsError` / `ConflictError` / `OrchestratorStateError` 409,
`InvalidEditError` / `InvalidSourceError` / `RegenerateNotAllowedError` /
`RunSettingsConflictError` 400) map to statuses
in `src/server/errors.ts`. `AppDeps` carries the `dataDir` (gates read and write run files). Services that
compose repositories live in `src/core/services`; handlers call them or a repository directly.
Demo and debug endpoints live under `/api/dev` (`src/server/routes/dev.ts`), mounted only outside
the production build (`enableDevRoutes`). There is no generic `POST /api/jobs`: jobs are queued by
the service that owns them.

**Local only (Phase 1D U1).** The server binds to 127.0.0.1, and `localOnly`
(`src/server/local-only.ts`, the app's first middleware, `AppDeps.localOnly`) refuses with a 403
`forbidden` any request whose `Host` is not `localhost` / `127.0.0.1` on `PORT` (or, in dev,
`WEB_PORT`: Vite's proxy forwards the browser's Host and Origin), whose `Origin` is present and
not the app's own, or whose `Sec-Fetch-Site` is `cross-site`: API, SSE, files and the SPA alike
(other websites, DNS rebinding). `localOnly: false` only where nothing comes from a browser
(`createTestServer`, the acceptance `Harness`: `app.request` sends no Host).
**Files** (`GET /api/files/<data-dir path>`, `routes/files.ts`): only what `servedContentType`
(`#core/served-files.ts`) lists (stills, beat clips, `draft.mp4`, logos, exports, asset SVGs, draft
variants and sheets, reference screenshots, voice samples, source text); everything else is 403,
above all `config/`, `studio.db*` and `llm/`. Segments are URL-decoded and must match the list; the
real path (symlinks followed) must stay in the data dir. Range requests get 206 (416 past the end);
an `ETag` (size, mtime) with `no-cache` gives 304s; `nosniff` and a sandboxing CSP on every file;
`?download=1` sends it as an attachment. **`GET /api/worker`** (`workerStatus`,
`#core/services/worker-status.ts`): the lock read as the next worker would judge it (`running`,
`stale`, `none`), its holder and the queued job count.
**Data dir** (`DataDirDto`, `describeDataDir` in `#core/data-dir-info.ts`, pure): `GET /api/worker`
and `GET /api/settings` name the data dir as `{ default, name, label }`, never an absolute path
(`name`: the path from the repo root, else the folder's own name; `label`: `EVAL · reliability-2`
for `data/eval/reliability-2`, null for the default). Off the default the sidebar shows the label
as a badge (`DataDirBadge`, `useWorkerStatus`, the sidebar's one poll) and New run warns "This is
not your main data folder" (`lib/data-dir.ts`). **Runs** (`RunDtoSchema`) carry
`topicTitle`, `series` (name, label, accent), `pipelineStep`, `waitingGate`, `parentRunId`, `part`,
the run's own `costUsd` and `exportId` (its export, else null: a multi-part parent has none)
(`RunSummary`, one query with joins and correlated subqueries).
`lastError` is the newest failed job's error **only while the run is failed** (resumed or rerun
past it, null; the timeline keeps it on the failed attempt); `beatIds` are the run's plan beat
ids (`planBeatIds`, `#core/services/direction.ts`), on a run's detail always and in lists only
with a `lastError`, so the web names an error's JSON paths (`readableError`,
`web/lib/readable-error.ts`, over `findingLabel`: "Beat b2 · narration"; a one-beat answer's
`$.elements[1]` by the beat the Generator's failure names, `(beat <id>)` in its first line from
`CallJsonRequest.beatId`: "beat4 · element 2").
**Events** take `videoId` (a run or part: the root and every part, parts created later included,
`EventFilter.videoRunId`); one of `runId`, `jobId`, `videoId` at most.
**New run (Phase 1D U2):** `GET /api/settings` (`settingsView`: the app settings without
`llm.apiKey`, and `apiKey: { set, source: env | settings | null }`; the key is never sent;
`AppDeps.apiKeyFromEnv`), `GET /api/runs/estimate` (`costEstimate`,
`#core/services/cost-estimate.ts`: min, median, max of `videoCostUsd` over the last
`COST_ESTIMATE_WINDOW` (10) exported videos, a multi-part video once) and
`GET /api/topics/similar?title=&topicId=` (`similarToTitle`, `#core/services/topic-history.ts`:
what `similarTopics` finds for a run, before one exists; `topicId` leaves that topic out).
**Run page (Phase 1D U3):** `GET /api/runs/:id` is the page's snapshot (`RunDetailDtoSchema`,
shared `api/run-detail.ts`; `getRunDetail`, one read transaction): the run, `lastEventId`,
`resolvedSettings`, `timeline` and `upcoming`, `cost` (`RunCostDto` plus `video`: `videoBudget`,
raise on `capRunId`), `parts`, the topic's `sources` and `rerun` (each `RERUN_STEPS` step with
its `refusal` or null: `rerunRefusal`, pure, the same check `rerunRun` throws as a 409).
**Timeline** (`#core/services/run-timeline.ts`, `buildTimeline`, pure): folded from the run's
`run_status` and `job_status` events (`listRunEventsOfTypes`), nothing stored: a `run_status`
naming a step other than the current one is a visit (status changes repeat the current step); a
visit's job is the first job seen after it; a new job at a job step whose job ended is another
visit (a resume). Each step entered, in pipeline order, lists its visits (`enteredAt`,
`startedAt` = the job's claim, `endedAt`, status, job, error); `current`; `stale` (the run went
back to an earlier step after its last visit); `upcoming` is the usual path still ahead
(`mainPath`: single, parent, part). **LLM calls:** `GET /api/runs/:id/llm-calls`
(`LlmCallSummaryDto`) and `GET /api/llm-calls/:id` (`LlmCallDetailDto`: the prompt file's
messages, the response file's content, reasoning, finish reason and usage, `unreadable` paths;
`#core/services/llm-call-view.ts`). `llm_calls` has no job column: a call belongs to its run's
job that last started running before it was recorded (`callJobIds`; the worker runs one job at a
time). `POST /api/runs/:id/rerun` (`RerunRequestSchema`: `from`, `only`) is `rerunRun`.
**Exports (U6):** `GET /api/exports[?runId=]` (`ExportListResponseSchema`, newest first;
`listExportSummaries`, one query with the run's topic, series and part): each export's MP4, SRT
and poster as data-dir paths, served (and downloaded with `?download=1`) by the file route,
and its metadata (`PUT /api/exports/:id/metadata`, `POST …/metadata/regenerate`: see "Export
metadata").
**Settings (U7):** `PUT /api/settings` (`UpdateSettingsRequestSchema`: the whole settings as
`GET` sent them; **any `llm.apiKey` field is refused**, 400 with `API_KEY_NOT_EDITABLE`, nothing
written; `nextAppSettings`, `#core/services/app-settings.ts`, carries the stored key over and
`AppDeps.saveSettings`, default `saveConfig`, writes it). The key is set only in `.env` or by hand
in config.json; the UI shows `apiKey: { set, source }` only. A save reaches runs started after
it (their snapshot); machine settings when a process starts. `GET|PUT /api/pronunciations`
(`pronunciationsState`, `savePronunciations`: validated, sorted, atomic). `GET|PUT /api/channel`
(the handle, `@` + 3-30 of `[A-Za-z0-9._-]`, or null) and `PUT /api/series/:id` (name, label,
accent `#rrggbb`, optional `defaultTopicClass`: a `TOPIC_CLASSES` id, null clears it, left out
keeps it; reference retrieval's class prior, see "Reference library"; the tag stays): both checked by `hudIdentityProblems` (renderer
`hud/identity-checks.ts`, pure: the card header's and the strip's bottom rows with SHEET 9/9
and PART 6/6 at their widest, and the subject line, which must leave `MIN_TITLE_ROOM_CHARS`
(30) for the title; bar themes the top bar) in the default video theme
(`#core/services/channel-series.ts`): a 400 `text_truncated` issue with the room, nothing
saved; a handle is checked with every series label. `POST /api/series`
(`CreateSeriesRequestSchema`, `createSeries`; 201; Settings' New series, `NewSeriesForm`,
`lib/new-series.ts`, and `studio series add … [--topic-class <class>]`; both Settings forms
pick the class with `TopicClassSelect`): the update's fields plus `tag`
(`SeriesTagSchema`, a lowercase slug; in use: 409); the label checked as above, and the accent
as entered must meet the default video theme's text contrast on its background
(`accentProblems`: a 400 `accent_low_contrast` naming `accentFor`'s colour of the same hue,
which passes; edits do not check it, and the seeded accents pass only adapted).
`POST /api/settings/test-voice`
(`TestVoiceRequestSchema`: an installed voice, `TTS_VOICE_IDS`, kept equal to
`models.lock.json` by a test, and a speed; 202 `{ jobId, wavPath }`): a `test_voice` job (no
run, `failsRun: false`, `jobs/test-voice.ts`) reads `TEST_VOICE_SENTENCE` through the
dictionary into `testVoicePath(voice, speed)` (`tts/voice-samples/`, served). Acceptance:
`acceptance/settings.test.ts`.

## External stages (P1C.14, P1D.11)

A run's research, direct and script stages can each be answered in an external chat model
(ChatGPT, Gemini, Claude on the web) instead of the in-app agent: the person exports the stage's
prompt pack, pastes it into a chat, pastes the chat's JSON answer back, and the run goes on. The
spec is the design doc's "P1C.14 decisions"; the build plan, its steps and commits are
`docs/p1c14-plan.md`. Generator and Curator stay in-app (docs/TODO.md).

- **One contract, two ways to answer.** Each stage's prompt, schema, aliases and check are its
  `StageContract` (`#core/agents`, see "Stage contracts" under "LLM client"), pure, so the server
  builds packs and judges answers while the worker keeps every model call (rule 5). An external
  answer is held to exactly the in-app answer's bar: the same normalizer, schema and check over
  the step's frozen input and saved check context, never a rebuilt one.
- **The flow:** the run waits at the step (`awaiting_input`, no job) → the first export freezes
  a `run_steps` row (`awaiting_input`, `created_by = external`) with its input, check context and
  pack → each import is checked against that step and recorded as an `llm_calls` row
  (`external:<label>`, $0) → a passing one is saved and handed to the stage's own job, which
  checks it again and finishes the step without calling a model → gates, `spec` and everything
  after are the in-app path. Nothing skips curate or a gate.
- **Choosing:** per run `settings.external` (`{ stages, label }`; New run's options, `studio run
--external`, the run settings panel between jobs), once for one step `step_requests[<step>].
external` (the mode switch, `POST …/stages/:stage/mode`, `studio external <run> mode`; a gate's
  `externalNext` or `regenerate … external`, see "External from a gate"). Parts inherit it.
- **The person's side:** the run page's `ExternalStagePanel` and the CLI's `external <run>
export|import|mode` (see "Web app" and "Studio CLI"); the panel says the pack carries the
  sources' text to a third-party chat (`SOURCE_TEXT_NOTE`, `lib/external-stage.ts`;
  the CLI does not yet, docs/TODO.md). The API key never goes in a pack.
- **Waiting** (E3; shared `domain/external.ts`): `research`, `direct` and
  `script` (`EXTERNAL_STAGES`) can be answered in an external chat model. `settings.external`
  (`{ stages, label }`: run override and snapshot, default none, patchable between jobs) says
  which; `step_requests[<step>].external` overrides it for that step once (`true` / `false`, the
  mode switch) or holds an imported answer (`ExternalAnswerSchema`: `stepId`, `label`,
  `answerPath`; written by the import). At such a step the snapshot's `external` (`stepModeOf`)
  makes `decide` return `await_input` (after a part's wait for the part before it, and after the
  run's other jobs): the run is `awaiting_input` with no job queued and a log line saying so;
  an imported answer queues the stage's job as usual (a mode flag never reaches the payload,
  `withoutModeSwitch`). `POST /api/runs/:id/stages/:stage/mode` (`setStageMode`,
  `#core/services/stage-mode.ts`; `StageModeRequestSchema`: `external`, `label?`, which sets
  `settings.external.label`) switches the step the run is at, only that one (else 409): to
  external cancels its queued job (a cap-paused run's too: it then waits instead of the cap), a
  running job is a 409; to in-app queues it. Cancel, rerun (back to the wait) and settings
  updates work on a waiting run; `moveTo` makes it running; the CLI stops following with exit 0;
  the Runs page lists it under "needs you". Acceptance: `acceptance/external-stages.test.ts`.
- **Prompt packs** (E4; `#core/agents/prompt-pack.ts`, pure; `#core/services/prompt-pack.ts`):
  `renderPromptPack(prompt, { runId, stage, stepId })` writes the stage's `BuiltPrompt` as one
  text: a header (run, stage, role prompt version, step; the body's `sha` (sha256, 12 hex),
  characters and about `PACK_CHARS_PER_TOKEN` (3.5) a token; how to send it, attached past
  `PACK_ATTACH_ABOVE_CHARS` (100k)), then `===== SYSTEM =====` and `===== USER =====` with the
  messages exactly, ending with `PACK_END_LINE` ("Return only JSON matching the schema.");
  `packMessages` reads them back, `describePack` recomputes sha and size, `readPackHeader` the
  identity. `exportPromptPack` (`GET /api/runs/:id/stages/:stage/prompt-pack`,
  `PromptPackDtoSchema`; only while the run is `awaiting_input` at that stage's step, else 409)
  freezes the step on first export: a `run_steps` row `awaiting_input`, `created_by = external`,
  `source_label` the run's `settings.external.label` or `external` (an import names its own),
  input and context written as the in-app job writes them (`writeFrozen`; a gate's feedback
  waiting in `step_requests` included), the pack at `runs/<id>/<stage>/pack-<step>.txt`; later
  exports return that file (same step and sha). `rebuildPromptPack` (`POST …/prompt-pack/rebuild`)
  skips it and freezes a new one. A frozen step is `skipped` (`skipAwaitingSteps`) when the run
  leaves the wait: its step's job is queued (switched to in-app, or settings; an imported answer's
  own step is kept), `moveTo` (rerun, a gate sending it back) or a cancel. The server's prompt
  templates are `AppDeps.prompts`, else the workspace's (`workspacePromptTemplates`, read once).
  Per topic and stage, `stage-job.test.ts` checks each pack's messages against the prompt and
  its sha on a second freeze, and records sizes in `worker/jobs/__snapshots__/
prompt-pack-size.<topic>.json` (no sha there: the research prompt holds fetch dates). The
  Director packs of both are just past the attach limit. Acceptance:
  `acceptance/prompt-pack.test.ts`.
- **Imports** (E5; `checkStageAnswer`, `#core/agents/stage-answer.ts`;
  `importStageAnswer`, `#core/services/stage-import.ts`): `POST /api/runs/:id/stages/:stage/import`
  (`ImportStageAnswerRequestSchema`: `text`, `label?`, `stepId?`, `checkOnly`) judges a pasted
  answer against the stage's frozen step (`latestAwaitingStep`; none exported, or a `stepId`
  other than it after a rebuild, is a 409, as is a run not waiting for that stage) with
  `evaluateAnswer` over `answerContract(contract, readFrozen(...))`: the same normalizer, schema,
  aliases and check as the in-app agent's first attempt. The answer is a 200 either way
  (`StageAnswerCheckDtoSchema`: `ok`, `issues`, `fixes`, `fixMessage`, `callId`); `fixMessage`
  (`answer.ts`) is `repairMessage` over the issues, past `MAX_FIX_ISSUES` (40) the blocking ones
  first and "… and N more". `checkOnly` writes nothing. Any other import is an `llm_calls` row on
  the step (`recordAttempt`: model `externalModel(label)` = `external:<label>`, $0, no tokens,
  `attempt` = the step's calls so far, `promptPath` the pack's `.txt`, which the LLM viewer reads
  back with `packMessages`, the pasted text as the response file's `content`, `error` from
  `invalidOutputError`), sets the step's `source_label` and logs the outcome; `callJobIds` places
  such a call in no job (`isExternalModel`). The label defaults to the step's (the run's
  `settings.external.label`, else `external`). Acceptance: `acceptance/external-import.test.ts`.
- **Hand-off** (E6; `handOff` in `stage-import.ts`): a passing import that is not a check
  only saves the pasted text as `runs/<id>/<stage>/answer-<step>.txt` (`stageAnswerPath`), sets
  `step_requests[<step>].external` to the `ExternalAnswer` (`stepId`, `label`, `answerPath`) and
  advances the run in the same transaction, so the orchestrator queues the stage's job with it
  in the payload (`StagePayloadSchema`, `worker/jobs/stage-job.ts`: `feedback?`, `external?`;
  one schema for the three jobs) and keeps the frozen step (`skipAwaitingSteps`' `keep`); the
  DTO's `jobId` names that job. The job (`runStageJob`'s `finishImported`) calls no model: it
  reads the step's saved input and context (`readFrozen`), checks the saved text again with
  `evaluateAnswer` (one that no longer passes fails the step and the run: export again), and
  finishes the frozen step (`created_by = external`, its label) with the parsed answer as its
  output, so everything after it (gates, the `spec` transition) is the in-app path. The CLI's
  import then follows the run (`withWorker` + `driveRun`, `--dry-run` for the stages after).
  Acceptance: `acceptance/external-handoff.test.ts` (each stage round-tripped with the
  tokenizer's recorded answer pasted fenced, the role's replay queue emptied, so the import is
  its one call; an imported plan through G2's approve to the in-app Scriptwriter and G3; research
  and script external with the Director in-app; a saved answer changed on disk fails the job).
- **Tests:** `decide.test.ts` (waits, imported answers, parts, paused, cancelled), the
  acceptance files named above plus `external-decisions.test.ts`, `stage-job.test.ts` (pack ==
  prompt per topic and stage), `cli.test.ts` (`--external direct --dry-run` to G2), the web's
  `lib/external-stage.test.ts` and `ExternalStagePanel.test.ts`, and `ui:screens`'
  `externalStageCheck`.

## Studio CLI (`src/cli`, P1C.9b)

`pnpm studio <command>` (root script → the studio package's `studio`, which runs `db:migrate`
quietly first, as `dev` does). Relative paths resolve from where you ran it (`INIT_CWD`). It calls
the same core services as the API and has no logic of its own (ESLint: no server or web imports).

```sh
# A URL (fetched; GitHub repo and file URLs read as raw markdown)
pnpm studio run "Consistent hashing" --series system-design --source https://example.com/ring-notes
# An uploaded file (.md .markdown .txt .pdf .docx .csv .json; tables become labelled rows)
pnpm studio run "Consistent hashing" --series system-design --source ./notes/ring-benchmarks.csv
# Pasted text from a file, under the title it is cited by
pnpm studio run "Consistent hashing" --series system-design --text "Our load test=./load-test.md"
# Pasted text from stdin
pbpaste | pnpm studio run "Consistent hashing" --series system-design --text "Team notes=-"
```

- **`run`** `"<topic>" --series <tag>` (any series in the data dir; `studio series` lists
  them, `series add <tag> --name --label --accent` creates one) with any mix of `--source` and `--text`, and
  `--angle` (the topic notes), `--level`, `--length <sec>`, `--format full|card`, `--cap <usd>`,
  `--words-per-sec`, `--disagreements numbers|all|none` (`research.disagreementBlocks`),
  `--manual-gates` (every gate waits: the profile before the default moved), `--auto-final` (the
  draft approves itself too, which is what a batch wants), `--auto` (accepted, does nothing:
  gates 1-3 are on by default),
  `--external research,direct,script` (`settings.external.stages`), `--dry-run
  <dir>`. Every source is read and checked before anything is created. With neither gate flag,
  `autoApprove` is left out of the overrides (`gateSettings`) and the run takes the default
  profile; either way `createRun` parses the whole block, so the run row records all four flags.
- **Follows the run** by reading `events` (`follow.ts`, `progress.ts`): one line per step
  entered, per job that ends (time, the run's cost by then), per gate event, warnings; progress
  on one live line in a terminal. A multi-part video's parts are followed with it.
- **At a gate** it prints a summary (`summaries.ts`: G1 notes counts, each source's length and
  chunks, failures and the blocking reasons; G2 a beat table; G3 each beat's narration and
  badges, the stills; G4 the draft path) and writes the subject to `runs/<id>/cli/<gate>-<id>.json`
  for editing. In a terminal it asks (`gate-reply.ts`): `a [notes]` · `r "<feedback>"` (G1
  Researcher, G2 Director) or `r <beat>[:<fields>] "<feedback>"` / `r scriptwriter|generator`
  (G3, G4; without `:fields` it asks "Change [n]arration, [b]oard or b[o]th?", suggesting what
  the feedback is about, `feedbackAbout` in shared `curator/feedback-fields.ts`, then prints
  which agents run, `regenerateRunsLine`) · `e [notes]` ($EDITOR on that file) · `x [notes]` · `q`; a decision with text then
  asks "Propose a style rule from this note? [y/N]". Proposals queued with a decision are
  settled when the run stops next (`proposals.ts`: the job awaited, the rule or its reason
  printed, then `[a]ccept / [e]dit "<text>" / [x] reject / [l]ater`). Without a terminal it
  prints the exact commands and exits 0. A run waiting for an external answer
  (`awaiting_input`) prints its `external <run> export` / `import` commands (`inputCommands`)
  and exits 0, with or without a terminal.
- **`gate <run> approve|reject|fix|edit <file>|regenerate (--beat <id> [--fields] | --target <role>
[--source-id]) [--feedback]`** (`--notes`, `--propose-rule`, `approve --reason "<why>"` to accept
  anyway, see "Accept anyway"; `fix` sends the gate's blocking
  findings back to their agents, printing the one sentence instead when none can be touched, see
  "Fix automatically"; `approve --external-next` and
  `regenerate --external` (Researcher, source, Director) send that stage to an external chat
  model once, see "External from a gate"; `--fields` defaults to
  `fieldsForFeedback(feedback)`: board, narration, or both), **`resume <run> [--from|--only <step>] [--cap <usd>]`** (a
  failed run resumes; `--cap` raises the cap and resumes a paused run; see "Rerun"),
  **`status [<run>]`** (recent runs, or one with its gates, parts and the worker lock),
  **`cost <run>`** (per role over the run and its parts, and the cap),
  **`usage [--videos <n>]`** (the last exported videos' hooks, endings and main patterns, then
  counts per kind; see "Memory"), **`rules [--status] [--scope]`**, **`rules add --scope <s>
"<text>"`**, **`rules accept|reject|edit|on|off|rm <id>`** (accept and edit take `--text`,
  `--scope`) and **`rules propose (--event <id> | --run <id> --gate <gate>)`** (the newest
  note at that gate; follows the job and asks as at a gate),
  **`assets add <file.svg> --id --name --family [--tags a,b] [--alias]… [--description]
[--licence] [--source]`** (`uploadAsset`: prints the fixes, or each problem with exit 1),
  **`assets [--status] [--family] [--q]`** (the library, a draft's state), **`assets show <id>`**
  (variants, sheet path, requests, notes, drafting cost), **`assets draft "<name>" --family
--description [--id]`** and **`assets regenerate <id> --note`** (follow the drafter's job, then
  print the draft), **`assets approve <id> --variant <n> [--tags] [--alias]… [--note]`** (runs
  waiting at gate 3 or 4 on the id render again and are followed) and **`assets reject <id>
--note`**, **`assets missing <run>`** and **`assets resolve <run> <id> (approve --variant <n>
| swap <to> | skip [--note])`** (see "Assets" under Renderer; the run is followed to its next
  stop); G3 and G4 summaries list each missing asset with its options,
  **`references`** (list), **`references add <file|-> [--title] [--avoid [<kind>:]<name>]…
[--attach <image>]…`** (follows the analyst's job, prints the record and its backlog rows),
  **`references show <ref> [--json]`**, **`references edit <ref> [<record.json>]`** (`$EDITOR`
  on a copy in a terminal) and **`references reanalyze <ref>`** (`<ref>`: slug or id; see
  "Reference library"),
  **`exports metadata <export>`** (`metadataLines`: the titles with the picked one marked and
  each one's length, the description, the hashtags; or why it is missing),
  **`external <run> export [--stage research|direct|script] [--out <file|->] [--rebuild]`**
  (`commands/external.ts`: `exportPromptPack` / `rebuildPromptPack` for the stage the run waits
  at; prints the pack's summary and its data-dir path, copies it with `--out <file>`, prints it
  with `--out -` (the summary to stderr); a run waiting for no external answer is exit 1),
  **`external <run> import [<file>|-] [--stage] [--label <chat>] [--step <id>] [--check-only]
[--fix-out <file>] [--dry-run <dir>]`** (`importStageAnswer`; stdin by default; `answerLines`:
  the outcome, the fixes, each issue by path, the call it was recorded as, the job it was handed
  to, then the fix message to paste back; exit 1 when the answer fails, `--fix-out` also writes
  the fix message to a file; an answer that passes, not `--check-only`, is finished by the
  stage's job and the run followed to its next stop, as after a gate decision),
  **`external <run> mode in-app|external [--stage] [--label <chat>] [--dry-run <dir>]`**
  (`setStageMode` on the external stage the run is at, this step only, then the run followed),
  **`render <spec.json> [--draft|--final]`** (`startRenderRun`: a scratch run, the spec as its
  `external` version 1, its scenes gate approved; the draft, and with `--final` gate 4 approves
  itself when nothing blocks and the final exports; no LLM calls).
- **Its worker** (`host.ts`, `withWorker`): each command that moves a run starts a `cli` worker in
  its own process. Holding the lock, it runs the jobs; when `pnpm dev`'s worker holds it, it
  attaches (prints who runs the jobs, follows the run, and takes over if that worker goes away).
  A command whose LLM mode differs from the lock holder's (`--dry-run` next to a live worker, or
  the reverse) is refused before anything is created. Ctrl-C stops following and the worker (the
  running job is requeued); the run stays where it is (`resume` follows it again).
- **Exit codes:** 0 done or waiting at a gate or for an external answer, 1 failed, cancelled, paused or an error, 2 usage,
  130 interrupted.
- **Tests** (`cli.test.ts`, through `runCli` with a scripted terminal, `testing.ts`): the tokenizer
  from its sources to its draft with `--dry-run` (with `--disagreements all`, gate 1 stops on the
  recorded disagreement, `gate 1 approve` goes on), `resume --only generate` calling only the Generator and the review and
  holding gate 3, the prompt in a terminal, a CLI attaching to a running worker, and a refused
  dry run next to a live one. `args.test.ts`, `rerun.test.ts`, `runtime.test.ts` (standby
  takeover).

## Reliability eval (`studio eval`)

A batch of topics run one after another, unattended, with every gate on auto (the default profile
plus `--auto-final`, so a batch still differs from a normal run at gate 4) and default settings, to
measure how often the pipeline finishes a correct video alone and which defects recur. Measuring only: no prompt or pipeline change during a batch.

```sh
DATA_DIR=data/eval/reliability-1 pnpm studio eval preflight apps/studio/eval/reliability-1.json
caffeinate -i env DATA_DIR=data/eval/reliability-1 pnpm studio eval run apps/studio/eval/reliability-1.json
DATA_DIR=data/eval/reliability-1 pnpm studio eval report reliability-1 [--compare docs/eval/<earlier>.json]
DATA_DIR=data/eval/reliability-1 pnpm studio eval replay-generator reliability-1 [--what-if <name>|all]…
```

- **Batch file** (`apps/studio/eval/<id>.json`, `EvalBatchSchema` in `#core/eval/batch.ts`):
  id, `costLimitUsd`, topics (title, angle, series tag, 1-5 http(s) sources). The preflight
  checks each series exists in the data dir (a fresh one has only the seeded `system-design`
  and `ai`: `DATA_DIR=… pnpm studio series add …`).
- **Its own data dir**, always: an eval export would otherwise become channel memory (the
  Director's recent videos, `topic_similar` for real topics), and a fresh dir makes batches
  comparable. The preflight refuses a data dir holding runs not in the batch's manifest.
- **`eval preflight`** (`#worker/eval/preflight.ts`): API key, the data dir, a clean git tree
  (modified or staged tracked files; untracked ignored), no other worker on the data dir,
  `pnpm tts:doctor`, and every source fetched and extracted through `ingestSource` into a
  scratch dir (refused, empty or thin fails; per topic the sources' tokens against the
  Researcher's budget).
- **`eval run`** (`cli/commands/eval.ts`): the preflight, then per topic `startTopicRun` +
  `driveRun` (exactly `studio run --auto-final`, no terminal, so a gate that waits stops
  the run and the batch moves on), each run's output also in `<DATA_DIR>/eval/<id>/run-NN.log`.
  The manifest (`eval/<id>/manifest.json`: git HEAD, prompt versions, per topic run id, start,
  end and how it stopped) is written as each run starts and ends, so running the same command
  again resumes: a stopped topic is skipped, one being followed is followed again. A failed run
  stays failed. Before each run it stops the batch when HEAD moved or tracked files changed,
  when the batch's spend plus one run's cap would pass `costLimitUsd` (`spendAllows`), or after
  two runs in a row failed on the provider or network (`outageStreak`). At the end it runs the
  queued run-less jobs (asset drafts) so their cost counts.
- **`eval report`** (`<batch-id>`, or `--runs a,b` for any runs): `collectVideoFacts`
  (`#core/eval/collect.ts`, read only: runs and parts, events, jobs, `llm_calls`, curate /
  generate / repair step outputs, gate warnings, the latest spec) → `videoMetrics` /
  `batchTotals` (`metrics.ts`, pure) → `renderReport` (`report.ts`, pure). Written to
  `docs/eval/<date>.md` (`-2`, `-3` on the same day) with the report JSON beside it; `--compare`
  reads an earlier JSON's totals (`EvalReportFileSchema`). The report ends with the command that
  opens the UI on the eval data dir. Measured: finished and finished with no stop that needed a
  person (a gate that waited, with its blocking lines; a pause; a failure); check retries by
  agent and the codes behind them, calls that gave up, the Curator's rounds and repairs, the
  Generator's post-pass; final findings by code and severity; the U8 items; the beginner-clarity
  measures (below); variety codes;
  cost per role (run-less calls counted with the video running then); job time per type;
  export length against target and range.
  What a video never reached (it failed, waits or is paused first) reads
  `n/a (stopped at <step>)` (`VideoMetrics.gaps`: probes, generate, curate, length, clarity); the
  collector reads a run with no spec, or one without boards or timing, without throwing
  (`specProbes`: the U8 probes or why not, `RunFacts.probeGap`; `clarityOf`: the clarity measures
  or why not, `RunFacts.clarityGap`).
- **Beginner clarity** (`#core/eval/clarity.ts`, `beginnerClarity`, pure, report only: nothing in
  the pipeline reads it; the simpler-beginner plan step c), on the run's latest spec with a
  script and its research glossary (the video's, read from its root run, so a part uses the same
  one): the glossary terms its beats introduce against `NEW_TERM_LIMITS` (`termSpend`, the
  topic's own name free), the terms a narration names that no beat introduces
  (`undeclaredScriptTerms`, empty at expert, which has no budget), `above_level` from the last
  curate report, how many boards show a concrete example, the glossary terms the ending card
  (`specCard.lines`, `cta`) names that the video never introduced, the beats marked
  `exampleNumbers`, and the tags with a content word the beat's narration never says
  (`unspokenTagWords`, the `tag_not_spoken` check's own matcher, so the baseline and the check
  cannot drift).
  Boards are counted by the plan's `exampleValues` literals drawn word for word
  (`exampleLiterals`, `BoardText.showsExample`) when any beat carries them, else by the
  `mentionsExample` proxy (`Clarity.exampleSource` says which), so step (d) needs no report
  change. Totals are `EvalTotalsSchema.clarity`, nullable with a default, so `--compare` still
  reads a report from before them (its column is n/a).
- **U8 checks** (renderer `catalog/eval-probes.ts`, pure, report only: nothing in the pipeline
  reads them), on the run's latest spec at each beat's key frame: `labelOverlaps` (a connector's
  label, placed as `Connector.tsx` draws it (`connectorLabelRect`, the rect `text_covered` checks),
  or a pinned element over a present solid other than its host, past `LABEL_OVERLAP_MIN_SHARE`), `boardTexts` (Generator texts that name a slot,
  `standIn` from `STAND_IN_MIN_TEXTS`, whether any names the running example and whether any
  draws an `exampleLiterals` value),
  `thinContinuingBeats` (continuing beats that only add pinned elements) and `boardFill`
  (content height under the camera over the board frame and the canvas). Tests: U8 run 4's v5
  boards (`fixtures/eval/label-over-card.json`, boards only) and the golden fixtures (no
  overlap).
- **`eval replay-generator <batch-id> [--what-if <name>]… [--out <file>]`**
  (`#worker/eval/generator-replay/`, read only, no model call): every saved Generator answer of
  the batch's runs and parts (`llm_calls` role `generator`) checked again by the real
  `generatorCheck` in the context its beat step had (`context.ts`, `RunContextReader`: the job
  step's pinned spec, the plan's notes, the boards the same job drew before it; a repair's is
  approximate, `approx`), so a check change can be measured on a batch's answers before a new
  batch. Prints pass/fail per answer (with the codes the call recorded when they differ) and per
  run (`summary.ts`: answers, beats passing on their last answer, beat steps by how they end
  today (`ReplayedBeatStep`: passed, `split`, `kept_best` (the job's `boardFallback` on the
  step's answers; never for a repair's), failed, unreadable; a `↳` line each that did not
  pass, naming the call a fallback keeps, `keptCall`), what-ifs), and writes one entry
  per answer (`ReplayEntry`: codes, messages, `metrics` from the layout, what-ifs) to
  `<DATA_DIR>/eval/<batch>/generator-replay.json`. What-ifs (`names.ts`; `what-ifs.ts`): theme
  variants with tighter safe-area bands (`hudTight`, `hudHead`, `allBands`,
  `allBandsGutter48`), probes for the board room that clears the layout codes (`extraH`,
  `gutter`, `head2`) and `fresh` (a continuing beat redrawn on a new board,
  `fresh-board.ts`, `carriedIds` as the split); none by default, `all` for every one.
- **Tests:** `core/eval/*.test.ts` (`clarity.test.ts`: one measure at a time on a hand-built
  spec), `worker/eval/preflight.test.ts`, `cli/args.test.ts`,
  `worker/eval/generator-replay/summary.test.ts`, `cli/commands/replay-generator.test.ts` (the
  rate limiter's Generator job in a dry run, one beat failing once, replayed with its recorded
  codes) and `acceptance/eval-report.test.ts` (the tokenizer to its export and a run stopped at
  gate 1, reported from the DB).

## Web app

Vue 3 SPA in `src/web`: Vue Router, Pinia, Tailwind v4. Vite serves it in dev and proxies `/api`.

```text
src/web/
  http/          client.ts + one module per resource (runs, worker, events, files: `fileUrl`)
  public/        static files served at / (favicon.svg)
  composables/   useEventStream, useJobEvents, useRunEvents, useLiveRefresh
  stores/        Pinia setup stores (server state)
  lib/           pure helpers (run-list, worker-status, api-errors, job-summary, status), tested
  components/    presentational pieces;  views/  one per route (loaded on demand)
  router.ts      `routes` drives the left nav;  styles.css  theme tokens
  testing.ts     FakeEventSource, stubFetch, makeEvent, makeRun, makeWorker
```

- **No top-level folder under `src/web` may be named `api`.** Vite serves `src/web` as its root,
  so `src/web/api/x.ts` is requested as `/api/x.ts`, which the dev proxy sends to Hono (404, blank
  page). `src/web/layout.test.ts` enforces this.
- **API calls go through `#web/http/client.ts`** (`request`, `postJson`). Every response is parsed
  with its shared Zod schema from `packages/shared`. A non-2xx response throws `ApiRequestError`
  (it carries the parsed `ApiError`). A 2xx response that fails the schema throws
  `ApiContractError`. Show errors with `errorMessage(e)`. Never call `fetch` from a component.
  Endpoint functions are typed by the schemas; no hand-written response interfaces.
- **SSE goes through `useEventStream(filter, { closeWhen })`.**
  - Reactive filter: `null` stays idle, and a change reopens the stream.
  - Listens per event type (the server names messages, so `onmessage` never fires) and parses
    each message with `EventDtoSchema`.
  - Closes on scope dispose. Reconnects come from `EventSource` itself, via `Last-Event-ID`.
  - Use the wrappers:
    - `useJobEvents(jobId)`: full replay of one job, and closes once the job is done or failed.
    - `useRunEvents(runId)`: loads `GET /api/runs/:id`, then streams `?after=<lastEventId>`, so
      a page load never replays history.
    - `useLiveRefresh(filter, reload, { onEvent? })`: a page's one stream (Phase 1D:
      `{ all: true }` for the runs list, `{ videoId }` for a video). Every event but progress and
      log calls `reload`, debounced (`LIVE_REFRESH_DEBOUNCE_MS`), and so does the stream opening;
      events are not kept (`collect: false`); `onEvent` sees each one (the run page shows
      progress in place).
- **Pages (Phase 1D, `docs/phase-1d-plan.md`).** `/` opens the Runs list (`RunsView`: sections
  needs you / in progress / finished, parts nested under their video, `lib/run-list.ts`; a row
  shows an error only for a failed run, as `errorSummary` (`lib/readable-error.ts`: at most two
  lines, "Generator: beat4's board didn't fit (68% of the 75% needed); a tag wasn't a script
  item") and "details", the run page, which keeps the whole message); **no error shows a JSON path** (`readableError`: the
  list, the run banner, the timeline, an earlier failed visit (`visit-error`), job logs, the
  final render); every nav page is built (U11 removed `PlaceholderView`);
  `/runs/:id/gates/:gate` is `GateView` (below); `/runs/:id` is `RunView` (below) with the
  `PlannedPanel`s for P1D.11 and P1D.12. The
  sidebar's `WorkerStatus` polls `GET /api/worker` every 5 s. A 409 is shown with
  `ConflictNotice` (`conflictMessage`): what changed, Reload, and a link back to the run.
  Data-dir files (stills, drafts, exports) are shown through `fileUrl(path, { version })`.
- **New run** (`NewRunView`, `/runs/new`): a new topic (title, angle) or an earlier one whose
  sources are reused, series, sources (`NewRunSources`: URLs, files picked or dropped, pasted
  text with its title; checked in the browser with the server's limits, `lib/new-run-sources.ts`),
  options (`NewRunOptions`, `lib/new-run-options.ts`: from the app settings, the gate checkboxes
  from `DEFAULT_AUTO_APPROVE`; `runSettingsFrom` sends only what differs from them, plus
  auto-approve; `optionProblems` validates with `RunSettingsSchema`), the cost estimate (with a warning when the cap is below the median) and
  the close-topic warning as the title is typed (`SimilarTopics`, debounced). Submit is
  `submitNewRun` (`lib/new-run-submit.ts`, API injected): topic, each source, then the run; the
  topic is created once and kept, an added source is never sent again, and a failed source stops
  the run from starting until it is fixed or removed. The run's close-topic warnings go to the
  run page in history state (`router.push({ state: { warnings } })`).
- **Run page** (`RunView`, `/runs/:id`, U3): one `useLiveRefresh({ videoId: root, after })`
  stream (set once per run, so reloads never reopen it) reloads the snapshot; progress shows in
  place. `RunBanner` (`runBanner`, `lib/run-page.ts`): a gate to open, an external answer to
  paste (`input`), the cap to raise (a cap input, `suggestedCap` / `capProblem`, `PUT` on
  `capRunId`), a failure to resume, a cancellation. `ExternalStagePanel` (P1D.11,
  `lib/external-stage.ts`, `http/external.ts`; only while the run is `awaiting_input` at an
  external stage): the frozen pack's size line, Copy, Download .txt, attach advice past 100k
  characters, Rebuild pack, the line that the pack carries source text to a third-party chat,
  the label, the paste box, Check (issues by `findingLabel`, `$` as "The answer", beats named
  from the pasted JSON: `answerBeats`; never a path), Copy fix message, Import and continue,
  Switch to in-app. Timeline steps and the gate header mark external work "external · <label>"
  (`TimelineStep.externalLabel`, `externalStepLabel`; `GateSubjectDto.externalLabel`); the
  settings panel toggles `settings.external.stages` between jobs, as New run's options do; G1
  and G2 offer "Approve and do the next stage externally" (`externalNext`) and "Redo
  externally" (Researcher, Director). `RunTimeline` (step labels and agents, `visitTime`: a job's work, a gate's wait
  for a review, nothing for transitions; "ran N×"; stale visits dimmed; the upcoming path): a job
  step expands to `JobDetail` (its log, a `useJobEvents` replay, and its LLM calls) and a call to
  `LlmCallViewer` (stats, fixes, messages with the system prompt folded, reasoning folded,
  response). `CostMeter` (the video's spend against its cap, per role), `RunSettingsPanel`
  (`settingGroups`, `lib/run-settings-view.ts`: the snapshot, each value the run set marked
  `run`, prices and render presets folded), sources, parts, `RunControls` (cancel, asked once
  more in the page; Advanced: rerun from an allowed step, `only`, and the refusals by reason).
- **Gate page** (`GateView`, `/runs/:id/gates/:gate`, U4): the shared frame, then each gate's
  body (G1 `ResearchGate`, G2 `BeatSheetGate`, G3 `ScenesGate`, G4 `DraftGate`). Frame
  (`components/gate/`, `lib/gate-view.ts`): `GateHeader` (run, gate, the subject as
  "research version 3" / "scenes version 5", `subjectLabel`, its raw ids only in the tooltip,
  `subjectTitle`; state, cost per role), `RunBanner` for a paused, failed or cancelled run,
  `GateFindings` (blocking reasons from `blockingIssues`, then warnings in `orderedWarnings`
  order) and, at G3 and G4, `BeatVerdicts` (the simple-review plan, step 4; `beatVerdicts`,
  shared `curator/verdict.ts`, over the gate's blocking badges in the video's beat order): one
  plain sentence per blocked beat with no code, owner or path in it, each with "Fix again" (the
  gate's own `fix`, disabled with its `reason` when it could change nothing) and, where every
  blocking badge on that beat is the review's judgement, "Accept anyway" (a one-line reason, then
  `approve` with `override`; disabled with `gate.overrideRefusal` under the list while a check
  blocks). The codes, owners, evidence and the Curator's fix fold under each sentence
  (`CuratorBadge`); advisory findings are not listed, staying as badges on their beat. At G3 the
  sentences replace the raw blocking band one for one, so `GateFindings` gets no `blocking`
  there; G4's band keeps the final render's blockers. **The UI never shows a JSON path:** a finding names its item in words
  (`findingLabel`: "Open question 2", "Fact 7", "Source 2", "Beat b4 · board", beats by id per
  list from `subjectBeatIds`), the path only in the `title` tooltip, in the findings band, G3's
  save findings, the decision panel and the JSON edit box. A finding jumps to its item
  (`issueAnchorId`: items carry `item-<list>-<n>` ids, else its list's `item-<list>`; a plan's
  `$.story.` is read through, so `$.story.beats[3]` is `item-beats-3`), `GateDecisionPanel` (notes, sent as
  `notes` or a regenerate's `feedback`, `noteFields`; "Also propose a style rule"; Approve,
  "Fix automatically" (`fixAction`, only while something blocks the gate: disabled with the
  reason in one sentence under the bar when no repair could touch it), Edit (JSON),
  Regenerate (`regenerateOptions`), Reject asked once more; `JsonEditBox`: the
  whole subject, `editableSubject`, parsed as typed with the broken line and column from
  `syntaxErrorOffset`, shared `text/json-scan.ts`, since engines disagree on where JSON.parse failed,
  and a 400's `issues` listed by path beside the text), `ConflictNotice` on a 409,
  `ProposalCard` (follows the `propose_rule` job, then the rule whose `sourceEventId` is the
  decision's event, with Accept, Edit and Reject, or the Analyst's "No rule" log line;
  `lib/proposal.ts`), `RulesInEffect` (active rules reaching the gate's agents,
  `rulesInEffect`; none reach the Researcher). What the reviewer types is kept in
  sessionStorage per run and gate with the subject it was written on (`lib/gate-drafts.ts`,
  `composables/useGateDraft.ts`; G2's unsaved card edits and G3's script edits too), so
  a 409, a reload or a subject that moved on never loses it (the page says when the gate now
  reviews another subject); an edit names that subject, so a stale one is a 409; a decision
  that goes through clears it once the gate has reloaded (cleared first, the old values would
  flash back). One `useLiveRefresh({ videoId })` stream reloads gate and run.
  G1 (`ResearchGate`, `lib/research-gate.ts`): `ResearchSources` (origin, kind, status, fetch
  date, characters and substance, chunks sent / total and what the budget left out, THIN with
  why, the extracted text, Re-fetch: `regenerate` `target: source` with the note as feedback;
  a derived title marked with `DERIVED_TITLE_NOTE` and Rename, checked by `sourceTitleProblem`),
  open questions (a disagreement names its numbers), facts and numbers grouped by the source
  of their first citation (`groupBySource`), mechanism, glossary, analogies and the rest; each
  cited chunk folds to one line, the sentence(s) that best match the citing item
  (`matchingExcerpt`, `lib/research-gate.ts`: content-word overlap, the best sentence plus a
  neighbour that also shares words when the two stay under 400 characters; the opening when
  none does), and opens to the whole chunk with those sentences marked and its source link
  (`CitedChunks`).
  G2 (`BeatSheetGate`, `lib/beat-sheet.ts`): the plan at a glance (format, hook, devices, hero
  metric, running example, the planted question and where it is asked and answered, rejected
  alternative, ending), then each video (`planVideos`: the plan, or each part with its title
  and idea) with planned seconds against its target (`lengthState`, the Director's ±10%) and the
  run's rule (`lengthRule`: fixed length or range), its chapters and their beats as `BeatCard`s:
  intent and seconds (editable while the run waits), device, layout, patterns, research ids,
  new term, source, story roles (`beatRoles`: hook, plants / pays off the question, rejected /
  chosen design, continues the board), the plan's missing-primitive requests on the beats that
  suggest their `fallbackUsed` (`requestsByBeat`; the rest listed for the video) and the
  findings whose path names the beat (`issuesByBeat`). Card edits are saved together as one
  gate edit of the whole plan, `applyBeatEdits` (shared `director/beat-edits.ts`; a video's or
  part's target follows its beats' seconds), with the note box's text as its notes.
  G3 (`ScenesGate`, `lib/scenes-gate.ts`, U5): the last beat regenerate's outcome lines
  (`outcomeLines`: `↻ b2 board: changed`, `✗ … unchanged: <reason>`; the gate opens on that
  beat), the badges on the whole video, then the beat list (`sceneBeats`: still, headline or
  narration, blocking and advisory counts) beside one beat's `SceneBeatDetail`: its still
  (`fileUrl` versioned by the still's `version`, else the subject; it and each list thumbnail
  open full size in `StillOverlay`, closed by Esc or a click), narration, headline and tags (editable while the run
  waits; tags kept as typed, edge spaces shown as "␣" read-only, `shownTag`), stat cards,
  formula, command and source, its `CuratorBadge`s (problem, evidence lines, fix, plan change
  needed), the last save's findings on it (`issuesByBeat` by `$.script[i]` / `$.scenes[i]` /
  `$.story.beats[i]`: `anchor_word_removed` and the like) and `RegenerateBeat` (narration, board
  or both, preselected from the note box's text by `feedbackAbout` until picked, the
  `regenerateRunsLine` of what runs; the note is the required feedback). Script edits are saved
  together as one gate edit of the whole spec, `applyScriptEdits` (shared
  `spec/script-edits.ts`: narration and headline trimmed, an empty one or a headline the beat
  lacks changes nothing). The action bar's Regenerate reruns every beat (Scriptwriter,
  Generator). **Missing assets** (`MissingAssetsPanel`, `MissingAssetCard`, `AssetPicker`,
  `AssetGlyph`; `lib/missing-assets.ts`, `http/assets.ts`; the gate loads
  `GET /api/runs/:id/missing-assets` with the gate, a failed read shown in the panel): per id
  the beats using it and those drawing it through a `continuesPrevious` board (`beatsDrawing`,
  each opens its beat), the Generator's request, the draft (`draftLine`, every variant's SVG
  newest round first with its concept or problems, `shownVariants`; the preview sheet folded),
  the top 3 suggestions and a search of every approved asset (`GET /api/assets?status=approved`,
  debounced); Approve vN, Swap to, or Skip with a note (`POST …/missing-assets/:assetId`; a 409
  shown on the card). Glyphs are `<img>`s on a light tile (house SVGs stroke in `currentColor`,
  black in an image; never inlined). What was resolved on the page stays listed
  (`Resolution`: the beats drawing it and their still versions then) and follows the stills as
  the gate reloads: a beat is redrawn once its still's `version` changes (`redrawProgress`); a
  skip redraws nothing.
  G4 (`DraftGate`, `lib/draft-gate.ts`, U6): the joined draft in a `<video>` (`fileUrl` versioned
  by the subject, so the draft rendered after a regenerate reloads the player) with chapter and
  beat markers from the spec's timing (`draftMarkers`: a beat spans to the next one's start, as
  the clips tile the video; clicking one seeks there), the stills strip (a still seeks to its
  beat; each item is `beat-<id>`, where the findings band jumps), the final's blockers
  (`finalBlockers`: a `<path> [<code>] <message>` line split by `parseBlockerLine`, which the
  findings band's `blockingReasons` uses too, so no JSON path shows; each linked to the beat its
  path names or, for a missing asset or logo, the beats whose boards draw it), the last
  regenerate's outcome lines, and the beat on screen with its badges and `RegenerateBeat`.
  Approve reads "Approve final" (`approveLabel`); then `FinalRender` (`finalState`) shows the
  final job's progress from the page's stream and, once the run is done, the export
  (`GET /api/exports?runId=`) with its poster, downloads and a link to Exports.
- **Assets** (`AssetsView`, `/assets`, U9; `lib/assets-page.ts`, `components/assets/`): tabs
  (`?tab=`) Drafts, Library, Add. Drafts (`DraftQueue`, `DraftCard`): every draft with its
  state, who asked for it (runs link), every variant (refused ones with their problems), the
  picked variant (`chosenVariant`: the newest round's first that passed until another is
  picked), approve with tags, regenerate or reject with a note, and a bulk bar (Select all
  ready, Approve selected: `bulkItems`) that names each draft it could not approve; rejected
  rows fold below with Regenerate. The queue reloads on run-less `job_status` events (the
  drafter's jobs). Library (`AssetLibrary`): server search and family filter, tiles a page at a
  time (`LIBRARY_PAGE`), a tile opens `AssetEditor` (previews at `PREVIEW_SIZES`, licence and
  source, the fields, Edit SVG; saves `editPatch`, only what changed). Add: `AssetUpload` and
  `NewDraftForm`, a planned panel for seeding (P1C.13). `SvgField` checks SVG text live through
  `svg-check` and previews the house SVG from an object URL (`useSvgUrl`; never inlined). The run
  page's `LogoSlotsPanel` (shown only when the video declares slots) uploads a slot's file.
- **Memory** (`MemoryView`, `/memory`, U10; `lib/memory-page.ts`, `components/memory/`): proposed
  rules (`RuleCard`: where it came from, the note and the Analyst's reason; Accept, Edit then
  "Accept as edited", Reject), active rules grouped by scope (`activeByScope`) under each agent's
  load against `MAX_RULES_PER_AGENT` (`agentLoads`: its scope plus `all` for a writer; Edit,
  Switch off, Delete asked once more), switched-off and rejected rules, `AddRuleForm`; a refusal
  (an agent at its cap, 409) shows on the card. `UsagePanel`: the last N exported videos
  (`?videos=`, `USAGE_VIDEO_OPTIONS`) with each one's hook, main sequence and ending, the newest
  `RECENT_VIDEOS` marked `recent`, a value another video shares marked ↻, one line per field
  (`repeatsOf`, `repeatLine`: endings repeat by design), and per kind CSS bars (devices,
  layouts, patterns; the other kinds folded). Every `job_status` event reloads it (Analyst jobs
  bring proposals, final renders usage). `requestNoContent` (`http/client.ts`) for a 204.
- **References** (`ReferencesView`, `/references`, U11; `lib/references-page.ts`,
  `components/references/`): the references (seeded and pasted) beside the picked one
  (`?ref=<id>`, `ReferenceDetail`): its state (`referenceStateLine`), the record (class, hook,
  arc, beats with their chapters, `beatRows`; what it could not map; names to avoid), its
  Backlog rows, screenshots and breakdown; Analyse again (409 while one runs) and Edit record
  (`JsonEditBox`, the server's issues by path). `AddReferenceForm`: the breakdown, a working
  title, names to avoid one a line (`kind: name`, a brand by default, `parseNamesToAvoid`) and
  screenshots (multipart, checked with the server's limits, `screenshotProblems`). Run-less
  `job_status` events (the analyst) reload it.
- **Backlog** (`BacklogView`, `/backlog`, U11; `lib/backlog-page.ts`, `components/backlog/`): the
  ranked groups of a status (`?status=`, `BACKLOG_FILTERS`, open by default, counts on each
  tab), each (`BacklogGroupCard`) with its rank, key, names as written, `demandLine` (videos ·
  references · requests), what was asked, its requesters linked (`requesterLinks`) and the moves
  its status allows (`statusActions`: Plan, Reject, Mark built, Reopen; each sets the group).
  `StatusBadge` reads backlog and reference statuses too.
- **Exports** (`ExportsView`, `/exports`, U6; `lib/exports.ts`): every export newest first, live
  (`{ all: true }`), each with its poster, title (the video's, else the topic's), series, part,
  length and cost, Download MP4 / SRT (`?download=1`), its run, and its upload metadata
  (`ExportMetadata`, `lib/export-metadata.ts`: the 3 titles each editable with a length count
  against 60 and a radio to pick one, the description and the hashtags, saved whole (the
  server's warnings listed by name, never a path), Copy title (the picked one) and Copy
  description + hashtags, Regenerate; a reload replaces the draft only while it has no unsaved
  edit; G4's `FinalRender` shows the same panel); an export from before metadata keeps its Copy
  title; `#export-<id>`
  (G4's link) scrolls to it and marks it. Its poster opens `ExportPlayer` (an overlay: the MP4
  from the file route, so it seeks; the SRT fetched and turned into a WebVTT blob, `srtToVtt`,
  since a `<track>` reads only WebVTT, loaded hidden: the video burns its captions in, so the
  player's CC turns the track on; Esc or a click outside the video closes it). A run with
  an `exportId` has `WatchExport` (Watch) beside its Runs row (outside the row's link) and on
  its run page: it reads `GET /api/exports?runId=` and opens the same player in place.
- **Settings** (`SettingsView`, `/settings`, U7; `lib/settings-view.ts`, `components/settings/`):
  the API key's status and where to change it (no input), then the settings as one draft saved
  whole: `settingGroups` lists the fields (video defaults, narration with Test voice, models,
  research / cost / assets; Advanced: render, the LLM endpoint and machine settings marked
  "restart", the price table with Add model); problems by field name (`draftIssues`,
  `serverIssues`; never a path). Channel handle and series (`ChannelSeriesPanel`: each saved on
  its own, a refusal's room shown under it) and the pronunciation table (`PronunciationsPanel`,
  `pronunciationRecord`).
- **`ui:seed` / `ui:screens`** (studio scripts). `ui:seed [--data-dir]` builds a scratch data dir
  (default `<DATA_DIR>/ui/seed`; `scripts/ui-scratch.ts` refuses the real `DATA_DIR`, a folder
  above it, or a non-empty folder without its `.ui-seed-scratch` marker, before wiping) with
  the tokenizer's and the rate limiter's topics (`seedTopicWithUploads`, the tokenizer's first, so
  its sources keep the ids its recordings cite; the rate limiter's Researcher recording is moved
  to its later ids, `withSourceOffset` in `agents/fixture-dry-run.ts`, as `Harness.researcherFor`
  does), a rate limiter video exported first with every gate on auto and its whole usage history
  kept (variety memory, as a real export: its recorded plan has another hook kind, other devices
  and layouts and no pattern sequence, so the tokenizer's replayed Director plan passes the repeat
  checks against it, which the tokenizer runs after it prove), then dry-run tokenizer runs
  waiting at G1-G4, each run driven by its own dry-run worker on its topic's recordings (fixture
  TTS, real Remotion) and checked to end where its seed says, stamps it (`seed.json`, `scripts/ui-seed-stamp.ts`: `seedSourceHash`, the
  git HEAD, the newest event id) and prints the `pnpm dev` command that serves it. **A seed
  serves one `ui:screens` pass:** it refuses, in one line naming `ui:seed`, a seed with no stamp,
  one built from other code (`seedSourceHash`: the renderer hash, the studio's source but
  `src/web`, its migrations and seed files, `ui-seed.ts`; a page change needs no new seed) and
  a used one (`usedAt`, which a pass sets before starting the app, or events past the stamp's:
  `pnpm dev` on it), so a check never fails for a redrawn still or a used-up replay.
  `ui:screens [--data-dir] [--out]` serves it on ports 4321 / 4320 (server, dry-run worker,
  Vite; the worker is `scripts/ui-worker.ts`: `pnpm dev`'s, with narration timed by the
  topic's fixture, `fixtureTts`, as the seed's was, so a repair or edit at a seeded gate
  re-times unchanged beats exactly as before), screenshots the pages into `<DATA_DIR>/ui/screens/` with `playwright-core` in the
  installed Google Chrome (`UI_SCREENS_CHROME` for another binary), checks a run started through
  the API reaches G1 and is cancelled on the open Runs page with no reload, checks run errors
  (`runErrorCheck`: a capped run's Director job failed by hand shows on Runs with its path in
  words, only failed rows show one; resumed, the row clears live and the run page keeps it on
  the failed visit and its log), drives New run (the
  close-topic warning, a source refused by the server through one intercepted request, a run
  submitted on the seeded topic that queues ingest and reaches G1 on Runs), drives the run page
  with no reload (a run reaches G1, Rerun from research makes it "ran 2×", G1 approved through
  the API moves it on to G2, the Researcher's call opens in the LLM viewer, Cancel; a run capped
  below the Director's cost pauses at `direct` and the banner's raise sends it on to G2),
  drives G1 with no reload (`researchGateCheck`: a run with `disagreementBlocks: all` and
  auto-approve stops on the recorded disagreement, shown at the top after the banner opens the
  gate; Re-fetch and Regenerate the Researcher each with the note in the prompt file; a
  regenerate sent through the API while the page's gate reloads are answered with the old
  payload makes its approve a 409 that keeps the notes through Reload; an approve with "Also
  propose a style rule" whose card's rule is accepted; the Analyst replays its first recorded
  answer), drives G2 (`beatSheetGateCheck`: card edits to an intent and a beat's seconds saved
  as the user's step, which the gate then reviews; approved with its cap set just above its
  spend, `capAfterScript`, the Scriptwriter writes from it and the run pauses before the
  Generator, whose answers G3's check needs; then cancelled), drives an external stage
  (`externalStageCheck`, P1D.11: a run with the Director external waits at `direct`; Copy pack
  read back from the clipboard equals the API's pack; a broken paste lists its issues by name
  and Copy fix message equals the API's fix message; the recorded plan pasted fenced and
  imported moves the run to G2 live, the timeline and G2's header marked `external · chatgpt`,
  no Director call; shots `external-stage` and `g2-external`, each with a `-light` twin), drives
  G3 on the seeded run waiting there (`scenesGateCheck`: the banner
  opens it; a board note on b6 preselects "board" and its runs line; the regenerate lands with
  `↻ b6 board: changed` on the page and only b6's still is served with a new ETag; a narration
  edit on b3 is saved, timed again, and the gate comes back on the re-timed version with the
  new words timed; its answers, `scenesAnswers`, are built from the seeded spec before the app
  starts: b6's changed board in place of its recording, which would redraw it unchanged, and
  the Curator's quiet reviews), then G3's missing assets on the same run and page
  (then `stillOverlayCheck`: the overlay from the detail and a thumbnail, Esc and click close it,
  no JSON path on G3; G1's `readabilityCheck` and G2 check findings by name, no path on the
  page, chunk excerpts not the opening, version labels in headers) (`missingAssetsCheck`: a new icon id the scratch library lacks, `G3_ICON_ID`, drafted by hand
  first (the drafter's job has no run, so the page only hears of its run's events), then a gate
  edit draws it on b3's merge card (with b3's board asking for it) and b6's rare card; the
  panel shows its beats (b4 included), variants, sheet and suggestions; Approve from the page
  renders the stills again on the same subject, the panel follows them, and only b3, b4 and b6
  get new ETags; the Asset drafter replays `draftAnswer()`, and the Curator a third quiet
  review), then G4 and Exports on the seeded run waiting at G4 (`draftGateCheck`: the banner
  opens it; a still seeks the player; a board note on b6 regenerates it and only b6's draft clip
  is served with a new ETag, the player loading the new draft; Approve final is followed to its
  export, its metadata shown in G4's exported view; Exports shows it with its poster, and its
  MP4 and SRT download byte for byte as on disk; its answers are in `scenesAnswers` too: b6's
  board queued after G3's, a fourth quiet review), then its metadata (`exportMetadataCheck`: on
  Exports a picked title, an edited description and hashtags saved as `edited`; both Copy
  buttons read back from the clipboard; Regenerate queued (202) and the worker's second
  answer, `regeneratedMetadataAnswer`, arriving live; `studio exports metadata` printing it,
  the picked title marked), then Settings (`settingsCheck`: a director
  model and a pace saved from the page reach a run started after and not one started before; a
  too-long series label refused with its room on the page; Test voice plays the worker's
  sample, Chrome started with autoplay allowed; a save naming a key refused with nothing
  changed; settings and series put back after), then a logo slot (`logoSlotCheck`: a G3
  edit declares one on b6's card; filled from the run page, only b6's still changes on the same
  subject) and Assets (`assetsPageCheck`: 24 drafts queued through the API arrive live on the
  open queue and are approved with Select all and Approve selected; the library's editor saves
  tags and an SVG; an upload and a new draft from the Add tab; the drafter replays
  `numberedDraftSvgs`, distinct drawings), then Memory (`memoryCheck`: the seeded export's
  usage in the table, marked recent, no hook repeating; a rule proposed through the API from
  G3's board note, `latestNoteEvent`, arrives live and is accepted as edited; G1's accepted rule
  switched off and deleted; a curator rule added by hand; the window changed), then References
  (`referencesCheck`: a seed's breakdown, `REFERENCE_SLUG`, pasted on the page with its names
  turns ready live, the analyst replaying its recorded answer `REFERENCE_ANSWER`, and puts its
  four buildable items in the Backlog: P1D.7's acceptance) and Backlog (`backlogCheck`: those
  names rank first, two references each; planning the top one from the page plans its whole
  group), light mode (`lightModeCheck`, the page's OS preference dark: the sidebar switch, the
  choice kept through a reload and on `<html>` before the app mounts, System following the OS
  live, G3's still the same pixels in both modes; `runs-light`, `g3-light`, `settings-light`),
  and checks the local-only refusals over the
  real socket, and before Settings the export player (`playerCheck`, on an exported run:
  Exports' poster plays the MP4 from the file route, its metadata and the SRT's cues load on a
  hidden track (off by default: the captions are burned in; CC shows it), a seek lands, Esc closes it; Watch on Runs opens the same video in place and a
  click outside closes it; code run in the page has no named inner functions, which tsx wraps
  in an `__name` the page lacks); exit 1 on a failed check. Its worker
  replays its own recordings (`<scratch>/dry-run/screens/`: the Researcher's and the Director's
  once per call the script causes, the Scriptwriter's and the Analyst's once (`RESEARCH_REPLAYS`, `DIRECTOR_REPLAYS`: raise them with a new
  check that causes calls), since a dry-run worker replays each recorded answer once).
  The app scrolls inside `<main>`, so a full-page screenshot is the viewport: scroll what a shot
  must show into view, or `tallShot` (the viewport grown to `<main>`'s content, then a plain
  viewport shot: a full-page capture after a resize repeats stale tiles).
- **Pinia stores are setup stores holding server state** (`items`, `loading`, `error`, `load()`)
  that call the API modules. Per-page UI state stays in the component. Folding events into view
  state belongs in pure `lib/` functions (e.g. `summarizeJob`), not in templates.
- **Tailwind v4 tokens live in `@theme`** (no `tailwind.config`). Colour tokens and the mono font
  are generated by the studio's `gen:theme` script into `theme.generated.css`; never edit it by
  hand (a test fails when it is stale). `styles.css` imports it and adds the rest. Tokens:
  `canvas`/`panel`/`panel-raised` backgrounds, `line` (decorative dividers and cards) and
  `line-strong` (every control boundary: inputs, buttons, the mode switch, a drop zone; ≥ 3:1)
  borders, `ink`/`ink-muted`/`ink-faint` text, semantic `focus` (advisory) / `ok` / `problem`
  (blocking) / `concept` (live, running), plus the `bg-blueprint`, `label-mono` and `field`
  utilities. A control in a status colour takes it at `/80` or more
  (`CONTROL_BORDER_MIN_ALPHA`). Content keeps its look in both modes: `tile` / `tile-ink` (the
  light tile behind asset SVGs) and `media` (behind stills, posters, screenshots and the video
  player) never change. Use tokens, never raw colours, in components; `src/web/colours.test.ts`
  fails on a hex, `rgb()` or Tailwind palette colour, a control with a weak border, or an
  `<img>` / `<video>` on a mode token. Series accents are data (`series.accentColour`), drawn as a
  dot beside a muted label, not as text. Class names must appear in full in source (e.g. the map
  in `lib/status.ts`) so the scanner finds them.
- **Colour modes** (System, the default: `prefers-color-scheme`; Light; Dark): the palettes live
  in `scripts/studio-palette.ts`, dark read from the `blueprint-dark` video theme and light from
  `drafting-paper` (the default video theme), each with the studio-only overrides WCAG AA needs
  (dark's faint ink; light's muted and faint ink, a dark amber for advisory, a darker ok and
  problem; `line-strong` in both); the blueprint grid stays, in the drafting blue at low alpha on
  light. Dark is the `@theme` default; light overrides the same variables under `:root.light`.
  `index.html`'s inline script sets `<html class="light|dark">` before first paint (no flash)
  from localStorage (`studio.colorMode`, read in try/catch) and the OS preference;
  `lib/color-mode.ts` is its source (`color-mode.test.ts` runs the inline copy against it),
  `useColorMode` switches and follows the OS while on System, and `ColorModeSwitch` sits in the
  sidebar footer. `scripts/theme-css.test.ts` checks every text token at 4.5:1 on every
  background (canvas, panels, a major grid line, and the tinted banners, nav link and markers it
  is drawn on), `line-strong` and status borders at 3:1, and the status colours apart (OKLab),
  in both modes. The video themes are never changed by the UI.
- **Tests** stub globals: `stubFetch({ 'GET /api/runs': … })` and `installFakeEventSource()`,
  then `vi.unstubAllGlobals()` in `afterEach`. Mount views with `createPinia()`, and with
  `createAppRouter(createMemoryHistory())` when routing matters. Use `data-testid` for
  selectors.

## Renderer

`packages/renderer`: a Remotion project (`src/entry.ts`, `src/Root.tsx`). From the repo root:
`pnpm --filter @explainer-studio/renderer studio` opens Remotion Studio; `… still:theme` renders
each theme's swatch board to `docs/themes/<theme>.png`; `… still:safe-area` renders the
safe-area overlay to `docs/safe-area/zones.png`; `… still:primitives [ids…]` renders one sheet per
primitive to `docs/primitives/<id>.png`; `… still:patterns [ids…]` renders one sheet per pattern
to `docs/patterns/<id>.png` (a panel per narration anchor, elements in one row per zone);
`… still:layouts` renders `docs/layouts/<mode>-<format>.png` from the layout board;
`… still:pattern-layouts [ids…]` renders `docs/patterns/<id>-layout-<format>.png`: each pattern's
beat through the real layout engine (placement, camera, routing) at its settled moment
(`settledPatternFrame`), in both formats; a pattern whose board params do not suit a format is
drawn with its lighter variant from the script's `FORMAT_VARIANTS` (e.g. `split_brain` without
its lease in card). The per-anchor sheets stay the record of timing. `… still:ending [themeIds…]`
renders `docs/ending/<fixture>-<theme>.png` (`EndingSheet`): each golden fixture's ending card
in both formats at four moments (default theme unless ids are given).

- **Themes** live in `src/theme` and are registered by id (`getTheme`, `listThemes`;
  default `drafting-paper`, a light engineering-drawing look). Each is validated against
  `ThemeSchema`. A theme holds colours
  (semantic `neutral`/`focus`/`ok`/`problem`/`concept`), tint and glow rules, grid, fonts, text
  styles, spacing, radius, stroke widths, safe-area margins and `numberLocale` (on-screen number
  grouping; `en-IN` gives 1,00,000). `tint.fills` overrides a semantic's soft fill (paper's
  focus: ink text on a yellow highlighter); each font role has `advanceEm` for size hints
  (`approxTextWidth`). drafting-paper's display sizes are blueprint-dark's scaled by the
  display `advanceEm` ratio (`scaledText`), so a line holds the same text in both themes
  (`display-fit.test.ts` checks it with real glyph widths). `src/theme` is React-free and
  exported as `@explainer-studio/renderer/theme`, so Node scripts, the layout engine and the
  studio can import it.
- **Theme selection:** `VideoFromSpec`/`BeatFromSpec` take an optional `themeId` (unknown ids
  fail in `calculateMetadata`); `PrimitiveSheet` and `ThemeSwatchBoard` take `themeId`.
  `still:compare [themeIds…] [--only swatch,rate-limiter,rate-limiter-card,rate-limiter-part,<primitive>…]` renders `docs/themes/<theme>.png` and, in `docs/themes/compare/`,
  every primitive sheet plus a mid-video rate-limiter frame per theme.
- **`blueprint-dark` is parked.** It stays registered, selectable via `themeId`, and must keep
  passing typecheck and tests (the per-theme contrast and font-coverage tests run for every
  theme). New primitives are visually reviewed only in the default theme (`still:primitives`);
  check `blueprint-dark` on demand with `still:compare blueprint-dark --only <ids>`. The Studio
  UI's dark mode reads its colours (and its light mode `drafting-paper`'s) through
  `scripts/studio-palette.ts`, with studio-only overrides; neither video theme changes for it.
- **Use the helpers, not raw values:** `tintFor`/`semanticTint` (soft fill, border, glow),
  `semanticFill(theme, semantic, alpha)` for any semantic wash, area or track at a primitive's
  own strength (colour from `tint.fills` when the theme overrides it; never
  `withAlpha(tint.base, …)`), `textCss`, `safeAreas`.
- **Safe areas** come from per-platform exclusion zones (`topBar`, `actions`, `bottomInfo`: rects
  where Shorts/Reels UI covers the video). `safeAreas(theme)` derives a centred HUD band, stage
  and subtitle band from their union, plus `avoidZones` inside the stage that text and key
  elements must stay out of. The stage's top headline band is reserved only where a headline
  shows, sized for its lines: `headlineBands` / `stagesWithHeadline` hold one per line count up
  to `HEADLINE_LINES` (2), and a `continuesPrevious` chain gets the band for the most lines any
  of its headlines wraps to (`hud/headline-band.ts`: `chainHeadlineLines`, `wrapText` at the
  headline's room; `boardFor` / `headlineBandFor` in `layout/format.ts`; the layout sizes the
  board with it and the HUD draws the headline in the same band; `stageForBeat` is the per-beat
  read). The bands are theme data (`safeArea`): `hudBand`, `subtitleBand`, `subtitleLift` (room
  between the subtitle band and the highest bottom info) and `headlineBand`, a fixed height or
  `lines` (`space.xs` under the HUD band, `space.sm` around the text); the card format keeps its
  own headline band (`safeArea.card`) and uses the full subtitle band. The default theme's are sized to what they draw (`safe-area.test.ts`
  recomputes them: HUD 194 = the strip title block + xs; subtitle 97 = one line + 2 sm, lifted
  24 so the line sits 40 px above Shorts' caption area; headline 89 / 138 px of the stage for 1
  / 2 lines), giving the board 936×1145, 936×1056 or 936×1007; `blueprint-dark` (parked) keeps
  the fixed 200 / 140 / 180. Calibrate zones with `calibrate:safe-area <shorts|reels>` against a
  screenshot in `public/calibration/` (gitignored, as are the `docs/safe-area/*-check.png`
  outputs: they show other creators' videos).
- **Series accents are data**, passed in as props, and adapt to the theme: draw them as
  `seriesAccent(theme, stored)` (`theme/accent.ts`: `resolveAccent`, then `accentFor`, which
  moves OKLCH lightness toward the ink until the accent meets `minimumContrast.text` on the
  background; a passing accent comes back unchanged). `SpecLayers` resolves it once, so the top
  bar, step tracker, chapter number and subtitles all get the adapted colour.
  `checkAccentContrast` reports contrast; the swatch board shows stored vs adapted.
- **Fonts** are committed `.woff2` files with their OFL licences in `public/fonts/`, loaded with
  `loadThemeFonts(theme)` (`@remotion/fonts` + `staticFile`). Never load fonts from the network.
  They are subsets of pinned, checksummed sources (`scripts/font-sources.ts`), rebuilt with
  `fonts:subset`. A role's `bundledFallbacks` (Inter) supply glyphs its font lacks (arrows, ✓ ✗,
  ₹); they name other roles or `glyphFallback`, a bundled face that is not a role (Inter in
  `drafting-paper`). Iterate faces with `bundledFonts(theme)`, not `FONT_ROLES`; `src/fonts/font-coverage.test.ts` reads each file's character map and fails when a role's
  stack misses any glyph in `REQUIRED_CODE_POINTS` (`src/fonts/glyphs.ts`).
  **Measuring text:** size hints and the checks measure real glyphs: `approxTextWidth` (size
  hints, `wrappedRows`) is `textWidth` rounded up, and `textWidth` decides whether a line is
  cut off (`src/fonts/measure-text.ts`): real glyph advances from `src/fonts/metrics.generated.json`,
  through the role's fallback stack, case transform and letter spacing, kerning ignored (errs
  slightly wide). Regenerate it with `gen:font-metrics` after `fonts:subset` or a theme font
  change; a test fails when it is stale.
  **Exception: KaTeX.** `formula_card` imports `katex/dist/katex.min.css`, so Remotion's webpack
  bundles KaTeX's own font files from the pinned `katex` package (still never the network);
  `useKatexFonts` delays the render until they load. Do not add other CSS-bundled fonts.
- All `remotion` / `@remotion/*` packages must share one exact version in the catalog.

### Spec compositions

- **`VideoFromSpec`** renders a whole `RenderableVideoSpec`; **`BeatFromSpec`** renders one beat
  (`beatId`), cut from the same global timeline, so its frames match the full video, except that
  a transition into the beat is shown as a cut (the previous board is not drawn). Props are
  plain JSON (`src/compositions/props.ts`): `spec`, `series` (label + accent), `channelHandle`,
  `audioSrc`, `fps`.
  Remotion's `schema` prop is not used (Zod 3 vs 4); `calculateMetadata` validates the spec with
  `validateRenderableVideoSpec`, throws its structured errors, and sets duration and fps.
- **`audioSrc` is a URL** (http(s) or `staticFile()`), never a filesystem path: Remotion renders
  in a browser. `null` renders silently (preview before TTS). The render service always passes
  `null` and muxes the narration with ffmpeg afterwards. `draft: true` draws the "DRAFT" badge.
- **Timing is seconds in the spec, frames only in the renderer.** `effectiveTiming(spec)` and
  `resolveAnchorSec` live in `packages/shared` (the worker needs them too); `src/timing/frames.ts`
  converts to frames at the composition's fps (final 30, draft 15). Without `spec.timing`, timing
  is estimated at 2.6 words/sec. Event frames are always recomputed from word timings; the
  `timing.events` cache is never read. A beat's `endSec` is the end of its narration; silence
  before the next beat's `startSec` (gap, landing hold) keeps its scene on screen, and the video
  ends at `timing.endSec` (else `END_TAIL_SEC` after the last beat). `sceneEndSec(timing, beat)`
  (next beat start or video end) is when a scene leaves the screen: highlights clear by it and
  `draw_cut_short` measures against it.
- Beat `<Sequence>`s tile the video with no gaps (each runs until the next beat starts). A beat
  transition (`events/transitions.ts`: `sceneSpans`, `transitionView`) overlaps the outgoing
  scene's span by `TRANSITION_SEC` (fade, slide, zoom-in, zoom-out); `BeatScene` draws the scene
  through the view, clipped to the board area (HUD, subtitles and audio are untouched). A
  semantic zoom does not overlap: the outgoing camera pushes into `zoomFrom` (focus moves to it)
  over its last `ZOOM_PUSH_SEC`, then it cuts and the new board settles.
- Studio previews both compositions with `fixtures/rate-limiter.json` (no timing layer), and the
  primitive boards `PrimitivesBoard` and `SpatialFlowBoard` (`VideoFromSpec` over
  `fixtures/primitives-board.json` and `fixtures/spatial-flow-board.json`: one beat per primitive
  with every action and part action it supports), plus `InsetRevealBoard`
  (`fixtures/inset-reveal-board.json`). Each board is a valid Short (≤ 90 s), so a new
  batch of primitives gets a new board, listed in `primitiveBoardSpecs` (`fixtures/index.ts`).
  Pattern boards (`PatternFlowBoard`, `PatternDecisionBoard`; `patternBoardSpecs`) have one beat
  per pattern with every anchor, and no scene `layoutMode` (each beat takes its pattern's).
  `LayoutModesBoard` / `LayoutModesBoardCard` (`fixtures/layout-modes-board.json`, the second
  via `withFormat`) have one beat per layout mode, with pins, a ring, a bracket, an inset, a
  footnote and one `continuesPrevious` chain. `TransitionsBoard`
  (`fixtures/transitions-board.json`) has one beat per transition, including the semantic zoom
  from "Redis server" into its "hash table", plus a focus event, held and default highlights, a
  scan, a lock / release and an overlay taking focus. `allFixtureSpecs` lists every fixture spec.
- **Golden fixtures** (`fixtures/golden/`, `goldenFixtures`; Studio: `GoldenRateLimiter`,
  `GoldenStrawberry`) are complete hand-authored Shorts with estimated timing, one per series,
  held to the agent-output bar: no validation or layout warnings in `full`
  (`catalog/golden-fixtures.test.ts`). They are the visual regression set:
  `apps/studio/scripts/golden/golden.visual.ts` (`test:visual`, its own Vitest config, not part
  of `pnpm test`) renders each through the render service (`renderStills` at the default draft
  preset, then `renderDraft`) and compares every beat's still with
  `apps/studio/golden/<fixture>/<beat>.png`: a pixel differs past 24/255 on any channel, an
  image fails past 20 differing pixels (`image-diff.ts`; one changed glyph is ~60). Failures
  write the still and a red diff image to `<DATA_DIR>/visual/<fixture>/`. After an intended
  visual change, refresh with `UPDATE_GOLDEN=1` and review the PNG diff before committing. The
  saved images are macOS renders: same-machine runs are byte-identical, other platforms are not.
  PNGs go through the bundled ffmpeg (`png.ts`: `image2` + `rawvideo`, as the build has no
  `rawvideo` format).
- **HUD** (`src/hud`): top bar, step tracker, hero metric pill, chapter header, story clock and
  headline. Slots come from `hudLayout(theme)` (derived from `safeAreas`); what each part shows at
  a frame comes from pure functions in `hud-state.ts`. Parts are toggled per video in `spec.hud`
  (a part without data is not drawn). The story clock draws its values by unit
  (`heroMetric.storyClock.unit`, `storyClockUnit` in shared; `formatClockValue`): `sec` as a
  clock (m:ss), `count` as a whole number grouped for the theme's `numberLocale`; a clock without
  a unit is a count when a label writes its start or end value ("256 byte values"), else seconds. Chapter header and step tracker default to `auto`, which
  `resolveHud` resolves from `story.devices` (`question_chapters` → header only, else tracker
  only); an explicit true/false is a user override and wins. Every HUD animation starts at a frame
  resolved from a word or beat-edge anchor (`headline.at`, chapter and beat starts).
  **Step tracker** (`StepTracker.tsx`): `StepMarker` draws a dot per step (plus `STEP n/N` in
  the bar style) on the metric row; `StepName` draws only the current step's name on the chapter
  row below, which it shares with nothing but the story clock. With the chapter header on, the
  header takes that row and the name is not drawn. In both styles the metric row holds the step
  marker (or nothing) and the hero metric; the chapter row holds the chapter header or the step
  name and the story clock.
  The theme's `hud.style` picks how the same data is drawn (`Hud` dispatches; `useHudModel` is
  shared): `bar` (blueprint-dark, `BarHud`) or `title-block` (drafting-paper, `TitleBlockHud`):
  a ruled title block (`SERIES · TOPIC` over `SHEET n/N | REV A | handle`; a part's spec shows
  PART n/N in the REV cell, `revisionLabel(meta.part)`, cut at `revisionSlot` (the row less the
  other cells at their widest) and checked by `hudTextWarnings` at `$.meta.part`; SHEET is the step
  tracker's label), the step dots beside the hero metric as a dimension (`DimensionMetric`), then
  the chapter header (or the step name) beside the story clock; rows `xs` apart so they fit the
  HUD band. Its slots come from `titleBlockLayout(theme, variant)`. `TitleBlock` has a
  `header` variant (the title in display type over the cells): with `meta.format: "card"`, `Hud`
  draws it in every theme, with the same chapter / metric and clock rows, in the card header
  region (`formatAreas`); the headline goes under the window. `CardViewport` draws the window as
  a ruled viewport (thin ink border, a label cell top-left: the chapter name while the chapter
  header is on, else `DETAIL A`); the board sits inside it, below the cell (`viewportBoard`). `still:compare` renders it as the
  `rate-limiter-card` target.
  - **HUD text never truncates silently.** Every HUD text that can be cut (ellipsis or line
    clamp) has a pure slot width (`hud-slots.ts`: `barSlots`, `titleBlockSlots`): its row less
    the measured width (`textWidth`) of what shares the row (dimension, story clock at its
    widest point value, handle). Components cap the text at that slot (`maxWidth`;
    the text itself is `flex: none`, except the chapter header, which stays `flex: 1` so its box
    does not clip the last glyph's antialiasing), and `hudTextWarnings(spec, theme, { seriesLabel,
channelHandle })` measures the same strings (`subjectText`, `chapterHeaderText`, the step
    name) against the same slots: `text_truncated` at `$.meta.title` (top bar,
    strip subject, card header title in `TITLE_LINES`), `$.story.chapters[i].question|title`
    (chapter header, step name, card viewport label) and
    `$.script[i].headline.text` (`HEADLINE_LINES`, greedy wrap at spaces: `wrapText`). The run
    context is required (the series label and handle are not in the spec); the Curator runs it
    next to `specLayoutWarnings`. A new HUD text that can be cut needs a slot and a check.
    Every `text_truncated` message (HUD and layout) states its room in px and about how many
    characters fit (`describeRoom` / `roomInChars` in `src/fonts/measure-text.ts`, from the
    style's real advances over a sample phrase), so a model can act on it. When something shares
    the text's row (the handle, the story clock: `RowShare`s on `barSlots` / `titleBlockSlots`,
    the same list the slot is computed from), the message names each and the px it uses. The
    hero metric is checked against its row too (`metric` slot: the row less the step marker and
    the pill or dimension chrome), at `$.story.heroMetric`: it is drawn whole, so too long runs
    into the marker.
    `CHAPTER_TITLE_MAX_CHARS` (shared; in the chapter title's schema description) is what the
    narrowest chapter-title slot of the default theme holds (the card viewport label); a test
    recomputes it. `HERO_METRIC_MAX_CHARS` (label and value together; in their schema
    descriptions) is what the default theme's metric row holds beside a 5-step marker, and
    `TITLE_MAX_CHARS` what its subject line holds after the longest seeded series label; tests
    recompute both. The Director's title hint is per series: `titleRoomChars(theme, label)`
    (`hud/title-room.ts`, the same slots `hudTextWarnings` measures: 44 after "SYSTEM DESIGN · ",
    55 after "AI · ") goes into `DirectorInput.titleMaxChars` and the user message's `title` line.
- **Ending card** (`src/ending`): drawn by code from `story.ending` (spec card lines, the series
  label with `#<seriesNumber>`, the CTA), like the headline and footnote; agents never place it.
  It shows when the ending has lines or a CTA (`hasEndingCard`), enters on the first word of the
  final beat's last sentence (`endingStartSec`, `sentenceStartIndexes` in shared; without word
  timings `ENDING_FALLBACK_SEC` (2.5 s) before the beat's narration ends) and holds through the
  end tail. While it shows the board layer **clears**, not dims (`endingBoardOpacity`: it eases
  to 0 over `ENDING_CLEAR_SEC`, a `dim` action's duration), and the headline stops (`cuesUntil`),
  so the card's final state sits on a clean sheet: a board kept at 30% read through the card
  while its own fill was still drawing on, and earlier elements showed inside its rows. The
  board is clear before the card's text appears (`ENDING_CLEAR_SEC` <
  `ENDING_TEXT_START_SEC` = `DRAW_STROKE_SHARE` x `ENDING_DRAW_SEC`; `ending-dim.test.ts` pins
  the order). Geometry is pure (`ending-layout.ts`): over the board, clear of
  avoid zones (`endingRegion`), fixed row heights (header cell; one `chapter`-style line per spec
  card line beside its number; the CTA in `body`, up to `ENDING_CTA_LINES` (3)). Title-block
  themes draw a ruled table that draws on with the pen over `ENDING_DRAW_SEC`; bar themes a plain
  raised card that fades in. `hudTextWarnings` checks both texts (`text_truncated` at
  `$.story.ending.specCard.lines[i]` and `$.story.ending.cta`). `beatKeyFrame` keeps the final
  beat's still before the card.
- **Subtitles** (`src/subtitles`): word-by-word karaoke captions in the format's
  `subtitleBand` (`formatAreas`; card uses the full format's, so both caption on the same line):
  fixed, never following the board or the card window (`Subtitles.test.tsx`). `buildSubtitleCues(spec, theme)` (pure,
  exported through `catalog`) is the single source for the burned-in captions and the SRT.
  Cues are one line of at most `MAX_CUE_WORDS` (4) words, never spanning two beats, split
  (`chunking.ts`) at pauses longer than `PAUSE_BREAK_SEC` (0.25 s, on the speech-trimmed word
  timings), then after sentence and clause punctuation (a lone word joins a neighbour), then by
  cost: few chunks of about 3 words, none ending on a word that leans on the next (articles,
  prepositions, conjunctions, a number before "thousand"), each fitting the band by `textWidth`.
  A cue shows from its first word to its last word's end + `CUE_LINGER_SEC`, clamped to the
  next cue and the scene end. Words are the narration tokens as written ("JSON"), never TTS
  respellings, placed at measured offsets so the line never reflows. Glow themes draw the
  current word in the series accent; mark themes keep ink and slide the `FocusUnderline` band
  (`underlineBandCss`) under it over `WORD_SLIDE_SEC` (80 ms). Nothing is cut: a word wider
  than the band gets its own cue drawn scaled down, and `subtitleWarnings` reports
  `subtitle_word_too_wide` at `$.script[i].narration` (the Curator runs it with the HUD and
  layout checks).
- **Scene layer** (`src/scene`): `beatWorld` (pure) collects a beat's elements, expanded
  patterns and everything inherited through `continuesPrevious`, each with the events that act on
  it (resolved by the event engine, below) and its focus keys; `BeatScene` draws them with their registered components (through `WorldItemView`, which
  the primitive sheets share). Unknown ids and invalid props are drawn as red, hatched error
  markers, never as content. Placement comes from the layout engine (`specLayout`, below):
  each item at its placed rect, drawn in its own box px and scaled, under the beat's camera.
  - **Overlays** (`layer: 'overlay'`: `inset_panel`, `statement_card`) are placed centred in
    the board frame above it (`scene-layers.ts`: `splitLayers`). While one shows, focus moves to
    it and its children and the board dims through each element's `dimmed` (the focus track);
    there is no scrim layer. At most one should show at a time (`overlay_overlap`).
  - **Containers:** elements a primitive points to with a `contains` element ref (an
    `inset_panel`'s `children`) are nested under it by `beatWorld` and drawn inside it, never
    focus-dimmed with the board. A child's presence is multiplied by its container's (`containedState`), so it
    enters and exits with it; it keeps its own events.
  - **EXAMPLE stamp** (`scene/example-stamp.ts`, `ExampleStamp.tsx`): on a beat whose plan
    marks `exampleNumbers` (a research number from another source, or an invented
    `exampleValues` number), code draws a small "EXAMPLE" stamp (title-block themes: a ruled box in
    muted ink; bar themes: a soft pill), fading in with the footnote. It sits right-aligned in a
    band the layout reserves at the top of the board frame for every chain with such a beat
    (`ChainLayout.stamp`), left of any avoid zone in the band, so it never covers the board;
    labels need no "e.g." of their own.
  - **Source footnote:** a beat's `script[].source` is drawn as "Source: …" in the footnote
    style at the board frame's bottom-left (`source-footnote.ts`), fading in 0.3 s after the beat
    starts. The layout reserves its line for the whole chain when any beat in it has a source
    (`footnoteLine`). Required whenever a beat shows a real incident or a sourced number (agent
    prompts enforce it). `SOURCE_MAX_LENGTH` (58) is what fits after "Source: " on the narrowest
    footnote line of any theme and format at the footnote style's average advance (a test
    recomputes it); a shorter line of wide glyphs can still be cut, which warns
    `text_truncated`.
- **Layout engine** (`src/layout`, React-free, exported through `catalog`):
  `layout({ items, mode, focus }, theme, { rect, avoidZones })` places one board; `specLayout(spec,
theme)` lays out a whole spec, memoised per spec object and theme (never per frame) and
  deterministic. Pipeline: `analyse` (units = elements with their pins as one cluster; links =
  connectors) → the mode's `place` (from `LAYOUT_MODE_DEFINITIONS`, composed from `blocks.ts`) →
  `separate` → label room (`link-room.ts`) → followers (`relations.ts`) → `fit` (one board scale
  ≤ 1, centred).
  - **Label room** (`widenLabelledGaps`, reliability-1 fix 10): a link whose primitive declares
    `linkLabel` (a connector with a label: its width and `rise`, how far its top reaches above
    the line's middle) gets room between the units it joins, whatever the mode arranged: side by
    side (rows overlapping), the label's width plus `space.sm` on each side; one above the other,
    twice its rise less `TEXT_COVER_GRAZE_PX`. A short gap is opened by inserting space at the
    second unit's near edge (every unit from there on moves, routes and guides with them), so
    nothing comes closer to anything. Not for links a mode routes itself (swimlane messages:
    their labels have rows) nor on a board with a background (a map's positions are places).
  - **One placement per `continuesPrevious` chain** (over all its elements), so continuing beats
    keep every position; mode and focus come from the chain (a continuing scene's own mode is
    ignored with `layout_mode_ignored`). **Each chain gets a camera track** (`camera.ts`,
    `camera-track.ts`): a uniform zoom (1 to `MAX_ZOOM` 1.6) and pan of the board layer framing
    the elements visible in each beat, biased to its focus, kept in frame and clear of avoid
    zones; a key at each beat start (the chain's first settled, later ones easing over
    `CAMERA_EASE_SEC`) and at each `focus` event, plus a semantic-zoom push (`zoomCamera`, past
    filling the frame). `BeatScene` reads `cameraAt(track, sec)` in global seconds.
  - **Frames are parameters** (`formatAreas(theme, format)`): `full` = the stage (or the stage
    below the chain's headline band, `boardFor`); `card` = a 16:9 window under the header region, clear of every
    exclusion zone (narrowed if needed). Avoid zones are hard: a board that hits one is slid out,
    shrunk (the same arrangement, `SHRINK_STEPS`: 2% steps to 30% smaller) or re-arranged beside
    / above it, the largest clear scale winning (`chooseClear`). Modes pick orientation from the
    frame (pipeline top-down in tall frames, left-right in wide); an orientation whose units still
    overlap after `separate` loses to one whose units do not, else the fit keeps the other
    orientation if it is clearly larger (5%). Both keep a taller frame from adding a warning
    (`layout/reliability-2.test.ts`: reliability-2 run 7's two boards, from
    `fixtures/eval/taller-frame.json`, and every fixture spec stretched).
  - **Sizes:** preferred size hints at board scale; focus elements and `center`/`hub` zones ×1.2
    (`FOCUS_BOOST`). Below 18 px labels (`minReadableScale`) a board gets `text_too_small`.
  - **Primitive hooks** (registry data, no id switches): `layoutRole` (`background` map_base;
    `path` connector, packet_stream; `frame` grid_overlay; `ring` radius_ring; `span` bracket) and
    `contentInset` (containers size from their children and lay them out in their own box:
    `PlacedItem.children`), and `textRects` (text drawn outside the body, e.g. a ring's rim
    label or a connector's label, which gets its placed `path`; the layout warns `text_covered`
    when an element reaches more than `TEXT_COVER_GRAZE_PX` into it), `linkLabel` (above), and `clippedLines` (lines
    drawn on one line and cut off, by ellipsis or clip, past a room computed from the box:
    `node_card` subtitle, `data_block` fields, `segmented_time_bar` labels; the component cuts
    at the same room function), and `partRects` (where each part is drawn, in box px: `slot_grid`
    shares `slotRects` with its component). A `radius_ring` grows to
    enclose its `encloses` elements and their side pins. Relational components get `path` (box px, layout output) and draw
    `standalonePath` only on sheets.
  - **Connector routing** (`routing.ts`): a connector stays a straight edge-to-edge line when it
    crosses no element or pin box; otherwise it takes the shortest orthogonal candidate that
    crosses nothing (straight orthogonal, two L-shapes, Z-shapes through every channel between box
    edges and around the outside; each bend costs 40 px, ties keep candidate order), with rounded
    corners. Followers are placed twice so routes also avoid midpoint pins. `packet_stream` reuses
    the route; midpoint pins sit beside the middle of the segment holding its midpoint (the free
    side). `connector_crosses` means no candidate cleared.
  - **Mode details:** `centered_focus` and `hub_spoke` put the others above and below the
    middle in a tall frame (beside it in a wide one), all on the free side when only one of the
    middle's top and bottom holds pins; only when a link joins the middle to them and its pins
    sit on one axis do they take the other axis (`arrangement`). `stacked_list` puts the link gap (room for a label or midpoint pin)
    between two rows a link joins, the plain gap elsewhere; each `versus_split` half lists the
    units a link from the shared row reaches first, so no route from the shared row crosses a
    unit above them; a zone-less stat card in `versus_split` goes in the shared row.
  - **Room warnings say what to change:** `text_too_small` names the widest units at full size
    and what is pinned to their sides (`roomTakers`); on a continuing beat, `text_too_small` and
    `too_many_elements` in an earlier beat of its board say only its additions can change, and
    that pinned elements are not counted as elements.
  - **Brackets over parts** (`layout/part-span.ts`, reliability-2 fix D): a `bracket` with
    `parts` of its one target sits where its brace groups only those parts (`partSpan`, from the
    target's `partRects`): under the target when nothing else of it lies between the parts and
    the brace, else above it (run 8: p1-p3, the first row of a two-row `slot_grid`); its
    `PlacedItem.span` (`SpanPlacement`, passed to the component as `span`) says where the brace
    runs in its box and on which side the parts are. When neither side works (p1 and p3 of a
    row), or the target has no `partRects`, it is drawn under the whole target and the layout
    warns `bracket_spans_other_parts` (repaired, blocking) naming the parts it would also span.
  - **Pins:** `tag`, `counter`, `timer_ring` and `callout` take `pin: { to, side }` (`top`,
    `bottom`, `left`, `right`, or `middle` of a connector: beside its midpoint). The layout keeps
    them on that side of their host wherever it goes; unresolved pins get `pin_unresolved`.
    Reliability-2 fix E: a primitive with `hostsPins: false` (`stat_card`: a tag there reads as
    a property of its number) hosts none: the registry warning `pin_host_refused` (repaired,
    blocking; `pinHostWarnings`, `catalog/relation-checks.ts`, naming the board's hosts) and the
    layout places the tag on its own (no second warning). **Pins share places over time**
    (`layout/pin-slots.ts`: `presenceSpans` from each item's events, an exit counting until it
    has played out; `Analysis.presence`): pins on one side of a host, or on one connector's
    middle, never on screen together share a place, so a pin that exits frees its room for one
    pinned there after it (`slotted` in the cluster, `pinObstacles` for midpoint pins), and
    `overlap` skips such pairs. **Several midpoint pins on one connector:** `besideLine` tries
    the other side of the line, then one pin's length along it each way (`ALONG_STEPS`), and
    `linkGap` reserves three pin lengths for a connector needing 3-6 places (one holds two).
  - **Warnings** (`LayoutWarning`; `specLayoutWarnings(spec, theme)` gives `{ path, code,
message }` for the Curator): `too_many_elements` (mode `maxUnits`), `text_too_small`,
    `overlap`, `connector_crosses`, `text_covered`, `unknown_zone`, `unknown_layout_mode`, `layout_mode_ignored`,
    `pin_unresolved`, `bracket_spans_other_parts`, `avoid_zone`, `key_element_too_small` (`key-size.ts`, advisory: a placed
    solid component, a `zoomable` primitive such as a card or an icon, whose longer side is under
    `keyElementMinPx(theme)`: the theme's icon side at `minReadableScale`, 69 px by default, a
    lower bound beside `text_too_small`; run 1's b2 icons were 73 px), and
    `text_truncated` (`text-fit.ts`: a `clippedLines` line
    wider than its room at the placed box, container children included, or a beat source wider
    than its chain's footnote line; measured with `textWidth`; the path points at the text
    itself, e.g. `$.scenes[3].elements[1].props.subtitle` or `$.script[1].source`, or at the
    pattern instance). Never truncate text silently: a primitive that cuts text must declare
    `clippedLines` (HUD text: `hudTextWarnings`, see HUD). Tests run the invariants (no
    overlaps, inside the frame, clear of avoid zones, camera bounds, no `text_truncated`) over
    every fixture beat in both formats.
- **`src/dev/` is for temporary stand-ins** (none today). `src/dev/dev-layers.test.ts` keeps the
  replaced ones (`DevBeatPreview`, `DevSubtitles`) from coming back.

### Primitives and patterns

- **Registries:** `src/primitives/registry.ts` (`PRIMITIVE_DEFINITIONS`) and
  `src/patterns/registry.ts` (`PATTERN_DEFINITIONS`). Catalogues, prompts and
  validation read only from them. They are React-free and exported, with validation and the
  catalogue builders, as `@explainer-studio/renderer/catalog` for the worker and server.
- **A primitive** is `primitives/<id>/definition.ts` (`definePrimitive`: id, family, strict Zod
  props schema, supported actions, `sizeHints(props, theme)`, LLM description with summary, when
  to use and when not to, one example, `assetRefs(props)` if it references assets,
  `elementRefs(props)` if it points to other elements, and `parts` if events can address its
  parts) plus its
  component, wired in `primitives/components.ts` (typecheck fails when a registered id has no
  component). Building the registry rejects duplicate or non-slug ids and examples that fail their
  schema. Every primitive needs a beat on exactly one primitive board using each action and part
  action it supports (a test enforces it; `exit`, `recover` and `release` once per board), and a sheet in `docs/primitives/`
  (`still:primitives <id>`; sheets shrink their panels to fit up to 10 events).
- **Shared pieces:** `common-props.ts` (semantic, asset id, one-line text, part list and element
  ref schemas; screen text (`lineText`, `screenString`) is trimmed, except that `beatWorld`
  first shows a leading or trailing space as "␣" (`showEdgeSpaces`, U+2423, a required glyph)
  when the beat's script has that exact text with the space, in a tag or a narration quote
  (`scene/edge-spaces.ts`: `scriptEdgeTexts`, `withScriptEdgeSpaces`), so the tokenizer's
  " Paris" stays distinct from "Paris" while an accidental "Shared store " is trimmed), `surface.ts` (card surface), `badge.tsx` (corner badge; `SMALL_BADGE` on small
  cards), `motion.ts` (reject shake), `typing.ts` (typing rates), `geometry.ts` (polylines,
  arrowheads, `smoothstep`, `catmullRom`), `overlay.ts` (`riseView`, `zoomView`, `growView`
  entrances), `reveal.ts` (lines that draw on `enter` instead of fading in) and
  `svg-marks.tsx` (cross and pin marks). Prefer them over per-primitive copies.
- **Enter style goes through `src/draw`, never per primitive.** The theme picks `enter.style`:
  `fade` (blueprint-dark: the usual fade and grow-in) or `draw` (drafting-paper). With `draw`,
  `beatWorld` (given `{ theme }`, and on boards the placed layout) runs `events/draw-order.ts`:
  every whole-element `enter` becomes a draw (`ElementEvent.drawSec`: outline length at
  `PEN_SPEED_PX_PER_SEC`, clamped to `DRAW_MIN_SEC`–`DRAW_MAX_SEC`), after stagger and scans; a
  follower (pinned, contained, or a `follows` element ref such as `packet_stream.along`) enters
  at max(its own enter, its host's draw end), or at that end when it has no enter of its own. A
  draw enter is present at once and exposes `state.draw` (`stroke`, then `fill`). The one shared
  layer, `DrawReveal` in `WorldItemView`, strokes the primitive's `outline(props, box, theme)`
  shapes on (dash offset) and fades the component in with `fill`; without an outline it fades
  in with `progress`; lines (`layoutRole: 'path'`) draw themselves via `revealState`. Outlines
  trace the CSS border exactly (`borderOutline`: inset by half the width, radius less half;
  cards use `cardOutline` next to `cardSurfaceCss`), and the layer is gone once the draw ends,
  so a settled frame is identical to the fade style (`draw.test.tsx`). Parts keep the fade. The
  title block and card viewport draw on once from frame 0 over `HUD_DRAW_SEC` (`hudDraw`,
  `DrawOutline`, `DrawRule`). Sheets move a panel to the latest draw end before the next
  moment (`settleDraws`).
- **Emphasis goes through `src/emphasis`, never per primitive.** The theme picks
  `emphasis.style`: `glow` (blueprint-dark) or `mark` (drafting-paper: a highlighter swipe in the
  focus fill, outlines and lines regular → bold while highlighted, an ink ripple on pulse).
  Components use `emphasisShadow`/`emphasisFilter` (glow), `emphasisStroke`/`emphasisLineWidth`
  (outline and line widths), and draw `BoxMark` (first child of an element styled with
  `markHostCss`), `LineMark` (under an SVG line) or `PointMark` (behind an SVG marker) with
  `markLevels(state)`. Cards and spatial containers pass `size` to `BoxMark`: above
  `MARK_FRAME_MIN` (360 px on either side) a highlight draws a frame band along the border
  instead of a full swipe; text-like elements (counter, tag, icon) always get the swipe. A
  `reject` ends a held highlight on that element or part (`elementState`), in every theme. All of them are no-ops in glow themes, so blueprint-dark output stays
  byte-identical. `EMPHASIS_THRESHOLD` decides "is emphasised" for label colours and z-order.
  Text or numbers drawn in `semantic: focus` (counter, counter_transition, stat_card value,
  timer_ring time, hero metric, story clock, focus headline) wrap their text in
  `FocusUnderline`: in mark themes a resting highlighter band behind the lower 45% of the text
  (`wrap` for text that breaks across lines), replaced by the swipe while highlighted (pass
  `highlight={state.highlight}`); it renders the bare text in glow themes.
  Glows that are not emphasis (packets, the route line, tags) stay plain `tint.glow*`.
- **Descriptions name only registered ids**, in backticks (a test checks that every backticked
  word is a registered primitive, an action, a part action or a prop). Example strings use
  `<example-…>` placeholders; ids that must be slugs (part ids, element refs) use
  `example-…`.
- **Example text is invented.** Fixture text (narration, labels, names, ids, sources) and
  catalogue text (descriptions, param hints, examples) is made up for this project, never taken
  from the reference breakdowns or their videos (no scenarios, names, labels or numbers lifted
  from them; see Originality in the design doc). Agents read the catalogue and copy from it.
- **Components receive only `{ theme, props, box, state }`** (plus `path` for relational ones,
  `children` for containers), never events or anchors. `state`
  comes from `elementState(events, frame, fps, focus)` (`primitives/element-state.ts`): `presence`,
  `emphasis` (held highlight or pulse bump), `highlight` (the held highlight alone), `dimmed`, per-action `actions[action]` progress and `elapsed[action]` seconds (both
  0 while the element's first such event is still ahead, absent when it has none),
  `runSec[action]` (below), `starts[action]` (how many occurrences have started, for components
  that step once per occurrence) and `parts` (below). It is the single place events become state.
  An element is present from the start unless its first `enter`/`exit` is an `enter`, so it can
  exit and re-enter.
- **Event engine** (`src/events`, React-free). `presets.ts` holds every timing and strength
  constant: per-action duration and easing (none overshoots), group stagger, highlight lead,
  camera and transition times, and the dim strengths: `DIM_FADE` (0.7: an explicit `dim`, the
  board behind an overlay) and the lighter `FOCUS_DIM_FADE` (0.45: out of focus, reaching
  components as `dimmed` = `FOCUS_DIM_LEVEL`, so neutral text keeps `DIMMED_TEXT_MIN_CONTRAST`,
  3:1, in every theme; `theme/dim-contrast.test.ts`). Muted text keeps
  `DIMMED_MUTED_MIN_CONTRAST` (2.5:1): `WorldItemView` draws a dimmed element with
  `dimmedTheme` (`primitives/muted-text.ts`), whose `ink.muted` moves toward the primary ink
  just enough at that dim level (`mutedText`; drafting-paper out of focus: #696D74 to #4F5359;
  unchanged where it already passes and when undimmed), so no primitive handles it itself. Components use `dimOpacity(state.dimmed)`,
  never a literal. `resolve.ts` turns anchored scene and pattern
  events into per-element events: a default stagger for groups (several targets, an instance,
  several parts; enter, exit, highlight, dim, pulse), `params.stagger: 'scan'` for a one-by-one
  sweep (any action; parts in the element's own order; ≤ 2 s and never past the beat's next
  event), a highlight 0.2 s before its word that clears by the time its scene leaves the screen
  (`AnchoredEvent.sceneEndSec`, so it stays on through a gap or landing hold) or the next focus
  change (`untilSec`) unless `params.hold`. `focus.ts` is the focus track: the beat's `focus`,
  `focus` events (an engine action, valid on any target; never delivered to elements) and
  overlays give each element a focus track (`focus` and `overlay` keys); out of focus means
  `dimmed`, lifted while the element is highlighted, but the overlay dim is never lifted.
  Followers (pinned, contained) share their host's focus. A primitive with `focusDim: 'never'`
  (`stat_card`), and what is pinned to or contained in it, is never focus-dimmed (an explicit
  `dim` and the overlay dim still apply), so a number the beat showed stays readable. `params.ts` reads and validates
  `hold` / `stagger` (`invalid_event_param`: `hold` off a highlight).
- **Fail → recover.** A `reject` is held until a later `recover` on the same element or part;
  nothing else ends it (highlight, enter and pulse leave it red; lock is separate). Once a
  recover starts, `actions.reject` reads 0, so components drop their problem look without code
  of their own, and the element plays a short settle bump (emphasis; a ripple in mark themes via
  `markLevels`) in its own colour. `definePrimitive` adds `recover` wherever `reject` is
  supported (`withEndings`, element and parts); definitions never list it. Boards exercise it once
  per board, like `exit`.
- **Lock → release.** The same rules for `lock`: held until a later `release` on the same
  element or part (only that ends it), which fades `actions.lock` back to 0 with the same settle
  bump. `withEndings` adds `release` wherever `lock` is supported. `recover_without_reject` and
  `release_without_lock` warn on an ending with nothing held before it.
- **Parts.** A primitive with `parts: { actions, ids(props) }` (slots, cells, zones, queue
  items, route stops, time segments) lets an event act on named parts: `params.parts: [<id>…]`
  with exactly one target. Those events drive only `state.parts[id]` (read it with
  `partState(state, id)`, `IDLE_STATE` when no event names the part), under the same rules as the
  whole element; the other events drive the element. Verbs map to existing actions, never new
  ones: pick/take → `exit` on the part, put back → `enter`, claim → `lock`, free → `release`,
  turn red → `reject`, back to normal → `recover`,
  change state (a button's label, a jumpy route smoothing) → `morph`. Optional parts work too: a
  `node_card` with a `role` has the part `role` (move a role: `exit` it on the old holder, `enter`
  it on the new one); a primitive whose `ids(props)` is empty has no parts to address. The
  catalogue lists `partActions`.
- **Element refs.** Props that point to other elements (`connector.from/to`,
  `packet_stream.along`, `grid_overlay.over`) are declared by `elementRefs(props)`, optionally
  limited to certain primitives, to some of the target's `parts` (`bracket.parts`), marked
  `contains` (drawn inside this element; see Containers), a `pin` side (see Layout engine), or
  `follows` (it draws only after the target has, in the `draw` enter style). The layout engine
  turns them into geometry.
- **`elapsed` is measured on the global timeline**: `frame / fps` minus the event's unrounded
  resolved seconds (`ElementEvent.sec`), so a beat cut, a draft (15 fps) and the final (30 fps)
  agree, including for actions that started in an earlier beat. Effects that outlast an action's
  fixed duration use it at fixed, capped rates that never depend on beat length (`typing.ts`:
  `command_bubble` ~30 chars/s capped at 1.5 s, `data_block` 0.35 s per field; a `connector`
  packet takes 0.9 s, a `packet_stream` packet 1.2 s, `route_path` draws in 1.5 s,
  `segmented_time_bar` fills 0.35 s per segment capped at 1.5 s). Only
  `timer_ring` (and a `ticking` `counter`, below) runs for narration time: `count` starts it, and its speed is derived, never
  authored (`durationSec / runSec.count`, at least 1), so it reaches 00:00 exactly on the
  `reject` word (expiry, red flash) or, without one, at the element's `exit` or the end of the
  beat, where it holds 00:00. A "⏩ N×" tag shows from `count` on (fading in like an `enter`) when it runs faster
  than real time. A `counter` with `ticking: true` runs the same way (`tickProgress`: linear over
  `runSec.count`, landing on `value` at its `reject`), for clocks that count up (an outage).
  Every visible change comes from an event.
- **`runSec[action]`** (`actionRunSec`) is how long an occurrence runs, from resolved event
  times: until the element's next `reject`; without one, until its next `exit` or the end of the
  beat it is anchored in (`ElementEvent.beatEndSec`), whichever comes first.
- **Assets** (`src/assets`; style rules in `docs/asset-style.md`). Asset ids in props are
  slugs, not enums, so unknown ids are warnings (`unknown_asset`), never schema errors. The
  warning suggests up to 6 closest approved ids (`suggestAssets` over `rankAssets`,
  `assets/rank.ts`: deterministic token, id coverage and bigram score over id, name, tags,
  aliases and description, ties by id in code-unit order; the family an `AssetRef` implies ranks
  first), only real matches and never the whole list; with none it says "No close match"
  (`NO_CLOSE_ASSET`). `rankAssets` scores short queries (an id, a name; prefix and substring
  matches count; also `suggestSwap`, P1C.12); `rankByWords` scores a longer text's content words
  (exact only; the Generator's per-beat list). Both return scores.
  - **Aliases** (P1C.12, `assets/aliases.ts`): an asset's `aliases` (other ids for its glyph,
    `assets.aliases`, at most 8) are unique across the library (`aliasProblems`;
    `buildAssetRegistry` throws). `nearIdenticalAsset` reads them from the registry
    (`aliasIndex`): an exact alias, then the id's case, separator and plural forms, then those
    forms as aliases (`gpu_cards` -> `gpu_card` -> `gpu`). A render resolves ids exactly;
    `prepareRenderAssets` passes assets without `aliases` and `description`, so render props and
    clip cache keys never change with them.
  - **House SVG** (`house-svg.ts`): one `<svg>` with a 24×24 viewBox and a flat list of shapes
    (`AssetShapeSchema` in `packages/shared`: geometry attributes plus the palette tokens
    `currentColor` and `var(--asset-fill)`). `parseHouseSvg` rejects anything else; the renderer
    draws the parsed shapes, never raw markup, and sets stroke width, round caps and joins
    itself. Bump `HOUSE_STYLE_VERSION` when the rules change.
  - **Sanitizer** (P1C.12, `assets/sanitize.ts`, `sanitizeAssetSvg(text, 'upload' | 'draft')`,
    pure): someone else's SVG to canonical house SVG (which `parseHouseSvg` accepts), or every
    problem. Refused, never stripped (problems starting "Refused"): DOCTYPE and entities, CDATA,
    processing instructions, `javascript:` / `data:` / `url(` / `expression(` / `@import`,
    event handlers, `href` / `src`, and `script`, `style`, `foreignObject`, `image`, `use`, `a`,
    animation elements. Also problems: other elements (`text`, `defs`, gradients, `mask`,
    `filter`), `transform`, `style`, `opacity` and other attributes, non-token colours, a viewBox
    other than `0 0 24 24`, units, bad path data, a shape outside the box (extent from the line
    drawn: `assets/path-data.ts` samples curves and arcs), limits (`SANITIZE_LIMITS`: upload
    64 KB in, 48 shapes; draft 8 KB, 32 shapes). Fixed and listed in `fixes`: `title`, `desc`,
    `metadata` and comments dropped, groups flattened (their fill and stroke passed down), ids,
    classes, stroke styles, sizes and `data-*` dropped, `currentColor`'s case. `draft` mode also
    rounds coordinates to two decimals and checks the look (inside 2-22, longer side at least 8,
    stroked, one soft fill, solid fills only on small marks, no repeated shape). Fixtures in
    `assets/fixtures/sanitize/` (`malicious`, `invalid`, `fixable`; the test reads every file):
    each malicious one refused in both modes; the core seed and every Lucide import pass
    unchanged.
  - **Uploads** (`uploadAsset`, `#core/services/asset-upload.ts`; `UploadAssetRequestSchema`,
    shared `api/assets.ts`): the sanitizer in upload mode, then `assets/<id>.svg` and an
    approved row (licence `LicenseRef-own` and source `uploaded` unless given); an existing id is
    a `ConflictError`, a refused file, bad details or taken aliases an `InvalidEditError` with
    every issue, and nothing is written.
  - **Drafts** (P1C.12 A4; `#core/services/asset-drafts.ts`, job `jobs/draft-asset.ts`, shared
    `domain/asset-drafts.ts`): a new asset asked for by hand (`createDraft`, `POST
/api/assets/drafts`, `studio assets draft`) or by a run's request (`board_backlog`, above) is
    an `assets` row with status `draft`, no `svg_path` (a CHECK: an approved row has one) and a
    `draft_asset` job (`run_id` null, `failsRun: false`, outside every run's cost cap; payload
    `{ assetId, round, requestedByRunId? }`). The **Asset drafter** (role `asset`, `asset.v1`, no
    preamble: `ROLES_WITHOUT_PREAMBLE`) gets the closed lists and the house style (the
    `<!-- drafter -->` spans of `docs/asset-style.md`, `agents/asset/house-style.ts`) in its
    system message, and the request (id, name, family, description, the narration where boards
    asked for it and their `closest`), up to 3 style examples (the closest approved assets of its
    family, then its core seeds) and, on a later round, FEEDBACK (every earlier concept and the
    reviewer's note) in its user message; it answers `AssetDraftOutputSchema` (exactly 3
    `{ concept, svg }`). Its check (`agents/asset/check.ts`) runs each variant through
    `sanitizeAssetSvg(…, 'draft')` and refuses one that repeats another variant or an approved
    asset (`shapeKey`: numbers to one decimal); a repair turn names only the failing variants,
    and on the last attempt they are soft: the job keeps them refused with their problems. Each
    variant (`AssetDraftVariantSchema`: `number` across rounds, round, concept, `svgPath` or
    problems, model, prompt, call ids) goes in the row's `variants`, passing ones to
    `assets/drafts/<id>/r<round>-v<n>.svg`; then the round's preview sheet
    (`assets/drafts/<id>/sheet-<round>.png`: renderer `AssetDraftSheet`, each variant at 32, 64 and
    160 px, in a `node_card` and as an `item_icon`; `RenderSession.renderSheet`, full scale, as
    tall as its props). A round whose variants exist is never drawn again (only its sheet is
    rendered if missing); no variant passing sets `error`. States (derived, `draftState`):
    queued, drafting, ready, failed, approved, rejected. Review: `approveDraft` (a variant the
    sanitizer passed; its SVG to `assets/<id>.svg`, licence `LicenseRef-own`, source
    `drafted:<prompt>`, tags, aliases, name and family may change with it), `rejectDraft` and
    `regenerateDraft` (a draft or rejected row: the next round with the note), each with a
    note in `notes`; none while a round is being drawn (409). **Nothing is approved
    automatically.** API (`server/routes/assets.ts`): `GET /api/assets?status&family&q`,
    `POST /api/assets` (upload), `GET /api/assets/:id`, `GET|POST /api/assets/drafts`,
    `POST /api/assets/drafts/:id/(approve|reject|regenerate)`. `assets:draft-fixture [--models
flash,pro]` drafts six test requests live per model in scratch data dirs
    (`<DATA_DIR>/asset-drafts/fixture/<model>/`, nothing approved) and writes a sheet per model
    and both side by side (`AssetDraftSheet`'s `columns`: Remotion's trimmed ffmpeg has no
    `hstack`) to `<DATA_DIR>/sheets/`; `--sheets-only` renders them again from the last run,
    calling no model. Tests: `jobs/draft-asset.test.ts`,
    `acceptance/asset-drafts.test.ts` (an all-auto run's request drafted and left pending, the run
    swapped to its closest and exported with every gate on auto; with the draft gate waiting,
    approving it renders only its clip and clears the final blocker; at gate 3 one approval
    renders every beat's still with it on the same subject; a swap is an edit and a scoped curate;
    a skip), `services/asset-drafts.test.ts`, `cli/assets.test.ts`.
  - **The Assets page's API** (Phase 1D U9): `PUT /api/assets/:id` (`editAsset`,
    `#core/services/asset-edit.ts`: an approved asset's name, family, tags, aliases
    (`assertAliasesFree`), description and SVG, only the fields sent; a new SVG through the
    sanitizer in upload mode, its source then `edited:<source>` (`editedSource`) so seeding never
    draws over it, its licence kept, and `refreshWaitingRuns` for it; a draft is a 409),
    `POST /api/assets/svg-check` (`checkAssetSvg`: the house SVG, fixes and problems; nothing
    stored), `GET /api/assets/drafts` (each draft whole, `DraftListResponseSchema`) and
    `POST /api/assets/drafts/bulk-approve` (`bulkApproveDrafts`, `missing-assets.ts`: at most
    `BULK_APPROVE_MAX`, one variant each, each in its own savepoint; refusals reported per draft
    with the reason, the rest approved, waiting runs refreshed). The list reads active draft
    jobs once (`activeDraftJobs`). Acceptance: `acceptance/assets-page.test.ts` (25 drafts in one
    bulk approve, the run waiting at G3 on one of them drawing it; an SVG edit redrawing only
    that beat's still; a logo slot filled and emptied).
  - **A run's missing assets** (P1C.12 A5; `#core/services/missing-assets.ts`, pure lookups and
    badges in `#core/assets/missing-uses.ts`): ids a run's boards use that are not approved
    (logo slots aside), read live from the subject of the gate the run waits at (else its latest
    spec): `runMissingAssets` (`GET /api/runs/:id/missing-assets`: uses, the board's request,
    the draft's state, approvable variants, every variant (SVG path or problems), its error and
    sheet, the top 3 `rankAssets` suggestions with name and SVG path). The draft clip and still
    keys hash each used asset as the render resolves it (shapes, a logo's data URI), so an
    approval or an SVG change redraws exactly the beats drawing it (`draft-cache.test.ts`).
    Gates 3 and 4 show an advisory `asset_missing` badge per beat and id (Generator), read live;
    the curated report's `unknown_asset` checks and badges are left out there.
    `resolveMissingAsset` (`POST /api/runs/:id/missing-assets/:assetId`, only while the run waits
    at gate 3 or 4, else 409; one transaction): `approve-draft` (`approveDraft`, then every run
    waiting at gate 3 or 4 on the id is refreshed, `refreshWaitingRuns`: gate 3 reruns from
    `stills` on the same subject, gate 4 from `draft`, where the clip cache renders only the clips
    whose assets changed and the final check is recomputed), `swap` (`withAssetSwapped`, renderer
    `catalog/icon-drift.ts`: every use set to an approved id and the board requests for it
    dropped, saved as the person's edit at that gate through `decideAtGateIn`, with
    `edit_curate: { scope: { sinceSpecVersionId } }` so the curate reviews only the changed
    beats) or `skip` (a `warn` log; the final stays refused). Approving from `POST
/api/assets/drafts/:id/approve` or `studio assets approve` refreshes the same way
    (`approveDraftAndRefresh`, response `refreshed`). **Auto runs:** with the run's draft gate on
    auto, the curate job ends by swapping each missing id whose board request names an approved
    `closest` (`autoSwapMissing`: saved as the next version, the code checks run again, no
    review; `report.assetSwaps`); the draft stays pending, and an id with no approved closest
    stays (gate 4 blocks on it).
  - **Library:** the `assets` table (approved rows) plus `<DATA_DIR>/assets/<id>.svg`. The core
    seed set (`seed.ts`: 105 curated Lucide icons, canonical export names, ISC or ISC AND MIT for
    icons Lucide derived from Feather, `LICENSE-lucide.txt`) and the **full Lucide import**
    (P1C.12; about 1,760 more) are copied in by `prepareDatabase` (`db:migrate`; `seedAssets` with
    `assetSeed()`, `#core/assets/seed.ts`), in one transaction, refreshing only rows it seeded
    and adding seed aliases a row lacks. The pass is skipped when the seed's hash
    (`seed_state`, key `assets`: core ids and sources, the manifest text, `ASSET_SEED_VERSION`)
    is the one last applied and every file exists. `createTestDb` seeds the core set only
    (`PrepareOptions.assets`: `all` | `core` | `none`). Families are the closed `ASSET_FAMILIES`;
    `logo_` ids are reserved for logo slots. `gen:catalogue` lists the core ids by family.
  - **The Lucide manifest** (`apps/studio/seed/assets/lucide.manifest.json`, committed and
    reviewed as a diff; Prettier ignores it): every canonical Lucide icon (`lucide-static`'s
    `tags.json` keys) imported (id, name, family, tags, licence) or skipped with a reason
    (`seeded`, with `sameAs` and an alias; `brand`, `text_formatting`, `letters_digits`,
    `off_topic`, `duplicate_glyph`, `not_house_shapes`), plus `aliases` (seeded glyphs' Lucide
    names, less `SEED_ALIAS_EXCLUDED` (`store`: a data store in tech topics, not a shop), and
    `HAND_ALIASES`). Seeding adds aliases, never removes them: an alias dropped from the
    manifest is removed from an existing database by hand. `buildLucideManifest` (`#core/assets/lucide-manifest.ts`, pure)
    applies the rules in `lucide-rules.ts` (data: skip lists, `lucideFamily` from the name's first
    word, a shape frame such as `square-` deferring to the next, `LUCIDE_ID_OVERRIDES` where a
    core id draws another glyph, `FEATHER_RENAMED` for licence names Lucide dropped); bump
    `LUCIDE_RULES_VERSION` with a rule. `pnpm --filter @explainer-studio/studio assets:manifest`
    rebuilds it from the installed `lucide` and `lucide-static` (pinned to the same release, a
    dev dependency; `scripts/lucide-sources.ts`); `scripts/lucide-manifest.test.ts` fails when
    the committed file is stale. Seeding takes the shapes from the installed `lucide`
    (`lucideImportAssets`, which refuses a manifest built for another release).
  - **The Generator's assets** are listed per beat in its user message (`beatAssets`, see
    "Generator"), never in its cached prefix; its checks use the whole approved library.
  - **Contact sheets:** `pnpm --filter @explainer-studio/studio assets:sheet [--count 30]
[--ids a,b] [--family f] [--core] [--theme] [--out]` renders the renderer's `AssetSheet`
    still (`renderAssetSheet`, `#worker/render/asset-sheet.ts`) from the data dir's library:
    by default 30 imported icons spread across families (`pickSheetAssets`), to
    `<DATA_DIR>/sheets/`.
  - **Renders get assets as props** (`assets: ResolvedAsset[]`, validated in
    `calculateMetadata`): the worker resolves them with `prepareRenderAssets`
    (`#core/assets/render-assets.ts`); without the prop the seed library is used (Studio,
    stills). `SpecLayers` provides them through `AssetProvider`; `AssetGlyph` draws library
    shapes, a logo file, or a neutral placeholder showing a readable label.
  - **Logo slots:** `spec.logos` (`logo_<slug>` + label, a run setting outside the LLM schema)
    are used like asset ids and filled by the user's file in `runs/<id>/logos/<slot>.svg|png`
    (≤ 300 KB, ≤ 1024 px, checked on load; never fetched), drawn as an image in its own
    colours. Unfilled slots are draft-only placeholders. Uploads (Phase 1D U9,
    `#core/services/run-logos.ts`): `GET /api/runs/:id/logos` (the slots of the gate's subject,
    else the latest spec, each with its file, beats and problem), `PUT …/logos/:slot`
    (multipart `file`, checked by `checkLogoFile` before it is written; the other extension
    removed) and `DELETE`; refused on a done or cancelled run (409). A run waiting at G3 or G4
    whose boards draw the slot reruns from `stills` or `draft` (the caches hash the logo, so only
    those beats change). Slots are declared only by a spec edit today (TODO).
  - **Missing assets:** `missingAssets(spec, assetContext(...))` lists unknown ids and unfilled
    slots with their beats and paths (the same walk as `unknown_asset`: `catalog/asset-uses.ts`);
    `recordMissingAssets` merges each render's list per beat into
    `runs/<id>/missing-assets.json`.
- **A pattern** is `patterns/<id>/definition.ts` (`definePattern`): the primitive shape minus
  component and size hints, plus `anchors` (the narration moments it needs, some `optional`),
  `layoutMode`, `targets` (its inner elements, documented for the catalogue; `worker-<n>` for list
  params, counted from 1) and `expand(params) → { elements, events }`. Shared builders are in
  `patterns/build.ts`.
  - `params.at` holds one `EventAnchor` per anchor (`anchorsSchema(ANCHORS)`), and every event
    the expansion makes is anchored to one of them. Param text limits match the primitive the text
    lands in, so valid params always expand into valid props.
  - The pattern stages its own entrances. Spec events on the instance may use only its `actions`
    (from `PATTERN_INSTANCE_ACTIONS`: exit, highlight, dim, pulse; they act on every element).
    Spec events may target one inner element as `<instance>/<id>` with `INNER_TARGET_ACTIONS`
    only (highlight, pulse, dim). The pattern keeps enter, reject and lock.
  - **Layout:** `layoutMode` comes from `src/layout/modes.ts` (`LAYOUT_MODE_DEFINITIONS`, each
    with its allowed zones). Every expanded element sits in a zone of that mode, except ones with
    element refs (relational, pinned), which follow what they point to. A beat without its own
    `layoutMode` takes its first pattern's (`beatLayoutMode`); an explicit scene mode wins. Do not
    add modes for a pattern: pick the closest (pin what belongs to another element) and note
    the loose fit in docs/TODO.md.
  - **Formats:** each pattern declares `formats` (the `meta.format`s its board reads well in,
    from measured board scale) and optionally a `formatRule` that narrows them by params (e.g.
    `worker_pool` with more than 2 workers: full only). Validation warns
    `pattern_format_mismatch`; the catalogue lists both, so the Director can choose the format.
  - Building the registry expands each example and rejects (`expansionProblems`): unknown
    primitives, bad props, duplicate ids, zones outside the mode, element refs that leave the
    expansion, unsupported actions or bad parts on events, events not anchored to `params.at`, and
    inner elements missing from `targets`. Instance actions outside `PATTERN_INSTANCE_ACTIONS`
    are rejected too.
  - The scene layer namespaces expanded elements as `<instance>/<id>`, element refs in their
    props included, and keeps each element's `zone` on its world item.
- **Validation:** `withRegistryChecks(validateVideoSpec(input), input)` (or with
  `validateRenderableVideoSpec`) adds registry errors in the same `{ path, code, message }` shape:
  `unknown_reference` for unknown primitive/pattern/layout mode ids (the message lists valid ids), Zod issue
  codes for props/params with paths into them, and `unsupported_action` for an event action a
  target (including one inherited through `continuesPrevious`) does not support. For
  `params.parts`: `unknown_part` (unknown id, or a target without parts), `parts_need_one_target`,
  and `unsupported_action` at the event's `action` when the parts do not support it. For element
  refs: `unknown_element` (not in the beat's scope), `invalid_element_ref` (itself, the wrong
  primitive, a pin to a pattern instance (it names the board's own pin hosts), an overlay put
  in a container, or an element already in another container) and
  `unknown_part` (a ref's parts). It also adds **warnings** (the spec stays valid, Studio shows
  them, agent output repairs the ones the one table repairs on): `unknown_asset` for
  asset ids (from `assetRefs`) that are neither in the asset registry nor a declared logo slot
  (a placeholder is drawn), and
  timeline warnings (`catalog/timeline-checks.ts`, from real or estimated timing):
  `overlay_overlap` (two overlays visible at once), `child_before_container` (a contained
  child's event before its container enters), `recover_without_reject` /
  `release_without_lock` (an ending with no reject / lock held on that element or part),
  `scan_too_short` (a scan's resolved step below `SCAN_MIN_STEP_SEC`, squeezed by the beat's
  next event: `catalog/scan-checks.ts`), `draw_cut_short` (an enter whose draw or fade would
  not finish before its scene leaves the screen, unless the next beat continues the chain with
  it still present; measured on the world as `BeatScene` renders it, `renderedWorld`, in the
  default video theme: `catalog/draw-checks.ts`) and
  each primitive's own `eventWarnings(props,
events)` (`route_moves_exceed_stops`: a jumpy `route_path` with more `move`s than hops;
  `morph_without_change`: a `device_frame` morph without `button.then`).
  Pattern instances (`catalog/pattern-checks.ts`): params against the schema,
  `invalid_pattern_expansion` (a safety net), `anchor_out_of_range` for `params.at`,
  `unknown_reference` for an `<instance>/<id>` that is not in the expansion, and warnings
  `unknown_asset` (assets inside the expansion) and `pattern_layout_conflict` (two patterns in a
  beat with different modes while the scene sets none).
- **LaTeX** (`formula_card`) is validated by rendering it with KaTeX in the props schema
  (`latexProblem`: parse errors, refused commands such as `\href`, `maxSize`, `maxExpand`, at
  most 80 characters), so a formula that passes validation always renders.
- **Catalogue:** `pnpm --filter @explainer-studio/renderer gen:catalogue` writes
  `docs/catalogue.md` and `docs/catalogue.json` (LLM-facing fields only, props as input-side JSON
  Schema, no size hints). A test fails when either is stale. Prompts build theirs at runtime with
  `buildCatalogue()`.

## Code conventions

- TypeScript strict everywhere (`strict`, `noUncheckedIndexedAccess`). Shared base:
  `tsconfig.base.json`.
- Keep functions small and single-purpose. Keep pure logic apart from I/O so it can be unit-tested
  (e.g. `parseConfig` vs `loadConfig`).
- Imports use explicit `.ts` / `.vue` extensions.
- Path aliases are Node subpath imports declared in `apps/studio/package.json`: `#core/*`,
  `#server/*`, `#worker/*`, `#web/*`. Cross-package imports use workspace names
  (`@explainer-studio/shared`). Do not add tsconfig `paths`.
- Workspace packages export TS source (`exports` → `src/index.ts`); there is no build step for them.
  `packages/shared` must stay free of `node:` imports because the browser bundle imports it.
  It must also stay erasable-only TypeScript (no enums, namespaces or parameter properties;
  `erasableSyntaxOnly` in its tsconfig): Node's type stripping loads it as written, for Vite's
  config. `src/server/dev-entrypoints.test.ts` loads Vite's config with plain Node and starts the
  server entry under tsx, as `pnpm dev` does, so a module that only loads under Vitest fails
  `pnpm test`.
- Tests are co-located (`*.test.ts`) and use Vitest. Studio has three Vitest projects: `node`
  (core, server, worker, CLI; Vitest's 5 s test timeout), `pipeline` (`src/acceptance/`,
  `worker/orchestrator.test.ts`, `cli/cli.test.ts`, `cli/commands/replay-generator.test.ts` and
  `worker/jobs/generate.test.ts`: the tests
  that drive a whole dry-run pipeline or the whole Generator job, with a 30 s timeout) and `web`
  (jsdom). Why: a pipeline test takes 1-3 s alone (a generate job test 0.3-0.5 s) but
  several times that when the machine is busy (other suites, or the OS's own background work),
  and kept timing out at 5 s for no fault of the code; unit tests keep the 5 s default so a slow
  one still shows up. Keep each pipeline test to one pipeline all the same (split it otherwise),
  and put a new whole-pipeline test file in `PIPELINE_TESTS` (`vitest.config.ts`). Assertions on
  wall-clock time are bounds for "never happens", with generous slack (the cancel test: the poll
  interval plus 9 s); exact timing is tested with fake timers (`runner.test.ts`: a cancel aborts
  the job on the first poll after it).
- Dependency versions live in the pnpm `catalog:` in `pnpm-workspace.yaml`. Add new deps there.
  Respect pnpm's `minimumReleaseAge`; do not add exclusions to bypass it.
- Env lives in a `.env` at the repo root (see `.env.example`). It is loaded by `#core/config.ts`.
  Relative `DATA_DIR` paths resolve from the repo root.

## Rules for this task

- Read CLAUDE.md first and follow it.
- Plan before coding; list the files you will create or change.
- Keep changes to this task's scope. Note follow-ups in docs/TODO.md instead of doing them.
- Add or update tests for logic you write (Vitest). Run typecheck, lint and tests before finishing.
- Finish with a short summary: what changed, how to verify, any open questions.
