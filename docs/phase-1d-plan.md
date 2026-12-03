# Phase 1D plan: the Studio UI

Plan for P1D.1-P1D.12 (design doc, "Phase 1D") and the Phase 1 exit criteria. The design doc's
"Phase 1D decisions" block is the short form of this plan; keep the two in step.

**Starting point.** The Vue app is scaffolding: shell, a Dashboard (noop-job demo and a runs
table), placeholder routes, the HTTP client, the SSE composables and one store. The backend
already does almost everything the pages _act_ on (gates, regenerate, cancel, resume, settings,
missing assets, rules, references). What is missing is mostly _read_ side: a run's timeline, LLM
calls, exports, settings, and serving files over HTTP.

**Order:** U1-U8, then stop. A reliability eval batch runs before U9-U11.

## 1. Endpoint map

✓ exists · ≈ covered by an existing endpoint (none added) · **+** add (step) · – deferred or not
built

| Doc endpoint                                                                                                         | Status                                                                                                                          |
| -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| **P1D.1** `POST /api/topics`, `POST /api/topics/:id/sources` (JSON url or text, multipart file), `POST /api/runs`    | ✓ (`POST /api/runs` already returns the close-topic `warnings`)                                                                 |
| `GET /api/runs/estimate`                                                                                             | **+** U2                                                                                                                        |
| **P1D.2** `GET /api/runs/:id` (stages, steps, costs)                                                                 | ✓ but thin (`RunDto` + `lastEventId`). **+** U3: timeline fields on the same response                                           |
| `GET /api/runs/:id/llm-calls`, `GET /api/llm-calls/:id`                                                              | **+** U3 (`listRunLlmCalls` exists)                                                                                             |
| `POST /api/sources/:id/retry`                                                                                        | ≈ G1 regenerate `{ target: 'source', sourceId }` (re-fetch, then research), and `POST /api/runs/:id/resume` for a failed ingest |
| SSE `/api/events`                                                                                                    | ✓. **+** `videoId=<runId>` filter: a parent and its parts in one stream (U1)                                                    |
| `GET/POST /api/runs/:id/gates/:gate` (P1D.3-5)                                                                       | ✓. **+** additive payload fields (U4, U5; see section 3)                                                                        |
| `POST /api/memory/rules/propose`                                                                                     | ✓ (and `proposeRule` on every decision)                                                                                         |
| **P1D.4** `GET/PUT /api/runs/:id/spec`                                                                               | ≈ the gate GET content and its `edit` decision                                                                                  |
| `POST /api/runs/:id/beats/:beatId/still`                                                                             | ≈ an edit already renders the stills again                                                                                      |
| `GET /api/catalogue`                                                                                                 | – only the schema-driven form editor needs it (deferred)                                                                        |
| **P1D.5** `GET /api/runs/:id/draft`                                                                                  | ≈ the draft gate's `draftPath` and `stills`, plus the file route                                                                |
| `POST /api/runs/:id/beats/:beatId/regenerate`                                                                        | ≈ gate regenerate `{ target: 'beat', beatId, fields, feedback }`                                                                |
| `POST /api/runs/:id/beats/:beatId/render`                                                                            | ≈ not added: the clip cache re-renders exactly the changed clips                                                                |
| `POST /api/runs/:id/render-final`                                                                                    | ≈ approve at G4                                                                                                                 |
| `GET /api/runs/:id/spec/diff`                                                                                        | – deferred                                                                                                                      |
| **P1D.6** `GET /api/assets`, `GET /api/assets/:id`, `POST /api/assets`, drafts GET/POST, approve, reject, regenerate | ✓                                                                                                                               |
| `PUT /api/assets/:id` (tags, aliases, SVG through the sanitizer), `POST /api/assets/drafts/bulk-approve`             | ✓ U9 (and `POST /api/assets/svg-check`, `GET\|PUT\|DELETE /api/runs/:id/logos[/:slot]`)                                         |
| `POST /api/assets/seed`                                                                                              | – P1C.13 not built (placeholder)                                                                                                |
| **P1D.7** references GET/POST, `:id` GET/PUT                                                                         | ✓ (and reanalyze)                                                                                                               |
| `GET /api/backlog`, `PATCH /api/backlog/:id`                                                                         | ✓ U11 (grouped by `backlogKey`, ranked; PATCH sets the group)                                                                   |
| **P1D.8** rules GET/PATCH, usage                                                                                     | ✓                                                                                                                               |
| `GET/PUT /api/settings`                                                                                              | **+** GET in U2 (the New run form's defaults), PUT in U7                                                                        |
| `POST /api/settings/test-voice`, `GET/PUT /api/pronunciations`, `PUT /api/series/:id`                                | **+** U7 (`GET /api/series` exists)                                                                                             |
| **P1D.9** `GET /api/exports`                                                                                         | **+** U6                                                                                                                        |
| `GET /api/exports/:id/(mp4\|srt)`                                                                                    | ≈ the file route with `?download=1`                                                                                             |
| `POST /api/exports/:id/metadata`                                                                                     | – deferred: needs its own prompt written into the design doc first                                                              |
| **P1D.10** `GET/POST /api/runs/:id/missing-assets[/:assetId]`                                                        | ✓                                                                                                                               |
| **P1D.11 / P1D.12**                                                                                                  | – P1C.14 / P1C.15 not built: placeholders only                                                                                  |

**New endpoints the doc does not list:**

- `GET /api/files/*`: serves data-dir files (section 4).
- `GET /api/worker`: lock holder, kind, LLM mode, heartbeat. Without it the UI cannot explain why
  a run sits queued.
- `POST /api/runs/:id/rerun` (`{ from, only }`): `rerunRun` exists; the CLI's `resume --from`
  uses it.
- `GET /api/topics/similar?title=`: the close-topic warning _before_ submitting. `similarTopics`
  is run-keyed today; split out a title-keyed variant.
- `PUT /api/channel`: the channel handle lives in the DB, not in settings.json.

## 2. Pages in build order

**Core:** Shell and Runs list → New run → Run page → G1, G2 → G3 → G4 and Exports → Settings.
**Then (after the eval batch):** Assets (library, drafts queue) → Memory → References and Backlog.

The G3 missing-assets panel is core (U5): every real run with auto-drafts reaches it. Only the
separate Assets page waits. External stage and Custom element review get placeholders in U1
(disabled "do this stage externally" and custom-element slots, with a note that P1C.14 and P1C.15
are not built).

### New run

- Topic: a new title with its angle, or an existing topic (its sources are reused).
- Series.
- Sources: URL list, file drop (extensions and the 15 MB limit checked in the browser), pasted
  text with its title.
- Level; length (auto, a fixed number of seconds, or a min-max range inside the configured
  limits); format (Director decides, full or card: closes the P1D.1 TODO); parts (allowed, max).
- Pace: TTS speed, beat gap, landing hold, words per second.
- Disagreement setting, cost cap, a collapsed "Models per role".
- Auto-approve: one checkbox per gate, and "auto-approve all".
- Shown on the form: the estimate (min, median and max over the last 10 exported videos, parts
  summed, or "no finished videos yet") and the similar-topic warning, updated as the title is
  typed.
- Submit: topic, then each source, then the run. A source that fails keeps the topic, marks that
  source, and lets it be fixed and retried. The response's warnings carry over to the run page.

### Run page

- Pipeline timeline: each step's latest attempt, elapsed time, "ran 3×" when revisited.
- Jobs expand to their logs (`useJobEvents` replay) and LLM calls. The LLM call viewer shows
  messages and response (reasoning collapsed), tokens, cost, normalizer fixes and the error.
- Cost meter: total and per role, against the cap.
- Banners: waiting at a gate (opens it); paused at the cap ("raise to $X and resume", sent to the
  run that holds the cap: the parent for a part); failed (last error, Resume); cancelled.
- Cancel (confirmed), Rerun from a step (under Advanced), sources with their status.
- A parent shows its parts as a group, each with its own status and gates.
- Live updates: one SSE stream per page (`video` filter). Events trigger a debounced refetch of
  the snapshot; only progress updates in place. Keeps the client simple and the page under the
  browser's 6 connections per host with parts and a job log open.

## 3. Gate views

**Shared frame for all four gates:**

- Header: run and gate; subject and version; waiting, approved or carried; cost per role.
- Top band: blocking reasons, then warnings.
- Action bar: Approve, Edit (JSON), Regenerate, Reject.
- Note box with "Also propose a style rule from this note".
- "Rules in effect", collapsed (section 5).
- JSON edit: a textarea with a client-side parse that points at the line, and the server's issues
  listed by JSON path next to the text, so nothing is lost. No Monaco (about 3 MB for a fallback
  tool).

### G1, research

- Top: blocking reasons, then warnings: `angle_not_covered` and other angle gaps;
  `sources_disagree`, each naming its numbers; `source_thin`, saying what to do; `sources_many`.
- Body: facts and numbers grouped by source, each cited chunk as an excerpt with the source
  link; mechanism, glossary, analogies, misconceptions, open questions.
- Source table: origin, kind, status; characters and substantive characters; chunks sent / total
  and what the token budget left out; fetch date; THIN marker; **Re-fetch** per row.
- Regenerate the Researcher with feedback.
- Payload additions: `blockingIssues` (`{ path, code, message }`, so a reason links to its item;
  closes that TODO), `citedChunks`, and `extractedAt` and `omittedChunks` per source.
- "Exclude a fact" is left out (its TODO needs a separate notes-version record); a JSON edit
  covers it.

### G2, beat sheet

- Chapters and beats as cards: intent, device, pattern, layout mode, seconds; the planted
  question and its payoff highlighted.
- Length against the target, the parts split, devices.
- Missing-primitive (backlog) requests on their beats.
- `off_angle`, `hook_repeated` and `topic_similar` warnings on the card they name.
- Inline edits (intent, seconds) saved as one gate edit; JSON edit for the rest. A video's (or
  part's) target follows its beats' seconds, so an edit never leaves a length mismatch behind.
- The plan's missing-primitive requests carry no beat: each goes on the beats that suggest its
  `fallbackUsed` pattern, the rest under the video.
- Regenerate the Director with feedback.

### G3, scenes

- Left: the beat list with stills and badge counts.
- One beat's detail: still, narration, headline, tags, stat cards, source; Curator badges with
  their evidence and fix (optional `evidence` and `fix` on `GateBadge`, filled from the report's
  review issues).
- Inline narration, headline and tag edits, saved through the existing edit path (re-time,
  curate, stills again); `anchor_word_removed` and other issues shown on save. Tags are kept as
  typed (an edge space is a token: " Paris"), shown with "␣" when read-only.
- Stills are cached per beat (`stillKey`, like the draft clips' key with the key frame): a still
  whose inputs did not change keeps its file, so only the changed beat's still is drawn again and
  served with a new ETag. Without it every regenerate redrew every still.
- Regenerate this beat: narration, board or both, preselected from the feedback
  (`feedbackAbout`), with a line saying which agents will run; after it lands, the outcome lines
  (`↻ b2 board: changed` / `✗ … unchanged: <reason>`).
- Missing assets panel: each id, the beats using it, its request and draft state, the preview
  sheet and variant SVGs, the top 3 suggestions; approve a variant, swap (a suggestion or any
  approved id) or skip. The panel follows the stills as they render again.

### G4, draft

- `<video>` player with chapter and beat markers from the spec's timing.
- Stills strip; clicking one seeks the player to that beat.
- Final blockers, each linked to its beat.
- Regenerate a beat (the G3 component).
- Approve final: follows the final render, then links to the export.

## 4. Serving files, request checks and conflicts

### `GET /api/files/<data-dir path>`

Gate payloads already return data-dir paths, so the web side gets one `fileUrl(path)` helper.

- Serves only listed folders: stills, draft clips and `draft.mp4`; `exports/`; `assets/*.svg`
  and `assets/drafts/*` (sheets, variants); reference attachments; voice samples; source texts.
- Refuses everything else, in particular `config/` (holds the key), `studio.db*` and
  `runs/*/llm/` (served through the LLM-call endpoints instead).
- `..` and absolute paths refused; the resolved real path must sit inside the data dir.
- Range / 206 (Safari will not play video without it; seeking needs it everywhere).
- `ETag` from size and mtime, `Cache-Control: no-cache`, `?v=<subjectId>` on URLs, so a still
  rendered again at the same path refreshes without a manual reload.
- `X-Content-Type-Options: nosniff`; a strict CSP on SVG.
- `?download=1` sends `Content-Disposition` with the file's name.

### Local-only requests (U1)

- The server binds to `127.0.0.1` (today `serve({ port })` listens on every interface).
- **Host check:** any request whose `Host` header is not `127.0.0.1:<port>` or
  `localhost:<port>` is refused (403). `<port>` is `PORT`, and `WEB_PORT` in dev, since the Vite
  proxy forwards the browser's Host.
- **Origin check:** any request with an `Origin` header that is not the app's own origin
  (`http://localhost:<port>` or `http://127.0.0.1:<port>`, same ports) is refused (403). A request
  without `Origin` passes this check (same-origin GETs, curl).
- Both checks are one middleware in front of every route: SSE (`/api/events`) and the file route
  included, so other websites and DNS rebinding cannot read or drive the API.
- Tests: a foreign Host (e.g. `evil.example:4311`, a rebinding name) and a foreign Origin are each
  refused on a JSON route, on `/api/events` and on `/api/files/*`; the allowed hosts and origins
  pass.

### Conflicts (409)

`client.ts` already turns a 409 into `ApiRequestError`. One notice component shows it with an
action that fits:

- **Stale subject** (the gate moved on, or the CLI decided it): "This gate now reviews v7." The
  edit and notes stay in the box (saved per run and gate in sessionStorage, with the subject
  they were written on: keyed by subject, they would vanish exactly when the subject moves on),
  with Reload; after it the page says the text was written on the earlier subject.
- **Not waiting any more:** a link to the run page.
- **Settings or cap change while a job runs:** inline next to the field ("try at the next gate").
- **Cancel on a finished run, resume on a run that has not failed, a draft being drawn, a
  reference being analysed:** shown where the click was.
- **Paused runs:** the run page banner (section 2); a paused run's gate view shows the same
  banner.

## 5. Style rules

- Every gate's note and feedback box has "Also propose a style rule", sending `proposeRule: true`.
- The decision returns `proposalJobId`. A proposal card follows that job, then shows the proposed
  rule (found by `sourceEventId`) with accept, edit or reject, or the Analyst's
  "No rule (<reason>): …" line.
- "Rules in effect" on each gate lists the active rules reaching that gate's agents
  (`scopesReaching`): G1 none (no rule reaches the Researcher); G2 the Director; G3 and G4 the
  Scriptwriter, Generator and Curator.
- The Memory page (U10) holds the full queue.

## 6. Dark, simple, fast

- The existing Tailwind tokens (blueprint-dark); no component, chart or editor library (usage
  counts as plain CSS bars).
- Routes load on demand.
- **`ui:seed`** leaves dry-run tokenizer runs waiting at each gate, so every view is built
  against real payloads. It only ever writes to its own scratch data dir
  (`<DATA_DIR>/ui/seed/`, rebuilt each time; the dev server is pointed at it with `DATA_DIR`). It
  refuses to run when its target resolves (real path) to the configured `DATA_DIR` or any parent
  of it, or to a directory holding a `studio.db` without its own scratch marker file. Test: both
  refusals, and nothing written outside the scratch dir.
- **`ui:screens`** screenshots each view with Playwright (a dev dependency, within
  `minimumReleaseAge`; not part of `pnpm test`).

## 7. Build steps

Each step: typecheck, lint, tests, commit and push to main, screenshots where there is a view.

1. **U1: shell, files, runs list.** File route; bind to `127.0.0.1`; Host and Origin checks;
   `GET /api/worker`; `RunDto` gains topic title, series, step, parent and part, cost, waiting
   gate; events `video` filter; nav, worker status pill, Runs page (waiting first, parts nested,
   live), the conflict notice, placeholders, `ui:seed`, `ui:screens`.
   _Acceptance:_ file route tests (traversal, `config/`, the DB and `llm/` refused; a 206 range;
   the download name); Host and Origin tests on JSON, SSE and file routes; `ui:seed` refusal
   tests; a dry-run run's status changes live with no reload.
2. **U2: New run.** `GET /api/settings` (key masked), the estimate, the similar-topics lookup.
   _Acceptance:_ a view test of topic → sources → run and the settings sent; a run made from the
   page queues ingest and shows in Runs; a similar title warns before submit; a failed source
   keeps the topic for a retry.
3. **U3: Run page.** Timeline fields on `GET /api/runs/:id`, the LLM-call endpoints, rerun.
   _Acceptance:_ a dry-run pipeline updates the page live; the LLM viewer shows a real call; a run
   paused at `direct` by a low cap resumes when the cap is raised from the banner; cancel works.
4. **U4: gate frame, G1, G2.**
   _Acceptance:_ a run stopped at G1 on a disagreement shows it at the top; re-fetch and
   Researcher regenerate run (the feedback is in the prompt file); a G2 inline edit saves the
   user's plan and the run goes on; a stale approve shows the 409 notice with the notes kept; a
   proposed rule is accepted from the card.
5. **U5: G3.**
   _Acceptance:_ a board-only regenerate of one beat shows its outcome line and only that beat's
   still changes (the other ETags unchanged); a narration edit re-times the beat and comes back;
   approving a missing asset updates every beat using it.
   _Done._ The missing-assets panel came second. Change from the plan: approving a variant
   renders the stills again on the same subject, so the `?v=<subjectId>` on still URLs would
   not change; each still in the gate payload now carries a `version` (its cache key,
   shortened) and the URLs use it.
6. **U6: G4 and Exports.** `GET /api/exports`.
   _Acceptance:_ a G4 beat regenerate re-renders only its clip and the player reloads; approve
   final, then the export appears with a thumbnail; MP4 and SRT downloads match the files byte
   for byte.
   _Done._ Changes from the plan: the thumbnail is a poster `render_final` draws in the same
   browser (the hook's key frame at the draft size, `exports/<id>/<slug>.png`, the existing
   `thumbnail_path` column), not one of the run's stills, which a later rerun redraws; the files
   route serves it. `GET /api/exports` takes `?runId=` so G4 can follow its final to the export.
   Final blockers are lines (`<path> [<code>] <message>`), split in the browser rather than
   changing `final-check.json`. Also in U6: a render call whose headless Chrome is lost is
   retried once in a fresh browser and logged (a `ui:seed` final once failed that way).
7. **U7: Settings.** `PUT /api/settings` (a masked key means unchanged; the env override is
   shown), pronunciations, `PUT /api/series/:id` and `/api/channel` (checked with
   `hudTextWarnings`), test voice as a `test_voice` worker job.
   _Acceptance:_ a model change reaches only the next run's snapshot; a pace change shows in the
   next run's prompt values; a too-long series label is refused with its room; the test voice
   plays; the key appears in no response (a test).
   _Done._ Changes from the plan: the API key is not editable in the UI (no masked value):
   Settings shows whether it is set and from where (.env or config.json) with a note on where to
   change it, and `PUT /api/settings` refuses any key field (400, nothing written; a test).
   The label and handle are checked in the default video theme (the one renders and the
   Curator use; `blueprint-dark` is parked), at their widest company (SHEET 9/9, PART 6/6), and
   a label must leave the subject line `MIN_TITLE_ROOM_CHARS` (30) for the title. A series'
   tag stays read-only (the CLI's `--series` and fixtures use it). `GET /api/channel` was added
   beside `PUT`. Test voice plays only the installed voices (`TTS_VOICE_IDS`, kept equal to
   `models.lock.json` by a test).
8. **U8: a real topic, entirely from the UI.** The last core step.
   - A live run driven through the browser with Playwright, clicks only: no CLI or direct API
     calls.
   - **A reliability check, not a polish pass.** Gate decisions are made as a typical user would.
     UI bugs are fixed. Pipeline or output defects (agent output, layout, timing) are logged in
     `docs/TODO.md`, marked "found in U8"; no prompt or pipeline code is tuned in U8.
   - Cost is judged against the measured $0.34-0.40 per Short and the $0.75 cap.
   - Report in full: settings used; each gate (screenshot, what it showed, the decision and why,
     edits); cost per role and in total; time per stage and the final render time; every UI
     problem (fixed, or logged); the export.
     _Done._ Run 4, "How database indexes make queries fast" (PostgreSQL's index intro,
     SQLite's query planner, Use The Index Luke's B-tree page), app defaults, every gate by
     hand: exported 1:01 at $0.2233 (cap $0.75), final render 31 s. The script failed twice on
     a clause-length main term (TODO, "found in U8"), worked around by rerunning the beat
     sheet and editing only the video title at G2; one beat regenerate at G3 (a B-tree drawn
     two levels deep). UI fixes in their own commits: the G1 sources table overflowing, SSE
     headers held by the dev proxy for 15 s, G3's beat list and G4's markers and still labels
     overflowing, G4's clock rounding up. Pipeline and output defects, and the vertical fill
     numbers, are in TODO.

**Stop after U8.** The reliability eval batch runs next; U9-U11 come after it.

9. **U9: Assets.** Library, drafts queue with bulk approve (tested on 20+ drafts), upload, edit an
   asset (`PUT`), "Draft new asset", logo-slot upload per run, a seed placeholder.
   _Done._ Changes from the plan: previews (icon 32, card 64, hero 160 px) are drawn on a light
   tile, not "on the dark theme": SVGs are only ever shown as images (never inlined), where
   `currentColor` is black, as on the default video theme's paper. `GET /api/assets/drafts`
   returns each draft whole (variants, requests, job), not summaries. Bulk approve
   (`POST /api/assets/drafts/bulk-approve`) approves each draft in its own savepoint: one that
   cannot be approved (being drawn, a refused variant, taken aliases) is reported with the reason
   and the rest go through. Added `POST /api/assets/svg-check` (the sanitizer's verdict, nothing
   stored) for the live preview of an upload or an SVG edit. A saved SVG edit makes the source
   `edited:<source>`, so seeding never draws over it, and keeps the licence; runs waiting at G3
   or G4 that draw the asset render again. Logo slots are filled on the run page (they are per
   video), through `GET|PUT|DELETE /api/runs/:id/logos[/:slot]`; the Assets page says where.
   Declaring slots (today only by a gate edit) is a TODO. Seeding from a topic list is a planned
   panel (P1C.13). Tested on 25 drafts through the API and 24 from the page (`ui:screens`).
10. **U10: Memory.** The proposed queue, active rules by scope, usage over the last N videos.
    _Done._ No endpoint added: the rules and usage APIs (P1C.10) already served it. Beyond the
    plan: each agent's active rules against its cap (the 409 a rule past it gets shows on its
    card), the Director's window (`RECENT_VIDEOS`, moved to shared) marked on the usage table,
    and a line per hook, main sequence and ending saying whether any repeats (the exit
    criterion's check; endings repeat by design, the house ending, so that line says so).
    Usage over the last 5/10/20/50 videos (`?videos=`), devices, layouts and patterns as bars,
    the other kinds folded. Also in U10: `ui:seed` no longer drops the usage kinds the Director's
    repeat checks read; it exports the rate limiter's recorded video first, usage kept, and the
    tokenizer runs after it replay past it (the rate limiter's Researcher citations moved to its
    source ids; the tokenizer's sources are uploaded first so its recordings stay as they are).
11. **U11: References and Backlog.** `GET /api/backlog` grouped by `catalogueKey` (the TODO),
    `PATCH /api/backlog/:id`.
    _Done._ Changes from the plan: the grouping key is `backlogKey` (shared
    `domain/backlog.ts`), `catalogueKey` after case, spaces and punctuation are folded to `_`:
    `catalogueKey` alone folds only `-` and a plural, and run names come as written ("Ring
    buffer"). Groups are ranked by status (open first), then the distinct videos that asked
    (our videos, a multi-part one once, plus reference videos), then requests. `PATCH
/api/backlog/:id` sets the status of the request's whole group, not one row: a decision is
    about the primitive; a request arriving after it is open and shows as new on the group.
    Backlog is its own nav page beside References. With no page left unbuilt, `PlaceholderView`
    and `meta.plannedIn` are gone (the run page's `PlannedPanel`s for P1D.11 and P1D.12 stay).
    Acceptance: `acceptance/backlog.test.ts` and `ui:screens` (a seed's breakdown pasted on the
    page turns ready live and puts its buildable items in the Backlog, ranked first).

**Phase 1D is complete.** The eval batch comes next.

## Deferred until real use shows a need

- The schema-driven form editor (P1D.4) and `GET /api/catalogue`. G3's inline text edits plus
  JSON edit meet the exit criteria ("only small edits at the gates").
- The spec diff.
- Export metadata (P1D.9: title, description, hashtags). It needs its own prompt written into the
  design doc first (prompts are verbatim copies of the doc). Until then Exports ships with the
  list, downloads and copying the video's title.
- P1C.13 asset seeding, P1D.11 and P1D.12: placeholders.

## Exit criteria coverage

- U8 makes the first of the three required videos from the UI, records its cost and render time,
  and links every fact to its chunk.
- The Memory page (U10) confirms no repeated hook, main pattern sequence or ending across videos.
- The Backlog page (U11) is where the top missing primitives are chosen.
- The asset-seeding criterion waits on P1C.13.
