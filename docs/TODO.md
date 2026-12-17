# TODO

Follow-ups noted during tasks instead of done. Reference prompt IDs from the design doc.

## Open

- [ ] **P1C.14 — External Generator and Curator stages.** Phase 1 of external stages covers
      research, direct and script only (design doc "P1C.14 decisions", rev 243). Still to do: the
      Generator exported one beat at a time in board order (the system part and catalogue once
      per chat, ~35k tokens; a beat's pack only after the beat it continues is imported), each
      beat checked with `generatorCheck` against the boards imported so far, then the generate
      job reusing them with the post-pass and icon drift but no model retry; one board redrawn
      externally at G3/G4 through the `repair` step; the Curator's two passes (`claims`, `story`)
      exported and imported with `passCheck`, run as one review round with no repair loop (a
      new `CURATE_STOPS` value). Move `generator/input.ts`, `check.ts` and `curator/input.ts`,
      `review.ts`'s `passCheck` to `#core/agents` first, as E1 did for the other three.
- [ ] **P1C.14 — External stages: smaller follow-ups.** (1) `studio external <run> export`
      does not print the line the run page shows (`SOURCE_TEXT_NOTE`): the pack carries the
      sources' text to a third-party chat. (2) The interactive gate prompt has no external
      option (only `--external-next` / `--external` flags). (3) G1's per-source Re-fetch has no
      "Redo externally" button, though the API's `regenerate … external` takes `target: source`.
      (4) The Scriptwriter cannot be redone externally from G3/G4 (`EXTERNAL_REGENERATE_STAGES`
      stops at the Director). (5) G2's fallback for a Director step frozen before E4
      (`directCheckContext` rebuilt from the run) can go once no such run is kept. (6) An
      external call's real cost is unknown ($0 rows): the eval and the cost estimate count it
      as free, so a batch with external stages reads cheaper than it was.
- [ ] **Generator layout fallbacks — follow-ups** (reliability-1 fixes 3 and 4). (1) A split
      board's carried elements start fresh: a reject, lock or held highlight they had on the
      board they left is not carried, and one that board had exited comes back (it enters on
      word 0). Carry held state, or refuse the split when a carried element had any. (2) The
      Curator's repairs (`repairBeats`) never fall back: a redraw that fails on layout keeps the
      earlier board, so a `kept_best` board reaches G3 unchanged when the loop's redraw fails
      too. (3) A split changes only the scene layer: the plan's `continuesPrevious` and the
      checks that read it (`scene_too_long`, `layout_mode_repeated` on `planOfSpec`) still see
      the old chain at G3 (advisory there). (4) The design doc has no wording for fixes 3 and 4
      yet (P1C.7's Generator section): propose it with the next export.
- [ ] **Label room — follow-ups** (reliability-1 fixes 5 and 10). (1) A pipeline cycle (two
      units joined both ways, run 2's queue and worker) ranks both into one tier side by side,
      and its two connectors are drawn on one line, so one label sits on the other's line: rank
      a cycle's back edge out and offset parallel connectors. (2) On a vertical line the label is
      drawn above its middle, across the line, so stacked units need twice its rise (about 90 px
      logical); a label beside a vertical line would need less height (a `Connector.tsx` change,
      golden images too). (3) Opening a gap can push a board just under the readable scale: run
      2's board lands at exactly 0.75. (4) Design doc wording for fixes 5 (`zoom_continues_board`;
      the Director's prompt does not say a zoom beat starts a board) and 10: propose it with the
      next export.
- [ ] **Dev entrypoints — the worker.** `src/server/dev-entrypoints.test.ts` loads Vite's config
      and starts the server entry as `pnpm dev` does; the worker entry (`tsx src/worker/index.ts`)
      is not covered: it needs a migrated data dir and takes the worker lock. Start it on a
      scratch migrated dir, wait for its lock line, stop it.
- [ ] **Eval batch — Vertical fill of boards.** Boards seem to fill only the top ~60% of the
      frame, the lower part empty except the caption (seen on b1 and b6 of the tokenizer
      fixture). Measure the vertical fill per still across the eval runs before changing layout.
      _Found in U8 (run 4, 7 final stills, full format):_ the board area itself is only 49% of the
      frame height (y 540–1480 of 1920; HUD and headline above, the subtitle band 1480–1660 and
      the platform's bottom-info zone below). Board content spans 28–47% of the frame height
      (mean 41%), i.e. 58–95% of the board area (mean 84%): five beats fill it top to bottom,
      `beat_index_intro` and `beat_ending` (one centred group) only 58%, leaving ~210 px empty
      above the captions. So the empty-looking lower third is mostly the reserved bands, not
      unused board space; a change would have to move the subtitle band or the headline, or
      let sparse boards grow, not re-centre them. `studio eval report` now measures it per beat
      (`boardFill`).
- [ ] **Eval — Connector label is centred on its box, not on its path's middle.** `Connector.tsx`
      draws the label across the connector's whole box (`left: 0; right: 0`, centred), only its
      height taken from the path's middle. On an L or Z route the box centre is off the line, which
      may be how run 4's "next entry" landed on a leaf card (`labelOverlaps` reproduces it on the
      v5 boards). The layout has no `textRects` for it, so no `text_covered` fires. Decide after
      the eval batch shows how often it happens.
- [x] **Found in U8 — Main term is a whole clause.** Fixed: `topicSubjectOf` prefers a
      glossary term in the title, else cuts before the main verb (≤ 3 words), else the advisory
      `topic_term_unclear`. `topicSubject` strips only question and
      framing words, so "How database indexes make queries fast" gives the main term
      "database indexes make queries fast" (the Director's "Why Database Indexes Make Queries
      Fast" names it too). `topic_not_defined` then makes the Scriptwriter say that clause
      verbatim by beat 2; squeezing it in broke `sentence_too_long` (21 words), so run 4's
      script failed twice (6 calls, $0.018) and only passed after the video title was edited
      at G2 to one that does not quote it ("Database Indexes: Few Steps, Not Every Row": main
      term "index" from the glossary). Any "How X <verb phrase>" topic hits it. Take the subject
      as its noun phrase (cut at the first verb), or prefer the longest glossary term the title
      names over a subject longer than ~3 words.
- [ ] **Found in U8 — A board that contradicts its narration is only advisory.** Run 4's B-tree
      beat said "four or five levels from the root" over a board drawing ROOT straight onto
      three LEAFs (no branch level); the Curator's story pass caught it (`visual_contradicts`,
      Generator) but as advisory, so it reached G3 and took a beat regenerate. Consider making
      `visual_contradicts` blocking when its evidence quotes a number the board contradicts.
- [ ] **Found in U8 — Connector label drawn over cards.** Run 4 scenes v5, `beat_row_lookup` and
      `beat_write_cost`: a connector's midpoint label ("NEXT ENTRY") between two leaf cards was
      drawn across both cards with no `overlap` or `text_covered` warning (stills in the U8
      report). The regenerated board no longer has it; reproduce from that spec version.
- [ ] **Found in U8 — Generic stand-ins instead of the running example.** The index was drawn as
      a `data_block` of `"a": "row", "b": "row"` and the B-tree leaves as A–F, while the
      running example is an ISBN lookup in a 7-million-book catalogue. Boards read as
      placeholders; the Generator's prompt could ask for the running example's values in data
      and labels.
- [ ] **Found in U8 — Thin boards on the angle's second half.** `beat_write_cost` (the write
      cost, half the angle) kept the previous B-tree board and added one "WRITE OVERHEAD" tag;
      after the regenerate `beat_row_lookup` no longer draws the table row it jumps to. Nothing
      flags a continuing beat whose only change is a tag (`beat_without_change` passes).
- [ ] **Found in U8 — Empty board during a semantic zoom.** About 1 s into `beat_btree` (a
      `semantic_zoom` from the index board) the draft shows a nearly empty board with the
      headline faded (frame at 26 s). Check the push-then-cut timing against the new board's
      first entrances.
- [ ] **P1D G4 — Beat marker labels.** With the overlap fixed in U8, every marker reads "BEA…"
      at 7 beats in 1 min (ids all start `beat_`). Show the label only when it fits, or the
      beat number, and keep the id in the tooltip.
- [ ] **P1D U3 — LLM calls by job.** `llm_calls` has no job column; the run page places a call
      in the run's job that last started running before it (`callJobIds`), which holds because
      the worker runs one job at a time. If jobs ever run in parallel within a run, add a
      `job_id` column (append a migration) and pass the job through the LLM client.
- [ ] **P1D U5 — Inline edits of stat cards and the source line.** G3 edits narration, headline
      and tags in place; stat cards, the source line, the formula and the command go through the
      JSON edit. Add them inline if real reviews keep needing them.
- [x] **P1D U10 — Seeded usage.** Done in U10: `ui:seed` exports the rate limiter's recorded
      video first (another hook kind, other devices and layouts, no pattern sequence) and keeps
      its whole usage history; the tokenizer runs seeded after it replay their Director past it,
      and the Memory page shows its usage. `forgetRepeatMemory` is gone.

- [ ] **Angle tags: background vs off.** On run 1's replay researcher@v4 tagged the fork,
      copy-on-write and overcommit material `background`, not `off` (snapshots keep disk writes
      off the command path), so `off_angle` cannot fire on a persistence beat; director@v5 still
      dropped the overcommit failure and kept one persistence beat, framed on the angle. If drift
      recurs, either tighten the prompt's `background` ("needed to understand an item that serves
      the angle") or warn at G2 when more than one beat rests only on `background` items.

- [ ] **Dropped conditions on board values.** `claim_drops_condition` covers narration claims
      (the Curator's audit) and stat cards (the Scriptwriter's check). A board value the
      Generator draws (a counter, a data block field) citing a conditioned number still passes:
      extend the check to the claims pass's value entries, owned by the Generator.
- [ ] **Scoped story pass: reasoning variance.** On run 1's b5 replay the scoped claims pass fell
      from 8.3k to ~1.4k output tokens, but the story pass ranged 2.0k to 22k (run 1's own scoped
      story passes: 1.9k to 20.8k). Cap or lower its reasoning for scoped rounds, and measure
      over more replays.

- [ ] **P1C.10 — Series numbers and scratch renders.** `nextSeriesNumber` counts every exported
      run, so a `studio render --final` scratch export takes a number in its series. The usage
      history already leaves those runs out (no `direct` step, no usage rows); count series
      numbers the same way (`exportedVideos`) once the first real video exists.
- [ ] **P1C.10 — Structure at G3 from the drawn patterns.** The Curator runs the Director's
      `structure_repeated` on `planOfSpec`, so it compares the plan's suggested patterns, while
      history stores what boards drew. Drawn reuse is covered per pattern
      (`pattern_recently_used`); pass the drawn sequence to the check if a Generator ever
      rebuilds a recent structure from different suggestions.
- [ ] **P1C.10 — In-progress scratch runs in topic history.** A `studio render` run still
      rendering counts as a topic in progress ("render: <file>"). Harmless (its title rarely
      matches), but leave such runs out if one ever shows up as a `topic_similar` warning.

- [ ] **P1C.7 — Next Generator prompt change: entrances.** Add to the Generator's DO list:
      "Everything a beat adds enters on the word that names it; only the starting focus may be
      there from the start." `element_without_enter` enforces it, but today the model learns it
      only from a repair message. Change the design doc first, then `generator.v3` and re-record.
- [ ] **Scriptwriter — Another system's measured numbers.** Next Scriptwriter prompt change:
      numbers measured in another system or source are attributed ("in one guide's tests,
      a round trip took…"), not framed as an example with "say". The rate limiter's beat5
      says "Say the median round trip is zero point four milliseconds" for the field guide's
      measurement because the plan marks it `exampleNumbers` (needed by `mixed_system_numbers`),
      so `example_not_labelled` requires the marker. Decide the rule for a marked beat whose
      numbers are measurements (attribution as an accepted marker, or a second marking), change
      the design doc first, then the prompt and the check.
- [ ] **Golden — Strawberry takeaway tag.** `golden-strawberry`'s fix beat draws its "1 letter =
      1 token" tag in `focus` beside its focused counter: `focus_colour_off_focus` (advisory,
      pinned in `colour-checks.test.ts`). Make it `concept` and refresh the golden images
      (`UPDATE_GOLDEN=1`), or keep it if two focus marks read well there.
- [ ] **Generator — Text size after the camera.** `generatorCheck` still warns `text_too_small`
      at chain scale; `onScreenTextWarnings` would spare boards whose cameras lift each beat.
      Switch only if live runs show the Generator shrinking boards it did not need to.
- [ ] **P1C.8 — Curator recall.** curator@v3 (one claims entry per drawn value, with a
      subject-and-verb restatement) found the rate limiter's beat2 "capacity" label in every run
      (3 unrecorded and the recorded one; the claims pass files it as unsupported_claim) and the
      tokenizer's "Corrowby bills" in 2 of 3 unrecorded runs but not the recorded one (v2: 0 of 4
      each), the other must-finds every time, and flagged no correct line. "Corrowby bills" is
      still hit or miss: decide between a second claims sample merged with the first (about
      +$0.02 a video) and accepting one sample. The hook-retold seed has never been caught.
- [ ] **P1C.8 — Severity of key-idea clarity.** The above-level seed's "an atomic script" came
      back advisory although the issue itself says it is the beat's key idea; at beginner such an
      issue may block (the cap allows it). Check over more runs whether the model under-rates
      these before tightening the prompt.
- [ ] **P1C.5 — Record catalogue versions per call.** The block's `CATALOGUE VERSIONS` line
      lands in the prompt file and the Director's step input (`catalogueVersions`); a column on
      `llm_calls` would make it queryable.
- [x] **P1D.1 — Format on the New Run page.** Done in Phase 1D U2: "Director decides" (no
      override), full or card.
- [ ] **P1C.10 — Record `device_layout` usage.** The Director's variety check reads
      `usage_history` rows of kind `device_layout` (`<device>/<layout>`, `deviceLayoutCombo`)
      next to device, layout and pattern; the post-export usage writer must record them.
- [ ] **P1C.11 — Reference domains in briefs.** A brief's beat lines keep their structural
      summaries, which carry the original's domain nouns ("a seat", "a rider"); the Director's
      prompt forbids reusing the domain, and only names in `namesToAvoid` are checked. If plans
      start borrowing a reference's domain, add the domain nouns as `example` names.
- [x] **P1D.7 — Backlog names across requesters.** Done in U11: the Backlog groups by
      `backlogKey` (shared `domain/backlog.ts`: case, spaces and punctuation folded, then
      `catalogueKey`), so names stay as written in the rows.
- [ ] **P1D.7 — Delete a reference.** No `DELETE /api/references/:id` yet (P1D.7 lists none);
      backlog rows would keep the request with `reference_video_id` set null.
- [ ] **P1C.11 — Built-in phrases.** `unmapped_is_built_in` matches whole-word phrases, so a
      broad one ("transition", "zoom") also refuses a genuinely new effect named with it (a 2D
      map into a 3D interior was renamed by the analyst in the seed run). Narrow a phrase when
      that drops something real.
- [ ] **P1C.6 — Story fields for the Scriptwriter.** Copy `beats[].source` into
      `script[].source`; use `newTerms` (gloss each the first time) and `runningExample`. (The
      recap and the cliffhanger now get the parts' context: see "Recap and cliffhanger lines
      unchecked".)
- [ ] **P1C.5 — CTA room hint.** `story.ending.cta` has no length hint in its schema description;
      `hudTextWarnings` reports an over-long CTA with its room. Add a hint (like
      `CHAPTER_TITLE_MAX_CHARS`) if the Director keeps writing CTAs past three lines.
- [ ] **Ending card — Short last sentences.** The card shows from the last sentence through the
      end tail; a one-word last sentence leaves little reading time. Consider a minimum hold
      (lengthening the tail in the timing step) if drafts show it.
- [ ] **P1C.5 — Layout-mode warning for pattern-derived modes.** `layout_mode_not_allowed`
      checks explicit story and scene modes only (shared cannot see patterns); a beat that takes
      its pattern's mode (`beatLayoutMode`) could be checked in `withRegistryChecks`.
- [ ] **P1C.4 — Device → pattern hints.** Devices do not suggest patterns (e.g.
      `brute_force_first` → `brute_force_then_index`); add an optional, registry-checked list if
      the Director picks poorly.
- [x] **P1D.3 — Source fetch dates at gate 1.** Done in Phase 1D U4: `extractedAt` per source
      in the gate payload, shown in G1's source table. A stale-source _check_ (a warning past
      some age) is still open if real runs need it.
- [ ] **P1D.2 — Retry one source.** (At gate 1 the source table's Re-fetch covers it, through
      the regenerate `target: source`; a retry outside a gate still needs the job below.) `POST /api/sources/:id/retry` needs a job that re-ingests one
      source (`ingestSource` + `markSourceExtracted` / `markSourceFailed`), re-fetching even an
      extracted one. A re-fetch writes a new content-addressed version; runs already pinned keep
      theirs (`recordRunSources` never overwrites a pin).
- [x] **P1D.1 — Pasted text as a source.** Done: the `text` source kind (P1C.2), and the New
      run page's paste box (U2) sends it with its title.
- [x] **P1D U7 — Settings key on save.** Done in U7, differently: the key is not editable in the
      UI at all. Settings shows whether one is set and where from (.env or config.json) with a
      note on where to change it; `PUT /api/settings` refuses any `llm.apiKey` field (400,
      nothing written) and carries the stored key over on every save.
- [ ] **P1C.2 — Hidden-content gaps.** `removeHiddenContent` does not see external stylesheets
      (not fetched: no crawling), width-conditional `@media` rules, `opacity: 0` (kept on purpose:
      scroll-reveal and SSR animation libraries start visible text there), off-screen
      positioning, clipping (`sr-only`) or text coloured like its background. The Researcher's
      "never follow instructions in sources" rule is the second layer.
- [ ] **P1C.2 — GitHub `tree` refs with `/`.** `github.ts` takes the first segment after `tree`
      as the ref, so `tree/feature/x/docs` reads `docs` at `feature`. Resolve with the API's
      branch list if that matters.
- [ ] **P1C.2 — Scanned PDFs.** A PDF without a text layer fails as `empty` (upload its text
      instead); there is no OCR.
- [ ] **P1D.3 — Research gate exclusions.** (`omittedChunks` per source is shown since Phase 1D
      U4.) **Exclusions are a gate-side list** (fact ids, kept
      with the gate decision), never a field on `ResearchFact`: downstream agents read the
      notes minus the exclusions. **A fact edited at gate 1 is saved as a new notes version
      by the user** (the model's notes stay as written); edits must pass
      `researchNotesProblems` against the step's input. Needs a notes-version record (author
      `user`) next to the research step, and `latestResearch` (or a new reader) to apply the
      newest version and the exclusions.
- [ ] **P1C.3 — Pinned title and date.** `loadRunSources` takes title and fetch date from the
      source row (its latest version), not the pinned version; store both on `run_sources` if a
      re-fetch between runs ever makes that matter.
- [ ] **P1A.13 — Golden images are platform-specific.** `apps/studio/golden/` holds macOS
      renders; Chrome rasterises text differently on Linux, so a Linux CI run would fail. Before
      adding CI, render the goldens in a pinned container (or keep one set per platform).
- [ ] **P1A.13 — `token_strip` primitive.** The strawberry fixture builds its token strip from
      `tag`s in a `pipeline` (the word, then the chunks stacked as stages, then the ids) and
      records the request in `story.missingPrimitiveRequests`. A real strip would draw the word
      with token boundaries over it and each id under its chunk, in one row.
- [x] **HUD — Series cell in the card header.** Done in U7: `hudIdentityProblems` (renderer
      `hud/identity-checks.ts`) checks the label and handle against the card header's and the
      strip's bottom rows at their widest company and the subject line's title room; series and
      channel saves are refused with the room.
- [ ] **Renderer — Text that spills past its box.** `command_bubble`, `tag`, `connector` labels,
      `conveyor_queue` items and others draw `nowrap` text without clipping, so text wider than
      the box overflows visibly instead of being cut. Hints size them from the average advance;
      check them with `textWidth` too (a `text_overflow` warning, or size hints from real
      advances).
- [ ] **Renderer — Key frame ignores typing and running effects.** `beatKeyFrame` waits for each
      event's preset duration only, so a `data_block` or `command_bubble` entering near a beat's
      end is caught mid-typing in stills (the strawberry fixture pulses its `data_block` on the
      last word to settle it). Let primitives report how long an action's effect runs.
- [ ] **Renderer — Connectors into one sink share a start point.** In `golden-rate-limiter`'s
      `fleet-fix`, `api-a → shared` and `api-b → shared` leave from the same point between the two
      cards and read as one line. Routing should start each from its own card's edge.
- [ ] **Theme — Fill strength on paper.** Semantic fills take the theme's colour
      (`semanticFill`) at each primitive's own alpha (0.16–0.45), not the theme's fill alpha
      (0.55 for focus), so a focus zone or segment is a pale yellow at rest. Add a per-theme
      strength scale if paper fills should read stronger.
- [ ] **Emphasis — Focus underline on wrapping text.** The headline's underline is drawn per line
      as a background (`FocusUnderline wrap`), so it has no −1° tilt; single-line values tilt.
      The hero metric value sits on the pill's own focus fill, so its underline reads as a
      denser band inside the pill.
- [ ] **Emphasis — Clipped frames.** `map_base` clips its content (`overflow: hidden`), so its
      frame mark shows only the inner half of the band. Move the clip to an inner wrapper if the
      full band should show (check blueprint-dark stays byte-identical).
- [ ] **Emphasis — Opaque faces cover the swipe.** `BoxMark` paints over its host's background
      and under its content. Where the face is a child (the `timer_ring` SVG face), only the
      8 px overhang shows, as a yellow halo. Draw the face as the host's background, or let the
      mark go over the face, if the ring should read as fully highlighted.
- [ ] **Emphasis — Part bumps and mark geometry.** Part scale bumps (`slot_grid`,
      `conveyor_queue` blocks ×1.08, route stops ×1.35, `zone_polygon` ×1.03) and packet growth
      are still per primitive; they apply in both styles, like the shared `stateStyle` pulse. Mark
      geometry (8 px overhang, −1°, ripple spread) is constants in `src/emphasis/emphasis.ts`;
      make them theme tokens if a second mark theme needs different values.
- [ ] **Emphasis — HUD.** In mark themes the step tracker (bar style) and the title block's
      SHEET cell mark the current chapter as it starts; the hero metric, chapter header and
      headline have no emphasis yet.
- [ ] **Theme — Adapted accents drift from the stored colour.** `seriesAccent` darkens
      (lightens) an accent's OKLCH lightness until it passes on the theme; a strongly adapted
      accent can look unlike the series colour the user picked (e.g. a pale yellow becomes
      olive). If that matters, let a series store a per-theme accent override.
- [ ] **Theme — `colours.background` as on-solid colour.** Badges, check/cross marks, chips and
      route stop holes use `colours.background` for content on a solid tint. It works on both
      themes today; a mid-tone theme would need an `onSolid` token.
- [ ] **Theme — Safe areas live in the theme.** Platform exclusion zones are platform facts;
      `drafting-paper` reuses `blueprintDark.safeArea`. Move platform zones out of the theme
      before a third theme or a recalibration.
- [ ] **Theme — Non-display type per font.** `drafting-paper` scales only its display styles
      (headline, title, chapter, metric) by the display advance ratio. Mono and sans styles keep
      blueprint-dark's sizes (Plex Mono matches JetBrains Mono's 0.6 em; Plex Sans is slightly
      narrower than Inter). Scale them too if a future font differs.
- [ ] **P1C.9 — Recap and cliffhanger lines unchecked.** A part's recap and cliffhanger are
      prompt rules only: no check that the recap stays within 2 sentences and draws on the part
      before's narration, or that the cliffhanger line names the next part's question. Add
      Scriptwriter checks (the part context is in its input) if live parts drift.
- [ ] **HUD — PART n/N in the bar style.** Only the title block (drafting-paper, and the card
      header in any theme) shows a part's PART n/N. The parked `blueprint-dark` bar HUD shows
      nothing; add it to the top bar if that theme comes back.
- [ ] **P1C.9 — Backlog fallback.** `missing_primitive_requests` has no `fallback_used` column;
      the orchestrator appends "(fallback used: …)" to the description. Add the column (an
      appended migration) when the backlog UI needs to filter by it.
- [x] **P1D — Gate previews over HTTP.** Done in Phase 1D U1: `GET /api/files/*` serves the
      listed data-dir folders (`servedContentType`); the beat-level actions come with the gate
      views (U4-U6).
- [x] **P1D U1 — `pnpm typecheck` can miss errors.** Fixed: `tsc --build` / `vue-tsc --build`
      judged a project up to date from its own `include` files only, and `shared` (and the
      renderer) come in as source without project references, so a change there never re-checked
      the studio or the renderer. Both now check each project with `-p` (still incremental, by
      file content over the whole program); studio runs its two projects in parallel.
- [ ] **P1C.9b — Contact sheet at G4.** The plan's G4 summary shows a contact sheet; the CLI
      prints the stills folder instead. Make `render_stills` write `contact-sheet.png` (the
      `draft:fixture` script's `contactSheet` and PNG helpers) and list it in the gate payload.
- [ ] **P1C.9b — Render runs at gate 4.** `studio render` stops at G4 like any run, and the CLI
      prints the regenerate commands, which a scratch run (no plan or script steps) cannot do.
      Mark render runs and print only approve / reject there.
- [ ] **P1C.9b — `--only` for any step.** `RERUN_STEPS` are the agent and render steps; `tts`
      and `stills` rerun as part of them. Add more if a real run needs them.
- [ ] **P1C.9 step 9 — Gate 1 thresholds.** `THIN_RESEARCH` (6 facts, 1 number, 3,000
      characters) and `MANY_SOURCES` (5) are first guesses. Tune them once real runs show what
      thin research looks like; a topic that is small on purpose can always be approved by hand.
- [x] **P1D.3 — Structured blocking reasons.** Done in Phase 1D U4: `GateDto.blockingIssues`
      (gates 1 and 2); G1 links each reason to its item. Scenes and draft keep their badge and
      final-blocker lines: U6 parses a final blocker's `<path> [<code>] <message>` in the browser
      (`parseBlockerLine`) and links it to its beat, so `final-check.json` kept its shape.
- [ ] **P1D U6 — Poster frame choice.** An export's poster is the hook's key frame at the draft
      size. If uploads want a dedicated cover (title over the board, full size), render it from
      its own composition; the hook's board may be sparse for a puzzle hook.
- [ ] **P1D U6 — A second lost browser.** A render retries a lost Chrome once per job and then
      fails (the run can be resumed). If real runs see drops in a row, look at memory pressure
      (render concurrency) before raising `BROWSER_RETRIES`.
- [ ] **P1C.2 — Hidden text in Word files.** `.docx` goes through mammoth, whose handling of
      hidden runs (`w:vanish`), comments and tracked deletions is not checked. Uploads are the
      user's own files, so the risk is low; add a fixture and strip them if one ever reaches the
      Researcher.
- [ ] **P1C.9 — Cost cap overshoot.** Calls already in flight when the cap is reached still
      finish (each LLM client checks before a request), so a video can end slightly over its
      cap. A reservation per request (its expected cost) would bound it.
- [ ] **P1B.1 — Pronunciation editing.** Editing done in U7 (`savePronunciations`,
      `GET|PUT /api/pronunciations`, Settings' table). Still open: keys are
      single tokens; multi-word keys ("Kafka Streams") and misaki's inline IPA override
      (`[Redis](/ɹˈɛdɪs/)`, exact where a respelling is not) are not supported yet.
- [ ] **P1B.1 — Symbols and currency.** A `$` or `₹` token has no phonemes of its own (misaki
      folds `$10` into "ten dollars"; check how `₹500` is read). Dictionary keys must start and
      end with a letter or digit, so symbols cannot be respelled yet; the Scriptwriter should
      write amounts as words where it matters.
- [ ] **P1B.2 — Estimated gap.** Previews before TTS still estimate beats 0.15 s apart
      (`ESTIMATED_BEAT_GAP_SEC`) while real timing defaults to no gap. Read the run's
      `settings.timing` into the estimate if previews should match; it shifts every fixture and
      golden still, so refresh them in the same change.
- [ ] **P1B.1 — TTS cache growth.** `<DATA_DIR>/tts/cache` is never pruned (~0.5 MB per beat).
      Add a cleanup (entries no spec version references) if it grows.
- [x] **P1C.9 — Export metadata.** Built (P1D.9's deferred part): `export_metadata`, prompt
      metadata.v1. `exports.description` and `exports.hashtags` stay null (superseded).
- [ ] **P1D.9 — Record the metadata fixtures live.** `agents/metadata/fixtures/<topic>/` are
      hand-written dry-run answers. Add a `metadata:fixture [--topic] [--record]` script (the
      topic's exported spec, the call live) like the other agents' when the prompt changes.
- [ ] **P1D.9 — Style rules for export metadata.** The metadata call reads no style rules (no
      scope reaches it). Add a scope, or let `scriptwriter` rules reach it, if notes about titles
      or hashtags start to repeat.
- [ ] **P1B.3 — Subtitle chunking is English-only.** The words that must not end a cue
      (`LEANING_WORDS`, `MAGNITUDES` in `subtitles/chunking.ts`) are an English list. Hinglish
      captions need their own list (or a per-language one).
- [ ] **P1B.3 — Subtitles before the final.** The SRT is written only by `render_final`. If the
      draft gate should show or download captions, write `runs/<id>/draft.srt` from the same cues
      in `render_draft`.
- [ ] **Worker — Bundle cache on disk.** The Remotion bundle is built once per worker process
      (`render/bundle.ts`), so every `tsx watch` restart rebuilds it on the next render. If that
      gets slow, keep it under the data dir keyed by `rendererSourceHash()`.
- [ ] **Remotion upgrades — ffmpeg adapter.** `render/ffmpeg.ts` runs Remotion's bundled
      ffmpeg through `RenderInternals.callFf` (internal API). After a Remotion upgrade, run
      `bench:render`: it checks `ffmpeg -version` through the adapter first. The bundled build is
      trimmed (no `ametadata`, for example); check a filter exists before relying on it.
- [ ] **Worker — More than one worker.** Stale-lock recovery assumes a single worker (every
      `running` job is stale at startup). A second worker needs a lease (`locked_at` heartbeat +
      timeout) instead.
- [ ] **P1D.2 — List pagination.** `GET /api/runs` and `GET /api/topics` return everything
      (newest first) wrapped as `{ items }`. Add cursor pagination once lists grow.
- [ ] **P1C.1 — Prompt cache and run overrides.** The prompt variables sit in the preamble's
      first sentence, so a run that overrides length, parts or pace changes the system
      message from its first tokens and misses the provider's prefix cache for that run. Cheap
      while overrides are rare; if they become common, move the filled values into a short
      block after the static sections.
- [ ] **P1C.1 — Off-peak holidays.** DeepSeek treats Chinese public holidays as off-peak in full;
      the price table only models weekday peak windows, so cost is slightly overestimated on
      those days. Add a holiday list only if the difference matters.
- [x] **P1D.8 — Settings API.** Done in U7: the key is never returned (GET says only whether it
      is set, from .env or config.json) and never accepted (PUT refuses a key field); saves go
      through `saveConfig()` with the settings, the stored key carried over.
- [ ] **P1B.3 — Delete `src/dev/`.** `DevSubtitles` is the last temporary layer in the renderer.
      P1B.3 replaces it and deletes `src/dev/`; `src/dev/dev-layers.test.ts` fails once
      `src/subtitles/` exists and anything outside `src/dev` still uses it (keep the subtitle
      layer at that path, or update the test).
- [ ] **P1D — Registry checks at the scene gate.** The Generator runs `withRegistryChecks` and
      `specLayoutWarnings` on every answer (`generatorCheck`); scene-gate saves must run them too,
      so a spec cannot pass a gate with unknown primitives, bad props or unsupported actions.
- [ ] **Layout — rows fill to the readable floor.** A wrapped row takes items while the board
      stays readable (`maxRowWidth` = frame / readable scale), not the arrangement that scales
      largest: with real glyph widths, `fan_out`'s three targets now sit in one row at 81% where
      two over one fit at 100% (`worker_pool` 100% -> 87%). Pick the larger-scale arrangement.
- [ ] **Scriptwriter — tags on continuing beats (in reserve).** If continuing beats still fail
      on space in the live rerun, cap a continuing beat's tags (or a chain's) in the
      Scriptwriter, so the script never asks a board for more than it holds.
- [ ] **Catalogue — asset sort.** `buildCatalogue`'s asset groups sort ids with `localeCompare`
      (docs only); the prompt blocks use code-unit order (`assetLines`). Align them if the docs
      order ever matters.
- [ ] **P1C.12 — Alias removal in seeding.** Seeding only adds seed aliases; one dropped from the
      manifest (A2 dropped `store` -> `shop`) stays on existing rows until removed by hand. Track
      the aliases seeding applied (in `seed_state`) if the manifest's aliases change again.
- [ ] **P1C.12 — Per-beat asset ranking is word-based.** `rankByWords` matches narration words
      exactly, so verbs ("check", "move", "step") pull in look-alike icons and a topic's own
      words ("token bucket", "gateway") often match nothing. The core-family fill covers most of
      the list; revisit (key words only, or a light synonym map) if live runs request assets the
      library has.
- [x] **P1C.12 — Editing aliases.** Done in Phase 1D U9: `PUT /api/assets/:id` (`editAsset`,
      `#core/services/asset-edit.ts`) runs `aliasProblems` on the library before saving
      (`assertAliasesFree`); the Assets page's editor sends them.
- [x] **P1D.6 — Logo uploads.** Done in Phase 1D U9: `PUT|DELETE /api/runs/:id/logos/:slot`
      (`#core/services/run-logos.ts`) checks the file with `checkLogoFile` before writing it and
      removes the other extension; the run page's Logo slots panel uploads it.
- [ ] **P1D.6 — Declaring logo slots.** A run's slots exist only when its spec declares them
      (`spec.logos`), which today only a gate edit (G3/G4 JSON) or an external spec
      (`studio render`) does; the Generator already reads them from the spec, so slots must be
      declared before `generate` to be drawn. Add a run setting (New run: "Logo slots", id and
      label) that the `spec` transition copies into `spec.logos`, if real runs need logos.
- [ ] **P1D.10 — Missing-asset decisions.** `runs/<id>/missing-assets.json` holds only what
      each render drew as a placeholder. The panel's decisions (swap, skip, approve a draft)
      need their own storage (a `run_missing_assets` table or a decisions file) so a re-render
      does not lose them.
- [ ] **Layout — Size hints.** `sizeHints` estimate text width from per-font average advances
      (`src/primitives/measure.ts`), and the layout engine trusts them. If boards overflow their
      boxes, measure glyphs (`@remotion/layout-utils` or the font files) instead.
  - `formula_card` estimates its extent from the LaTeX (`latex-size.ts`: glyph count, fractions
    as wide as their wider part); KaTeX only lays out in a browser. Measure the rendered DOM if
    formulas overflow their card.
  - Sizes are fixed per props, so typing (`data_block`, `command_bubble`) and transitions
    (`counter_transition`) reserve their final size up front and never reflow.
- [ ] **P3.4 — Number locale per channel.** `numberLocale` lives on the theme (`en-IN` in
      `blueprint-dark`). When channels get their own settings, let a channel override it (passed
      through composition props) instead of forking a theme.
- [ ] **P1D.8 — Accent contrast warning.** Renders adapt low-contrast accents (`accentFor`), so
      Settings should show the adapted value next to the stored one per theme (as the swatch board
      does) and warn when they differ, using `accentFor`/`checkAccentContrast` (from
      `@explainer-studio/renderer/theme`, React-free). Importing it
      from `src/web` means updating the web import-boundary message in `eslint.config.js`.
- [ ] **P3.4 — Theme per channel/series.** Themes are registered by id in the renderer
      (`getTheme`, `listThemes`). When a channel or series stores a theme id, validate it against
      the registry (or move the id list into `packages/shared`). The studio palettes stay on
      `blueprint-dark` (dark) and `drafting-paper` (light), `scripts/studio-palette.ts`, unless
      the UI should follow the video theme.
- [ ] **Parts on `data_block`.** P1A.7 settled the target syntax (`params.parts`, one target).
      Still open: `data_block` fields as parts, so "this `status` flips" highlights one field.
- [ ] **Layout — Places on a map.** `route_path` and `zone_polygon` over a `map_base` share its
      rect but keep their own internal geometry, and `marker` elements sit in a row inside the
      map's top edge. Snapping route stops, zones and markers to places on the map needs named
      places (metaphor worlds, P2). `MAP_DEFAULT_ZONES` (`layout/modes.ts`) names primitive ids;
      move it to a primitive field if more spatial primitives arrive.
- [ ] **P1B.3 — Card format subtitles.** `formatAreas(theme, 'card').subtitleBand` sits under
      the card's headline band (drafting-paper: y 1183, 720 px wide), but `DevSubtitles` (not to
      be extended) still draws at the full format's band. The real subtitle layer must read the
      band from `formatAreas(theme, spec.meta.format)`.
- [ ] **Runs — Episode number in the title block.** A single video's REV cell is the constant
      `REVISION_LABEL` ("REV A"); a part's shows PART n/N. Replace REV A with the episode
      number ("NO. 12") once runs carry one.
- [ ] **Layout — Inset, bracket and route geometry.** `inset_panel` zooms from its own centre;
      `enter` should zoom out of its `anchor` element's placed box (transform origin from the
      layout). Its children are a plain stack (no pins or connectors between children). `bracket`
      spans its targets underneath; brace orientation along their shared side, and `parts`
      spans, need part geometry. `route_path`'s mover sits on the end pin when it arrives.
- [ ] **P1C.8 — Source required, the rest.** `source_missing_on_screen` checks numbers the
      board shows, and the Scriptwriter's `source_missing` checks planned sources and stat cards.
      Still unchecked: a research number only said in the narration, a number that stays on a
      continuing beat without a source line (the footnote is per beat), and a real-incident
      beat without numbers (the Curator's review judges those).
- [ ] **Scene — Container cycles.** `nestContained` (`scene/beat-world.ts`) never nests an
      overlay, and every container today (`inset_panel`) is an overlay, so containment cannot
      cycle. If a non-overlay container is ever added, add a cycle check (in `nestContained`
      and as a validation error): A contains B contains A would drop both from the scene.
- [ ] **P1C.6 — Dashes in narration.** The Scriptwriter puts spaces around dashes (`fast — cheap`)
      so each side is its own word and can be an anchor. Add it to the Scriptwriter's DO rules
      and have the normalizer or a deterministic check flag unspaced dashes.
- [ ] **P1C.5 / P1C.6 — Narration word budget.** A beat's narration budget is
      `(target seconds - its gap/landing) x words per second`: the Director's per-beat target
      and the Scriptwriter's word count leave room for `settings.timing` pauses (the run's
      resolved `beatGapSec`, and `landingSec` for a beat whose last event lands near its end),
      so the timed video still lands on the target length. Words per second comes from the
      voice and speed (measure it from cached syntheses; Kokoro `af_heart` at 1.0 reads about
      2.7 words/s on the rate-limiter fixture: 118 words in 43.2 s).
- [ ] **P1C.5 / P1C.6 — Research note references.** Check that `story.beats[].factIds` and
      `script[].statCards[].sourceRef` resolve to ids in the run's research notes. These are the
      only spec checks that need research notes; everything else is in `validateVideoSpec`.
- [ ] **P1C.15 — Custom elements in scenes.** An element references a custom element as
      `primitive: "custom_element"` with `props: { customElementId }`. Validate the id against
      the run's approved custom elements (and the max of 2 per video).
- [ ] **P1C ingest — Pin sources per run.** Call `recordRunSources` when a run starts research,
      and write extracted text via `sourceTextPath` so re-fetches never overwrite older versions.
- [ ] **P1C.12 — Drafting cost outside every cap.** `draft_asset` jobs belong to no run, so a
      run's auto-drafts (at most 3 a video) are outside its cost cap and not in its cost per role.
      `assets show` gives each draft's cost. Count them against the requesting run's video if the
      cents ever matter.
- [x] **P1C.12 — Draft sheets over the API.** Done: the file route serves
      `assets/drafts/<id>/sheet-<round>.png` (U1); G3's panel and the Assets queue show it.
- [ ] **P1C.12 — Auto swap without a closest.** An auto run swaps a missing id only to its
      request's approved `closest`; an id with none blocks at gate 4. The plan's fallback (a
      `rankAssets` suggestion above a calibrated `STRONG_SWAP_SCORE`) needs hand-labelled pairs
      to calibrate; add it if such ids show up.
- [ ] **P1C.15 — Custom element review gate.** The run must pause for custom element review even
      with auto-approve on. Add the gate/pause value (`custom_elements`) to `GATE_IDS` then, and
      decide whether `AutoApproveSchema` excludes it (it is never auto-approved).
- [ ] **DB — Migrations that rebuild tables.** Drizzle's SQLite migrator runs each migration in a
      transaction, where `PRAGMA foreign_keys=OFF` is a no-op. Once migrations are append-only,
      a generated migration that recreates a table with inbound FKs (cascade deletes) needs
      foreign keys disabled outside the transaction. Check the first such migration by hand.
- [ ] **Tooling — Drizzle 1.0.** On the stable 0.45 line. 1.0 changes the migrations folder
      layout and the relations API; upgrade (ideally before the first real video, while
      migrations can still be regenerated) once 1.0 is stable.
- [ ] **Tooling — TypeScript.** Pinned to `~6.0` because typescript-eslint 8 supports `<6.1`. Move
      to TS 7 once typescript-eslint supports it.
- [ ] **Tooling — vitest.** Pinned exactly to `5.1.0` because 5.1.1 was published 2026-11-18 and
      is younger than pnpm's `minimumReleaseAge`. Bump to `^5.1.1` after the gate passes.
- [ ] **P1C.5 / P1C.6 — HUD text length.** HUD rows are one line and truncate with an ellipsis.
      With `blueprint-dark`, roughly 30 characters of chapter question fit beside the story clock,
      and the series label + topic share the top bar with the handle. Add soft length limits to
      the Director/Scriptwriter rules (or a deterministic check), or fit text by measuring it
      (`@remotion/layout-utils`) if limits prove too tight.
- [ ] **P1D — HUD toggles in the editor.** `spec.hud` (topBar, chapterHeader, stepTracker,
      heroMetric, storyClock, headline) is user-set and not in the LLM JSON schemas. Expose the
      toggles at the scene gate (form view), and show "estimated timing" in the preview UI (the
      temporary in-frame badge went away with `DevHud`).
- [ ] **Layout — Pattern fits.** `atomic_lock`, `cache_hit_miss` and `worker_pool` pin what
      belongs to another element, and connectors route around elements (P1A.9b), so no fixture
      board reports `connector_crosses`. Still loose:
  - `reject_duplicate` (pipeline): the two id tags sit in `stage`; they travel the link.
  - `inference_card` (pipeline): the comparison row sits in `aside`; it is a parallel lane.
  - `failover` (pipeline): leader and followers share `sink` and replicate inside it.
  - `brute_force_then_index` (centered_focus): the index points into one slot; connectors to a
    part need part endpoints.
  - `split_brain` (versus_split): `link`, `cut` and `restored` should share one path.
  - A pattern's mode is static per definition; a pattern that wants a different mode by params
    would move `layoutMode` into the expansion.
- [ ] **Layout — Routing limits.** Routes avoid elements and pins, not each other: two routed
      connectors may overlap along a shared channel, and several ports on one side all leave from
      the side's centre line. Spread ports and penalise shared runs if boards get busy. Routes
      through narrow gaps get no reserved room (the mode's gaps are for straight links).
- [ ] **Layout — Text outside bodies.** Only `radius_ring` declares `textRects` (its rim label).
      `route_path` stop labels and `zone_polygon` zone labels can also sit under markers on a
      map; declare their label rects so `text_covered` checks them too.
- [ ] **P1C.5 — Format choice.** Patterns declare `formats` / `formatRule` from board scales
      measured on the fixture text. The Director prompt should read them from the catalogue
      when choosing the run's format; re-measure when the card window or a pattern changes.
- [ ] **Layout — Board clip.** The board layer is clipped to its frame plus `space.sm` (so guides
      never leak into the HUD); an emphasis mark or glow on an element at the frame edge loses
      what overhangs further.
- [ ] **Layout — Radial centring.** `centered_focus` and `hub_spoke` centre the others on the
      middle element's cluster (with its pins), so a hub with a side pin sits off centre.
- [ ] **P1D — Layout warnings at the scene gate.** `curatorCodeChecks` runs every code check
      (layout included, with the run's theme and format) on the finished spec; the scene gate
      shows its findings and runs it on saves. Gate 3 reads `latestCuration`: `report.blocking`
      holds the gate, `report.badges` go on their beats (`needsPlanChange` ones offer "back to
      gate 2" rather than "regenerate beat"), and `report.rounds` shows what was repaired.
- [ ] **Recover without a reject.** A `recover` on an element or part that was never rejected
      (in its `continuesPrevious` chain) is a silent no-op. Add a timeline warning
      (`recover_without_reject`) so agents repair it; the board fixtures are checked by a test.
- [ ] **Recover settle colour.** A recover switches the problem look off at once and plays a
      settle bump in the element's own colour. A cross-fade from problem to the own colour would
      need each component to blend two tints; do it centrally if the snap reads as abrupt.
- [ ] **Timeline warnings for pattern elements.** `findTimelineWarnings` reads only
      `scenes[].elements`, so expanded elements (and spec events on `<instance>/<id>`) get no
      `overlay_overlap`, `child_before_container` or primitive `eventWarnings`. Pattern code is
      tested, but spec events on inner elements could still trip them.
- [ ] **Inner targets beyond events.** `<instance>/<id>` works in `events[].targets` only.
      `focus` ids and element refs from spec elements (a connector from a spec element to an inner
      element) still take plain ids.
- [ ] **`atomic_lock` hold timer.** Without a `reject`, a `timer_ring` runs out at the end of
      its beat, so the 10-minute hold reaches 00:00 as the beat ends even though the story never
      says it expired. A timer that keeps its real pace (or stops at its `exit`) needs a
      `timer_ring` option.
- [ ] **Catalogue — nested params.** The markdown params table shows object params (a pattern's
      `resource: { title, icon }`) as `object` without their fields; the JSON schema has them.
- [ ] **P1A.8c — Draw-on coverage.** With the `draw` enter style only primitives with an
      `outline` hook draw on (cards, `tag`, `map_base`); lines draw along their path. The rest
      fade in over the draw: `radius_ring` (its stroke is dashed, so a dash-offset draw needs a
      mask), `timer_ring`, `bracket`, `zone_polygon`, `grid_overlay`, `device_frame`,
      `segmented_time_bar`, `slot_grid` and `conveyor_queue` (slots and blocks are parts, which
      keep the fade). Add outlines (circles, polylines) when they should draw. Connectors draw with
      the enter's ease-out over a length-based duration, not a strictly constant pen.
- [ ] **P1C.6 — Headline anchors.** `ScriptwriterOutputSchema` leaves `headline.at` out, so
      every headline lands at `DEFAULT_HEADLINE_ANCHOR`. Let the Scriptwriter (or the Generator)
      anchor it to its word once timing needs it.
- [ ] **P1C.6 — Ordinals.** `numberMentions` does not read ordinals ("fourteenth", "the
      ninth"), so a date spoken that way is not checked against the notes. "second" and "first"
      are ordinary words too often to read blindly.
- [ ] **Bare sources: multi-word names.** `isBareSourceLine` catches one word and URL site
      names; a multi-word library title used alone ("Token Kit") is not caught, since it cannot
      be told apart from an article title.
- [ ] **One system: numbers stated but not cited.** `mixed_system_numbers` reads the ids a beat
      cites; an intent that states another source's number without citing its id escapes it.
      Map intent values to research numbers (`researchNumberOf`) and check their sources too.
- [x] **ui:screens: flaky waits and a seed that goes stale.** Fixed. The cause was not the
      waits: G3's narration edit failed in the server with `SQLITE_BUSY_SNAPSHOT` (a deferred
      transaction read, the worker's lock heartbeat committed, the edit's insert could not
      upgrade). Its Curator answers went unused, so the icon edit's and G4's curates replayed
      answers meant for other specs and their runs failed: one race, four failures. Every
      transaction now begins `IMMEDIATE` (`openDatabase`); the edit check reports the page's
      error at once. `ui:seed` stamps its dir (`seed.json`) and `ui:screens` refuses a seed with
      no stamp, built from other code (`seedSourceHash`) or already used.
- [ ] **Check table: what is still outside it.** Export metadata and reference record checks
      keep their own rule (hard in their call, warnings on a person's edit); G1 builds its split
      itself (a test keeps it equal to the table). Fold them in if they ever disagree.
- [ ] **Researcher: chunk hint for prose numbers.** `number_not_in_source` names the sent chunks
      that state a misattributed value; `unsourced_number` (a number in a fact or hook) still says
      only "cite the chunk that states it". Run 3's `fact-21` and `hooks[1]` had the same "4MB".
- [ ] **Dropped number in a disagreement.** A dropped number leaves the disagreement that named
      it; when it was its only id, the disagreement reads as one about a choice and no longer
      blocks G1 under `disagreementBlocks: numbers` (the `number_dropped` warning still shows).
- [ ] **Brackets over parts: other primitives and the bottom stack.** Only `slot_grid` has
      `partRects`; a bracket over parts of any other element (`segmented_time_bar` segments,
      `conveyor_queue` items, `device_frame` rows) is drawn under the whole element and warns
      `bracket_spans_other_parts`. Add `partRects` where the Generator reaches for it. A brace
      under its target still stacks below the target's bottom pins (a tag sits between the parts
      and the brace); one above it shares the top row with top pins, centred on the target.
- [ ] **Midpoint pins on a cycle ring.** The ring placer keeps neighbours `ctx.gap` apart but
      not a `linkGap` apart along a link, so a tag on a short link between two ring cards
      overlaps them (reliability-2 run 4 b1, call 106: CHECKOUT and INVENTORY DATABASE 40 px
      apart, under one tag's height). Fix E's several-pins placement cannot help there.
- [ ] **Tags pinned to one member of a group.** A tag about a whole row of elements ("weights
      sum to one" over keys A-C) pinned to one of them (reliability-2 run 8 `beat_score`, the
      model's own first choice, no room pressure). Needs a group target (a bracket, a pin to
      several) or a Generator rule; fix E does not cover it.
- [ ] **Measure fix E's repair wording.** The `text_too_small` / `too_many_elements` repair
      text now asks for the element a tag describes instead of any host with room; replay
      cannot show what a model answers to it. Count `label_on_wrong_element` in the next batch
      (reliability-2: 6, 4 of them right after the old wording moved a tag).
- [ ] **Replay summary: judge a beat step by its first passing answer.** `eval replay-generator`
      judges each step by its last recorded answer, which overstates failures (a live run stops
      at the first answer that passes). The band trim's numbers (reliability-2: 53/84 steps
      passing first time) were counted by hand.
- [ ] **Width-bound stacking stays deferred.** The band trim gave boards height, not width: a
      board bound by the 936 px stage width (long rows of cards) gains nothing from it.
- [ ] **Connector labels: label vs label and label vs its own line.** Reliability-2 run 6 b3:
      the connector label "NEW RECORDS" has its own dotted line drawn through it and sits tight
      under the READ REPLICA label. `text_covered` checks elements reaching into a label, not
      another label nor the label's own line. Pre-existing; seen in the band-trim compare stills.
- [x] **Ending card over the faded board.** Done: the board **clears** under the ending card
      instead of dimming to 30% (`endingBoardOpacity` eases to 0 over `ENDING_CLEAR_SEC`, a
      `dim` action's duration), so it is gone before the card's own fill and text draw on
      (`ENDING_TEXT_START_SEC`; `ending-dim.test.ts` pins the order). Checked on
      reliability-2 run 4 b8 ("100 clients", the contending-clients stat card and the source
      footnote read through the drawing card) and topics-1 #8 b8 ("STILL FRIDAY NIGHT" and the
      A/B slot grid); both now draw on a clean sheet. `docs/ending/` refreshed; the visual
      goldens are unchanged (`beatKeyFrame` keeps the final beat's still before the card).
- [x] **The source footnote goes with the cleared board.** Decided: the closing sheet stays
      clean, and no footnote is drawn beside the ending card. The footnote lives in the board
      layer (`BeatScene`), so clearing the board under the card takes the final beat's
      attribution off screen for the last few seconds; that is fine, because the footnote shows
      for the whole beat up to its last sentence, and the export's description lists every
      source on its "Sources:" line (see "Export metadata"). No code change.
- [ ] **Band trim: check against phone screenshots.** The trimmed bands were checked
      geometrically against the calibrated zones only. Run `calibrate:safe-area shorts|reels` on
      fresh screenshots (the subtitle line now sits 40 px above Shorts' caption area, was 58).
- [ ] **A Scriptwriter revise failure names the wrong beat.** A one-beat revision
      (`repairBeats`' script step, `reviseCheck`) answers `{ script: [<one beat>] }`, and its
      issues are rewritten to `$.script[0]…`, numbered within that beat. The call passes no
      `beatId` to `callJson` (the Generator's does), so its `LlmOutputInvalidError` has no
      "(beat <id>)" in its first line, and `readableError` / `errorSummary` read `$.script[0]`
      as the plan's first beat: a failed revise of b5 is shown as "Beat b1 · narration". Pass
      `beatId` on the revise call and read a `$.script[0]` path under a named head as that beat
      (as `ANSWER_ITEM_PATH` does for the Generator's lists).
- [ ] **Series accents: edits are not checked for contrast.** `POST /api/series` refuses an
      accent below the default video theme's text contrast (`accent_low_contrast`), but
      `PUT /api/series/:id` does not, and the seeded `system-design` (#4F8CFF, 2.85:1) and `ai`
      (#B07CFF, 2.60:1) accents pass only as `seriesAccent` adapts them. Decide whether to store
      the adapted colours and check edits too (only when the accent changes).
- [x] **Series: a new series' class prior in reference retrieval.** Done: a series has an
      optional `default_topic_class` (migration 0014; the seeded AI series ai-ml), set on create
      and edit (API, Settings, `studio series add --topic-class`); `expectedClass` reads it and
      retrieval's hard-coded `SERIES_CLASS` is gone. The series match (+1) still compares a
      reference record's `series` tags: a new series gets it once a record lists its tag (an
      edit, `PUT /api/references/:id`); the analyst's schema description names only
      `system-design` and `ai`.
- [ ] **A dropped planned term is not shown at a gate.** The Scriptwriter's `term_dropped`
      fallback (topics-1 run 2) is written beside its step, logged as a `warn` and counted in the
      eval report, but no gate shows it: G1 is the only gate that reads a step's fallbacks
      (`fallbackWarnings`, `gate-checks.ts`), and the script step has no gate of its own. G3
      reviews the spec the drop lands in, so the natural place is an advisory badge there (a
      `term_dropped` badge, like `boardFallbackBadges`), which needs the drop on the spec or a
      read of the script step's fallbacks from the gate.
- [ ] **Card format is demoted only after the boards are drawn.** `demoteCardFormat`
      (`board_backlog`) switches an `--auto` run's card format to full once a board holds more
      than `CARD_MAX_BOARD_UNITS` things, so the Generator drew those boards for the smaller
      window (its BOARD section said `card`, and a pattern's `formatRule` may have narrowed what
      it could use). Nothing is wasted (the full stage is larger), but the boards would be better
      if the format were settled before generation: either tell the Director the limit in its
      prompt (a design-doc change) or decide the format from the plan's layout modes and
      suggested patterns at the `spec` transition.
- [ ] **Glossary entries carry no angle tag.** researcher@v4 tags facts, numbers, trade-offs,
      rejected alternatives, misconceptions, failure modes and open questions `serves` /
      `background` / `off` (`ANGLE_TAGGED_LISTS`), but not glossary entries, so nothing tells the
      Director which terms the run's angle needs when it spends its term budget
      (`NEW_TERM_LIMITS`, now counted on every term the video names: step (a) of
      `docs/simpler-beginner-plan.md`). Tagging the glossary would let the budget prefer the
      angle's terms and let `term_not_declared` say "off the angle" instead of only "not
      introduced". Needs researcher@v5, `angleTagProblems` over the glossary, and a decision on
      notes written before it (the field is optional, so older notes parse untagged).
- [ ] **Round 1 now runs on almost every beginner video.** `tag_not_spoken` (step (e) of
      `docs/simpler-beginner-plan.md`) is advisory but asked for once, and on topics-1 it would
      ask about 4.2 beats a video: 28 extra Scriptwriter calls over 9 videos, 5.8% of the batch's
      cost, on videos where nothing blocks. A round whose every beat comes back unchanged now
      costs no second review (`changedNothing`), but the requests themselves are still paid for.
      If the next batch shows the Scriptwriter mostly answering "the tag reads fine", narrow the
      trigger (only tags on the beat the narration is about, or only terms in the glossary)
      rather than dropping the check.
- [ ] **An invented number can still dress up a real constant.** `exampleValues` (step (d) of
      `docs/simpler-beginner-plan.md`) exempts a beat's own invented numbers from the three number
      checks, and the guard catches a value the notes already give (`example_value_in_notes`), an
      unmarked beat and a beat with a source line. What no check can catch is a true fact the
      notes never mention — a port, a protocol version, a packet size — listed as an example and
      stamped EXAMPLE. topics-1 wrote exactly those numbers (`TLS 1.3`, ports `80` and `443`,
      `14 KB`) when it had no field to put them in. If the next batch shows them arriving as
      example values, either tighten the Director wording or add a check that reads the beat's
      intent for a product name beside the invented number.
- [ ] **The 10^6 glyph is still allowed on screen.** The number readers now read a bare power as
      one number (`BARE_POWER` in `script/number-mentions.ts`, `EXPONENT` in
      `research/numbers.ts`), so a chunk's `10^6`, a note's `1,000,000` and a narration's "a
      million" compare equal, and a stat card may show the value as written. Nothing stops the
      power itself being drawn: a board text or card value of `10^6` passes
      `screen_number_not_in_notes` and `stat_card_value_mismatch`, and the renderer has no
      superscript, so it reads as "10 caret 6" on a Short. Add a check (board text and card
      values only, never narration) if a batch shows the glyph recurring; a one-off is a
      judgement call the Curator's story pass can raise.
- [ ] **The mantissa form is read by only one of the two readers.** `numberMentions` reads
      "1.6 × 10^6" as 1,600,000, but `quantityTokens` / `numberSet` read it as the two numbers
      "1.6" and "10^6" (the chunk every batch's run 8 cites writes it so), so a note value of
      "1,600,000" cited to that chunk still raises `number_not_in_source`. Folding the mantissa in
      `numbersWritten` means consuming the `×` separator and keeping the mantissa in the set as
      well (a note may cite "1.6" alone); worth doing only if a batch hits it.
- [ ] **A dropped range leaves its compared middle item on the board.** Run #5's binary search:
      the boards drop the lower half of the sorted grid but never `exit` the compared middle slot
      ("dog"), so the next beat's range reads as one item longer than the narration says. The
      Curator caught it both times (`visual_contradicts`, blocking), but it is the Generator's to
      avoid: a beat that narrows a range exits every slot outside the new range, the compared one
      included. Wording for generator@v4, or a per-beat check that reads a `continuesPrevious`
      board's remaining slots against the beat's stated range. Note this is the defect itself;
      `chainBlame` (`docs/simple-review-plan.md` step 1) only fixes which beat is blamed for it.
- [ ] **The Scriptwriter's "show the cited number as written" wording.** Run #5 raised
      `stat_card_not_spoken` and then `claim_drops_condition` on the same card over two rounds:
      the card showed `num-1` and the narration said a rounded or reworded form of it, so each fix
      broke the other rule. The prompt tells the Scriptwriter which numbers it may use but not
      that a stat card's value and the narration must agree on the number as the notes write it.
      Say it once in scriptwriter@v?, with the card and the sentence as one unit, so a repair
      cannot satisfy one check by breaking the other.
- [ ] **A chain-blamed beat is not re-reviewed unless its own board changed.** `chainBlame`
      (`docs/simple-review-plan.md` step 1) files a Generator board defect on the earlier beat of
      the `continuesPrevious` chain that declared the element, which is the beat that can fix it;
      but the next round's `changedBeatIds` come from the repair output, so the beat the issue was
      _filed_ on is re-read only if its own board changed too. A fix that clears the defect by
      editing the parent board alone can therefore read as `no_progress`. The repair output would
      have to carry which beats a redraw affects downstream (it already redraws the chain's later
      beats when they no longer pass), or the round would have to re-read the whole chain of every
      repaired beat. Worth doing when a batch shows a chain fix stopping early.
- [ ] **No `f` key at the CLI's interactive gate prompt.** `gate <run> fix`
      (`docs/simple-review-plan.md` step 2) is a command and a button, and `gateCommands` prints
      it when the gate is fixable, but `askAtGate`'s prompt still offers only `a`, `r`, `e`, `x`
      and `q`: to fix from a terminal a person quits the prompt and runs the command, and the same
      goes for `approve --reason` ("Accept anyway", step 4). Step 4 settled the wording, so add `f`
      and an accept-anyway reply together, with the page's sentences.
- [ ] **`resume` loses a gate decision's step request.** `enqueueStep` clears
      `runs.step_requests[<step>]` when it queues the step's job, so a run that _failed_ at
      `repair` (or any step whose payload a gate decision supplied) resumes with a payload the
      handler's schema refuses: run #5's resume queued `repair { specVersionId: 34 }` with no
      `requests`, which fails the job and the run again. The recovery today is to write the failed
      job's own payload back into `step_requests.repair` by hand before `studio resume`. Either
      `resumeRun` should reuse the failed job's payload at that step, or `enqueueStep` should keep
      the request until the step finishes. Small and generic; do it next time a repair or a gate
      fix fails.
- [ ] **No `ui:screens` check for the plain review screen.** `BeatVerdicts`
      (`docs/simple-review-plan.md` step 4) is covered by `GateView.test.ts` and
      `acceptance/gate-auto-fix.test.ts`, but no browser pass sees it: `ui:seed`'s Curator answers
      are quiet reviews, so the seeded G3 and G4 runs carry no blocking badge and the panel never
      renders. Giving `scenesAnswers` one blocking story-pass issue on b6 would put the sentence,
      "Fix again" and "Accept anyway" in `scenesGateCheck` (and a shot of the panel), at the cost
      of a check chain that then starts from a blocked gate. Worth doing next time the seed is
      rebuilt for another reason.
