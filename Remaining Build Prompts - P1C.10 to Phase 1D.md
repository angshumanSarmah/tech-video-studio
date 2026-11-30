# Tech Explainer Studio: Remaining Build Prompts (P1C.10 → Phase 1D)

Updated prompts for every step still to build, written against the code as it stands after P1C.9 (commit `46d287e`). These replace the original P1C.10–P1C.15 and Phase 1D prompt text in the design doc. That text was written before most of the current code existed, so pasting it as-is would make Claude Code rebuild things that already exist or build against old names.

---

## How to use this file

1. **Run the steps in the order below.** Each step has a **plan prompt** (plan only, no code) and, where the build splits naturally, **build prompts**. Send the plan prompt first, paste the plan to me, and I'll answer its questions and update the design doc. Then send the build prompts one at a time.
2. **The design doc stays the reference.** Before any step that syncs an agent prompt (marked **⟳ doc**), re-export the doc and save it over `Tech Explainer Studio Design and Claude Code Prompts.md` in the repo root.
3. **Commit straight to `main`.** That's the convention for this project. Every build prompt ends with "Commit and push."
4. **New prompt versions:** when an agent prompt changes and its current version has recordings, Claude Code creates the next version and deletes the old file (the verbatim test enforces this).
5. **Stop rule for tuning:** at most one tuning round per agent after its first live run. Anything left becomes a gate badge or a Curator issue, not another round.

### Order

| #   | Step                                     | Needs a real run first?                 | Rough size                              |
| --- | ---------------------------------------- | --------------------------------------- | --------------------------------------- |
| 1   | P1C.10 Memory                            | No (fixtures are enough)                | Medium                                  |
| 2   | P1C.11 Reference library                 | No                                      | Medium                                  |
| 3   | **First real video from the CLI**        | n/a                                     | 15 min of your review time, about $0.30 |
| 4   | P1C.12 Asset library growth and drafting | Yes: uses the real run's missing assets | Medium–large                            |
| 5   | P1C.13 Asset seeding from a topic list   | After P1C.12                            | Small–medium                            |
| 6   | P1C.14 External stage export and import  | No (optional, can skip)                 | Small–medium                            |
| 7   | P1C.15 Custom elements                   | Yes: driven by the backlog              | Large                                   |
| 8   | Phase 1D: the UI                         | All of the above                        | Large                                   |

---

## What already exists (so prompts don't rebuild it)

- **Pipeline:** ingest (URLs, `.md/.txt/.pdf/.docx/.csv/.json`, pasted text) → Researcher → G1 → Director → G2 → Scriptwriter → TTS → Generator → re-time → Curator with repairs → stills → G3 → draft → G4 → final → export. Orchestrated by `decide()` and `advanceRun`, with gates, regenerate paths, cancel, resume, a cost cap, parts and per-run settings snapshots.
- **CLI:** `pnpm -s studio run | gate | resume | status | cost | render`, with a worker lock.
- **Backlog:** Director and Generator `missingPrimitiveRequests` become backlog rows (`board_backlog` step). The fallback is stored in the description for now (TODO).
- **Assets:** an `assets` table seeded with 105 Lucide icons; closed asset lists in the Generator; near-identical id swaps; soft `unknown_asset`; `missing-assets.json`; `finalRenderBlockers` refuses unknown assets at the final render.
- **Variety:** the Director prompt says to avoid recently used combinations; the Curator has an advisory `pattern_recently_used` check; the Director checks `layout_mode_repeated`. Usage history isn't recorded yet, so these see nothing.
- **Prompts:** `preamble.v1`, `researcher.v3`, `director.v3`, `scriptwriter.v8`, `generator.v2`, `curator.v3`, and the unused `analyst.v1`.
- **Seed references:** six structure-only breakdowns in `apps/studio/seed/references/`.
- **Open TODOs that touch these steps:** the Generator's per-beat asset filter (once the library passes about 150), the backlog fallback column, asset aliases, disagreement `numberIds` (next Researcher change), the "everything enters on its word" line (next Generator change), another system's measured numbers framed as "in one guide's tests" (next Scriptwriter change).

---

## 1. P1C.10 Memory

**What it does:** remembers past videos (devices, layouts, patterns, primitives, metaphor world, topic) so the Director and Curator can avoid repeats, and turns your gate notes into standing style rules once you accept them.

**Decisions already made:**

- Rules are never applied until you accept them. Before the UI exists, accept them through the API and CLI.
- Rules and usage history change between runs, so they go **after** the long cached prompt prefix (or in the user message), never before the catalogue block.

### Plan prompt

```
Plan P1C.10 Memory. Plan only: no code yet. Read P1C.10 and P1D.8 (the Memory page it will serve
later) in the design doc, the Analyst prompt in "Agent system prompts (v1)", and the current code:
the Director's input and its "recently used" handling, layout_mode_repeated, the Curator's
pattern_recently_used and its usage-history context, gate notes and reject notes, the export step,
and how parts runs finish. Cover:
1. Usage history: what is recorded and when (at export? per part?), the table, and how the
   Director's input and the Curator's variety check read the last N videos. What a "repeat" means
   (same hook device, same main pattern sequence, same ending) and which repeats block vs warn.
2. Topic history: detecting a new run whose topic is close to a past one (simple text similarity),
   shown as a warning when the run starts and at G2.
3. Style rules: which gate actions create a proposal (reject note, edit note, regenerate
   feedback), the Analyst call that proposes one short rule, the rule's scope (director,
   scriptwriter, generator, curator, all), proposal -> accept/edit/reject, active/inactive, and
   the API plus CLI commands to manage them before the UI exists.
4. How active rules reach each agent's prompt without breaking prefix caching or the verbatim
   prompt tests (where they sit in the message, how they're labelled, a cap on count/length).
5. The Analyst prompt: where the doc's wording no longer fits, as proposed wording for me to put in
   the doc. Don't edit the doc yourself.
6. Cost per proposal and any effect on per-video cost.
7. Fixtures: two dry runs in a row where the second sees the first's usage; a rule that changes a
   prompt; a rule scoped to one role that doesn't reach another.
8. Split the build into small steps with acceptance, in order.
```

### Plan review: done ✅ (design doc rev 215)

The plan is approved, and these decisions are in the doc:

- **Proposals are opt-in per note**, not automatic. That keeps the proposals queue free of one-off notes and matches the UI's "leaving a note _offers_ to propose".
- **`analyst.v1` is rewritten in place** with the plan's wording (it was never called and has no recordings). The doc's examples are generic ("Keep each board label under four words", "Make it clearer"), not from a test topic.
- **Repeats:** reused combos, and the same hook plus main pattern sequence as a recent video, **block gate 2**. The same hook as the previous video is **advisory**. Endings are recorded but never flagged. **Nothing history-based blocks gate 3.**
- **"Recent" = the last 5 videos**; a multi-part video counts once; a run never compares against its own video family (fixes the part-2 bug); scratch `render` runs record nothing (fixes the second bug).
- **Topic similarity is a warning only** (at run start and at G2), threshold 0.6.
- **Scopes:** director, scriptwriter, generator, curator, and all (the three writers, never the Curator). No researcher scope. At most 12 active rules per agent, 160 characters each.
- **Rules go last in the system message**, oldest first, after the cached catalogue. Code checks are never affected by rules.
- **The hook comparison spans both series**, since viewers see one channel.

### Build prompt M1: usage and topic history (plan steps 1–7)

```
P1C.10 plan approved (design doc rev 215). Decisions: proposals are opt-in per note; analyst.v1 is
rewritten in place; your repeat table, video window, topic-similarity threshold, scopes, caps and
rule placement as planned; no researcher scope; the hook comparison spans both series.

M1, plan steps 1-7: usageOfSpec with the new kinds (hook, ending, pattern_sequence) and
planFingerprint; recording at export in one transaction (refreshed on re-export, per part, skipped
for scratch render runs); the video window with family exclusion and structures in
directorMemory; structure_repeated (blocking), hook_repeated (advisory, soft) and
DIRECTOR_ADVISORY_CODES with the blocking/warnings split at G2 and the Curator policy; topic
similarity (score, run-start warnings in API, CLI and the log, similarTopics in the Director input,
topic_similar at G2); GET /api/memory/usage and `studio usage`; the two-run acceptance test and the
CLAUDE.md Memory section.
First, check whether the two recorded plans collide on combos or structure; if they do, report it
rather than re-record.
Acceptance as in your plan. Commit and push.
```

### Build prompt M2: style rules (plan steps 8–12) ⟳ doc

Re-export the doc first (rev 215 or later; check it contains "Generalise the note to the preference behind it").

```
The re-exported design doc (rev 215) is in the repo root: check it contains "Generalise the note
to the preference behind it" before starting, and stop if it doesn't.

M2, P1C.10 plan steps 8-12: the migration (note, reason, source_event_id, the curator scope);
gate events carrying the decision and notes on edits; the caps; rule services, API and CLI (list,
add, accept/edit/reject, on/off, delete, the cap 409); injection (all = the three writers,
curator-only rules, the STYLE RULES label, rules recorded in curate and repair inputs, the
with-rule snapshot, the extended prefix test); the Analyst (analyst.v1 rewritten in place from the
doc, output schema, analystCheck, user message with the edit diff, the propose_rule job with
run_id null, requestRuleProposal, the proposeRule flag, `rules propose` and the terminal prompt);
and the end-to-end acceptance. Also run analyst:fixture live once (about 5 invented notes) and
report each proposal.
Acceptance as in your plan. Commit the doc with it. Commit and push.
```

**Send me:** after M1, whether the two recorded plans collided and the `studio usage` output after the two-run test. After M2, the with-rule snapshot (`scriptwriter.with-rule.prompt.txt`) and the 5 live Analyst proposals, so I can check the rules it writes are general, short and checkable.

---

## 2. P1C.11 Reference library

**What it does:** you paste a structure-only breakdown of a video you admire. The Analyst turns it into a `ReferenceVideo` record (topic class, hook type, devices in order, metaphor world, chapters, patterns and primitives mapped to catalogue ids, pacing, missing primitives). The Director gets 2–3 relevant references as inspiration.

**Decisions already made:**

- **Structure only, never wording.** Records hold no on-screen text, names, titles, jokes or examples from the original.
- The models are **text-only**, so screenshots are stored as attachments for you but never sent to a model.
- References go in the Director's **user message**, not its cached system prefix.
- The "copies a reference" check moved here from the Curator: a code check that the plan and script don't reuse a reference's brand or example names.

### Plan prompt

```
Plan P1C.11 Reference library. Plan only: no code yet. Read P1C.11 and P1D.7 in the design doc, the
Originality section, the Analyst prompt, the six files in apps/studio/seed/references/, the
Director's input and prompt, and the backlog table. Cover:
1. The ReferenceVideo record (Zod, shared): fields, catalogue-id mapping for devices, patterns,
   primitives and layout modes, and how unmapped items become backlog rows linked to the reference.
2. The Analyst call that turns a pasted breakdown into a record, with deterministic checks:
   catalogue ids exist, no quoted wording over a few words, no brand or product names in the
   structure fields. Screenshots: stored as attachments only, never sent to a model.
3. Seeding the six breakdowns (idempotent) and the API plus CLI to add, list, view and edit
   references before the UI exists.
4. Retrieval for the Director: 2-3 references scored by topic class and device overlap (no
   embeddings), and how they appear in the Director's user message (structure only). Whether the
   recorded Director fixtures need re-recording, and what changes in the Director prompt, as
   proposed wording for me to put in the doc.
5. The originality check: a code check that the plan and script don't reuse a reference's
   names, examples or titles (the reference record keeps a short "names to avoid" list).
6. Cost per breakdown and per Director call.
7. Split the build into small steps with acceptance, in order. Acceptance includes: seeding gives
   six valid records; retrieval returns sensible picks for both fixture topics; a pasted breakdown
   with a missing primitive creates a backlog row.
```

### Build prompts

Typically two: **R1** record, Analyst, seeding, API and CLI, backlog links; **R2** Director retrieval and the originality check **⟳ doc** (Director prompt), with a Director re-record if the plan says so.

**Send me:** the plan, then the six seeded records (as a summary table) and one Director user message with references in it.

---

## 3. First real video from the CLI

**Why now:** P1C.12 and P1C.15 are driven by what real topics lack (icons the Generator wanted, visuals it couldn't draw). The backlog is empty until a real topic runs. This is also the first real test of the whole pipeline on a topic the agents were never tuned on.

**You run this one yourself, in your terminal:**

1. **Pick the topic.** Consistent hashing is a good first test (real numbers, a known mechanism, ring visuals the library may lack), or choose one you'd publish.
2. **Get sources.** Ask Claude Code: _"Suggest 3 source URLs for <topic> (beginner-friendly, not paywalled, not JavaScript-only pages). Don't fetch them."_ Check them in your browser, or use your own. Pasted text and files work too.
3. **Run it without `--auto`**, so you see every gate:
   ```
   pnpm -s studio run "Consistent hashing" --series system-design --level beginner \
     --source <url1> --source <url2> --source <url3>
   ```
4. **At each gate**, read the summary and approve, or regenerate with feedback. At G4, watch the draft before approving the final.
5. **Then ask Claude Code for the report:**
   ```
   Report on run <id>, the first real topic: per stage, time, cost and issues; every gate's
   summary and what I decided; what the Curator repaired and how (remap or redraw); backlog
   entries; missing assets; the draft and final paths. Then list anything that looks like a
   pipeline problem rather than a topic problem, with a suggested fix. Don't change any code yet.
   ```

**Send me:** that report plus your own impressions of the video (pace, clarity, anything that looked off). If it shows pipeline problems, we fix them before P1C.12.

**Expect:** about $0.25–0.35. It may stop at G4 on a missing icon; that's a finding for P1C.12, not a failure.

---

## 4. P1C.12 Asset library growth and drafting

**What it does:** grows the approved icon library so real topics don't look generic, and drafts new icons for whatever is still missing, always with your approval.

**A change from the original doc, for you to confirm at the plan stage:** grow the library from **open-licence icon sets first** (the full Lucide set is well over a thousand icons; only 105 are seeded), with each icon's licence recorded. LLM-drafted SVG is the fallback for what's left. A text model drawing icons is the riskiest part of this step, so it should handle the rare gaps, not the common case.

**Decisions already made:**

- Nothing is ever approved automatically, even with every gate on auto.
- `suggestSwap` only suggests; it never swaps on its own.
- Once the library passes about 150 approved assets, the Generator gets a per-beat filtered list in its user message instead of the whole list in the cached prefix (an existing TODO).

### Plan prompt

```
Plan P1C.12 Asset library growth and drafting. Plan only: no code yet. Read P1C.12, P1D.6 and
P1D.10 in the design doc, the assets table and seeding, docs/asset-style.md (say if it's missing),
the Generator's closed asset list and near-identical swaps, unknown_asset, missing-assets.json,
finalRenderBlockers, and the first real run's report (missing assets, backlog). Cover:
1. Growing the library from open-licence icon sets first (the full Lucide set and any other MIT or
   ISC set worth adding), with licence and source recorded per asset, family and tags assigned,
   and the import being idempotent. Which families the first real run showed we lack.
2. The Generator's asset list once the library is large: the per-beat filtered list (by beat
   keywords and families, capped, stable order) in the user message, and what stays in the cached
   prefix. Cost effect per video.
3. Asset aliases (a column; used by the near-identical substitution).
4. LLM drafting for what's still missing: the "asset" role, prompt with the style rules and 2-3
   approved same-family examples, 3 variants, and the sanitizer (allowed elements, no scripts,
   event handlers, external references, foreignObject, images, text, gradients or filters; house
   viewBox; element and size limits; theme colour tokens only). Retries. Honest expectation of
   quality, and a fallback if drafts are poor (pick from the open sets by hand).
5. Drafts in the assets table (status draft | approved | rejected; variants; requesting runs;
   notes), approve, reject, regenerate with a note, suggestSwap, and the API plus CLI to review
   drafts and resolve a run's missing assets before the UI exists.
6. What happens at G3/G4 when a run's missing asset gets approved: the affected beats' stills and
   draft clips re-render.
7. Any prompt changes, as proposed wording for me to put in the doc.
8. Split the build into small steps with acceptance, in order. Acceptance includes: sanitizer
   tests with malicious and invalid SVG; an imported icon is usable by id in a render; approving a
   draft clears the final-render blocker for the run that asked for it.
```

### Build prompts

Typically three: **A1** open-set import, aliases and the per-beat filtered list; **A2** drafting, sanitizer and the draft lifecycle; **A3** resolving a run's missing assets (API, CLI, re-render of affected beats).

**Send me:** the plan, then a contact sheet of 20–30 imported icons across families, then a sheet of drafted variants (to judge whether LLM drafting is good enough).

---

## 5. P1C.13 Asset seeding from a topic list

**What it does:** give it a list of upcoming topics, and it works out which icons they'll need and queues drafts for the missing ones in one batch, so real runs don't stop at G4.

**Simplification to consider at the plan stage:** the original design runs the Director in plan-only mode, then a light Generator pass. One cheaper call per topic that lists the visual things the topic needs may be enough, matched against the (now much larger) library. The plan should compare the two.

### Plan prompt

```
Plan P1C.13 Asset seeding from a topic list. Plan only: no code yet. Read P1C.13 and the "First
topic batch" list in the design doc, and the P1C.12 code. Cover:
1. Two approaches: (a) the doc's Director plan-only pass plus a light Generator asset-listing
   pass, marked as planning estimates never used for a real video; (b) one call per topic that
   lists the visual things it needs. Compare cost and likely quality, and recommend one.
2. Matching against the library (exact, alias, suggestSwap score), merging near-duplicate names
   across topics, and queuing drafts only for what's genuinely missing, linked to the topics.
3. The seeding job: input (titles, series, optional notes), cost recorded, resumable, and the
   API plus CLI before the UI exists.
4. Split the build into small steps with acceptance. Acceptance: seeding the 12 first-batch
   topics queues a de-duplicated draft list and skips assets that already exist; report the cost.
```

### Build prompt

Usually one: **S1** the chosen approach, the job, API and CLI, then a live run on the 12 first-batch topics.

**Send me:** the plan, then the seeding report (what was matched, what was queued, cost). Review the queued drafts yourself; the Phase 1 exit criteria ask for this.

---

## 6. P1C.14 External stage export and import (optional)

**What it does:** exports any LLM stage's full input (the same system rules, the output schema, the catalogue block where needed, the stage inputs) as one text block you can paste into another chat model, then imports the answer back with the same checks as the in-app agent. Useful if an agent keeps struggling on a topic, or if you want to try another model by hand.

**You can skip this** and come back later; nothing depends on it.

### Plan prompt

```
Plan P1C.14 External stage export and import. Plan only: no code yet. Read P1C.14 and P1D.11 in
the design doc, and the current prompt builder, callJson checks per role, and the orchestrator's
rerun paths. Cover:
1. exportPromptPack(runId, stage[, beat]) for research, direct, script, generate (one beat or all)
   and curate: built from the same prompt builder as the in-app call, ending with "Return only JSON
   matching the schema." Its size per stage (the Generator pack is large) and how to keep it
   pasteable.
2. importStageOutput(runId, stage, text): extracting JSON from pasted text (code fences, prose),
   running exactly the in-app checks, and on failure a ready-to-paste "fix these errors" message.
3. On success: saved with created_by = external and a source label, and the run continues from the
   next stage through the orchestrator; the Curator still reviews imported work. Mixing in-app and
   external stages in one run.
4. API plus CLI (export to a file or stdout, import from a file or stdin).
5. Split the build into small steps with acceptance: a round trip per stage with fixture outputs;
   invalid JSON produces a fix message; a run resumes correctly after an imported Director stage.
```

### Build prompt

Usually one or two (**X1** export and import with checks; **X2** orchestrator resume and CLI).

---

## 7. P1C.15 Custom elements

**What it does:** when no primitive, pattern, asset or swap fits a visual, the Generator requests a custom element. A custom-element agent drafts it as **data, not code** (sanitized SVG with named parts, states and keyframe animations). One generic primitive renders it, and you always review it before the video continues.

**Build it only after** the real run (or two) shows which visuals the backlog keeps asking for. The plan should start from that evidence.

**Decisions already made (from the doc):** at most 2 per video (configurable); always reviewed, even with auto-approve (a setting can use the fallback and continue instead); the review slot is reserved between generate and curate in the orchestrator; it reuses the asset sanitizer from P1C.12, plus `<text>` in theme fonts.

### Plan prompt

```
Plan P1C.15 Custom elements. Plan only: no code yet. Read P1C.15 and P1D.12 in the design doc, the
backlog entries from real runs so far, the P1C.12 sanitizer, the Generator's missingPrimitive
handling, the reserved custom-element slot in the orchestrator, and the renderer's primitive
registry and layout sizing. Cover:
1. Evidence first: which backlog requests recur, and whether each is better served by a custom
   element or by building a proper primitive or pattern. Recommend which (if any) to build as
   primitives instead.
2. The CustomElement format (Zod, shared): sanitized SVG with part ids, states, keyframe animations
   on named parts (opacity, translate, scale, rotate, stroke draw, theme-token fills), events it
   responds to. One generic renderer primitive; layout sizing like any primitive; the Generator's
   events on it.
3. When the Generator may request one (and must say why), the cap per video, and the
   custom-element agent: its prompt (proposed wording for me to put in the doc), examples, checks,
   retries, and preview clips per state.
4. The review gate: pause even on auto (unless the fallback setting is on), approve for this video,
   refine with feedback (new version keeping what was liked), edit JSON, reject (fallback), save to
   library (plus a backlog entry). API plus CLI before the UI exists.
5. Usage recorded in memory; repeated similar requests raise the backlog item's priority.
6. Cost per element and per refine.
7. Split the build into small steps with acceptance: a fixture request produces a valid element that
   animates through its states; malicious SVG is rejected; the run pauses and resumes after
   approval; refine creates a new version.
```

### Build prompts

Typically three to four: **C1** format, sanitizer extension and the generic primitive; **C2** the agent and previews **⟳ doc**; **C3** the review gate, API and CLI; **C4** the Generator requesting them, plus memory and backlog wiring **⟳ doc** if the Generator prompt changes.

**Send me:** the plan (especially item 1), then the preview clips of the first drafted element.

---

## 8. Phase 1D: the UI

**What it does:** everything in the browser: start a run, watch it, review and edit at every gate, preview, export, and manage memory, references, assets and custom elements.

**Decisions already made:**

- The Studio UI is **dark**, separate from the video themes. Keep it simple and fast; no design-system work beyond what the pages need.
- Many endpoints in the doc's P1D prompts already exist under different names from P1C.9 (gates, regenerate, cancel, resume, settings, sources). The plan maps the doc's endpoints to existing ones instead of adding duplicates.
- **Acceptance for the core pages is a real topic made entirely from the UI.**

### Plan prompt

```
Plan Phase 1D. Plan only: no code yet. Read Phase 1D (P1D.1-P1D.12) and the Phase 1 exit criteria
in the design doc, the current API (runs, gates, sources, settings, cancel, resume, cost, SSE
events, memory, references, assets, custom elements, external stages, backlog) and the existing
Vue app. Cover:
1. Map every endpoint the doc's P1D prompts list to an existing one, or mark it missing. No
   duplicate endpoints for things P1C.9-P1C.15 already built.
2. Pages in build order. Core (to make a video): New run (topic, series, sources incl. files and
   pasted text, level, length, parts, pace, disagreement setting, cost cap, per-gate auto-approve,
   cost estimate), Run page (timeline, live SSE, cost per role, logs with prompt/response viewers,
   cancel, resume, cost-cap pause and raising it, part groups), the four gate views, Settings,
   Exports. Then: Memory, References and Backlog, Assets and Missing assets, External stage panel,
   Custom element review.
3. Each gate view in detail: G1 research (blocking reasons and disagreements at the top, facts and
   numbers with sources, per-source length and chunks, exclude a fact, regenerate with feedback,
   re-fetch a source); G2 beat sheet (beats as cards, devices, length, parts, backlog requests,
   edit, regenerate with feedback); G3 scenes (per beat: narration, stills, Curator badges with
   evidence, regenerate this beat by field with feedback, the form/JSON editor, missing assets);
   G4 draft (player, stills strip, contact sheet, final blockers, regenerate a beat, approve final).
4. Serving stills, drafts and finals over HTTP (the TODO), and how the UI shows a stale-version
   409 or a paused run.
5. Proposing a style rule from any gate note (P1C.10) and showing active rules.
6. Split the build into small steps with acceptance, core pages first. The last core step is a real
   topic run made entirely from the UI, reported in full. The final step checks the Phase 1 exit
   criteria one by one.
```

### Build prompts

Plan-dependent; expect about 8–10. Group them as: **U1** app shell, New run and Run page; **U2** G1 and G2 views; **U3** G3 view (stills, badges, regenerate by beat); **U4** the G3 form/JSON editor; **U5** G4 view, Exports and Settings; **U6** real topic from the UI; then **U7+** Memory, References and Backlog, Assets and Missing assets, External stage panel, Custom element review.

**Send me:** the plan, then screenshots of each gate view as it's built. The gate views are where you'll spend your time on every video.

---

## Phase 1 exit criteria (from the design doc)

Phase 1 is done when all of these hold:

- [ ] Asset seeding pass done for the first topic batch (P1C.13) and its drafts reviewed.
- [ ] Three real videos made end to end from the UI: one System Design, one AI, one internals topic.
- [ ] Each passed the gate reviews with only small edits, no hand-rewritten scenes.
- [ ] Watched back to back: no two share the same hook device, main pattern sequence or ending, and the Memory page confirms it.
- [ ] Cost per video recorded (target under about $0.30) and final render time on the M5 noted.
- [ ] Every fact and number in each video traces to a cited source in the research notes.
- [ ] Backlog reviewed and the top missing primitives chosen for the next build round.

---

## Where we stand (for reference)

- **Measured cost per Short:** about $0.20–0.35 at peak prices (roughly half off-peak); cap $0.75 per video.
- **Live agents:** Researcher v3, Director v3 (DeepSeek's stronger model), Scriptwriter v8, Generator v2, Curator v3 (two passes: claim audit plus story review), all on DeepSeek. Model changes are deferred.
- **Speaking rate:** 2.56 words/s (Kokoro, default voice and speed); the fixture topics pin 2.7.
- **Next action:** P1C.10's plan is reviewed; send **M1**, then re-export the doc and send **M2**.
