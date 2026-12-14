# Simpler beginner videos

A plan in four steps to make a beginner video sound like one explanation a newcomer follows the
first time, instead of a tour of a topic's vocabulary. Written after the `topics-1` batch
(`docs/eval/2026-12-12.md`), which is the evidence for every step below.

## What topics-1 showed

Twelve channel topics, every gate on auto, default settings (`explanationLevel: beginner`):

- `above_level` (review): 6 findings on #6, #9 and #11 — the most common clarity finding in the
  batch, and advisory, so nothing ever repaired it.
- `term_before_shown` 2 (#12), `topic_term_unclear` 2 (#3, #9), `readability_low` 4 (#8, #11, #12).
- #2 failed at `script` because the plan asked for a term ("H3") its narration would not say.

The term budget (`NEW_TERM_LIMITS`, beginner 3) was counted on the terms a plan **declares**
(`beats[].newTerms`). Nothing counted the terms a plan leans on without declaring them, so a
beginner video could name five or six glossary terms and still pass: the budget measured
bookkeeping, not what the viewer hears. Measured on the batch's saved plans and scripts, every
video but #3 and #11 named at least one glossary term no beat introduced.

## The steps

- **(a) The term budget counts every term the video names, declared or not** — built, see below.
- **(b) `above_level` is repaired, not only badged** — built, see below. The Curator's first repair round takes the
  advisory `above_level` issues on a beat as a request, and the request says the beat may drop a
  sentence or a term to pay for the gloss (a gloss costs words, so without that line the
  Scriptwriter trades a gloss against its word budget and loses). It stays advisory at the gate.
- **(c) Measure it: the beginner-clarity metrics in the eval report** — built, see below. Six
  measures per video, with compare rows: terms introduced, terms named but never declared,
  `above_level`, a concrete example on screen, unexplained ending-card terms and tags the
  narration never says. Report only; nothing in the pipeline reads them. Measuring comes before
  the next change, so the next batch can be compared with topics-1 on the things these steps are
  meant to fix.
- **(e) `tag_not_spoken`** — built, see below; **built before (d)**, since step (c) measured it as
  the largest source of unheard vocabulary and the matcher was already written. A tag whose words
  the beat's narration never says is a term the viewer reads but never hears. Advisory at the
  gates and asked for once, in the Curator's first round, like `above_level`. `ending_term_not_introduced`
  came with it as a guardrail: an ending-card term no beat introduces, advisory and asked of nobody.
- **(d) `exampleValues`** — built, see below. A beginner video often needs a made-up value to
  make a mechanism concrete, and every number used to have to come from the notes. The Director
  marks a beat's invented example values. Invented words and ids are fine; an invented **number**
  only on a beat marked `exampleNumbers`, where code draws the EXAMPLE stamp, and never stated as
  a fact about a real product or company (a number about the real system comes from research).
  The Director wording says so and code enforces what it can.

## Decisions

1. **Budget 4, counted on the union of declared and named terms**, with a new check
   `term_not_declared`. Step (a).
2. **`above_level`:** repaired in round 1, advisory at the gate; the repair request says the beat
   may drop a sentence or a term to pay for the gloss. Step (b).
3. **`exampleValues`:** invented words and ids are fine; invented numbers only on
   `exampleNumbers` beats, shown with the EXAMPLE stamp, never stated as a fact about a real
   product or company. In the Director wording, enforced in code where code can. Step (d).
4. **Glossary angle tags** (the Researcher tagging glossary entries `serves` / `background` /
   `off`, so a plan can prefer the terms its angle needs): logged in `docs/TODO.md`, not planned
   here.
5. **`tag_not_spoken`:** advisory everywhere and repaired once, in the Curator's first round,
   with a fix note that never lets the tag be dropped. Step (e), built before step (d) once step
   (c) had measured it. `ending_term_not_introduced` is the same step's guardrail: advisory, and
   nobody is asked to fix it.
6. **Measure before changing more:** the report carries the six clarity measures, so a batch can
   be compared with topics-1 on them. Step (c).

## Step (a), as built

**The budget.** `NEW_TERM_LIMITS` at beginner is 4 (intermediate 5, expert none). It counts a
video's **term set**: the glossary terms its beats declare in `newTerms` **and** the glossary
terms its own text names without declaring them, minus the topic's own name. One more slot than
before, because what used to slip through now counts.

- **The topic's own name is free** (`topicOwnTerms`: the main term, `mainTermOf`, and the topic
  title's subject, `topicSubjectOf`). The video is about it and `topic_not_defined` requires the
  opening beats to say it, so it cannot also be a term the video may not spend.
- **At the Director** (`too_many_new_terms`, blocking at G2, advisory at G3/G4 as a plan rule)
  "names" means the plan's prose: beat intents, the planted question, the rejected alternative,
  chapter titles and questions, the running example, the hero metric and the spec card
  (`proseFields`, the same set the plan's number check reads). A beat intent is an instruction to
  the Scriptwriter, not viewer text, but it is what the narration is written from: a plan that
  leans on six terms in its intents produces a six-term script. The message names the declared
  terms by beat and the named-but-not-introduced ones with where they are, so the repair is
  either "introduce it on its beat" or "say what it does in plain words".
- **At the Scriptwriter** the budget needs no second check: `term_not_declared` keeps the
  narration inside the plan's declared set, and the plan's set is already capped.

**`term_not_declared`** (script code, owner scriptwriter, at `$.script[i].narration`, repaired
and blocking): a beat's narration names a glossary term that no beat of the plan introduces. The
message quotes the glossary's `plainMeaning` to paraphrase with. Raised only where the level has
a term budget (beginner and intermediate): an expert video may use the field's words.

**Prompts.** `director@v6` (the budget counts every term the video names; the topic's own name is
free; introduce what you spend on, talk around the rest) and `scriptwriter@v9` (name no term the
plan did not ask for; the tag line for step (c)).

### Measured on topics-1's saved steps

The real checks, run on each run's saved plan (its input and check context) and saved script:

| Run | Topic                           | Plan               | Script                                            |
| --- | ------------------------------- | ------------------ | ------------------------------------------------- |
| 1   | How an LLM writes its answer    | ok                 | **fails**: "Prefill" (b3), "Greedy search" (b5)   |
| 3   | WhatsApp when you're offline    | ok                 | ok                                                |
| 6   | How ChatGPT remembers a chat    | ok                 | ok                                                |
| 7   | A food app's ETA                | ok                 | **fails**: "Dispatch" (b3)                        |
| 8   | What Netflix shows you          | ok                 | ok                                                |
| 9   | Typing a URL and pressing Enter | **fails**: 5 terms | ok                                                |
| 10  | A load balancer                 | ok                 | **fails**: "Fail-open" (b6), "Active-active" (b7) |
| 11  | Sharding a database             | ok                 | ok                                                |
| 12  | The CAP trade-off               | ok                 | ok                                                |

Runs 2, 4 and 5 stopped before their plan or script. One plan of ten and three scripts of eight
now fail; every finding is a term a beginner would have heard without a gloss. The plan finding
reads:

> The video names 5 terms (introduced beat-2: "DNS lookup"; beat-5: "TCP three-way handshake";
> beat-6: "TLS handshake"; named without being introduced: "CA (Certificate Authority)" in beat
> "beat-6"'s intent; "Symmetric key" in beat "beat-6"'s intent); at the beginner level a video
> names at most 4: keep the 4 the story depends on, introduce each in the newTerms of its beat,
> and describe the others in plain words without naming them (e.g. "the limiter let everything
> through").

and a script finding:

> Beat "b3_prefill" names "Prefill", which no beat of the plan introduces. Say what it does in
> plain words instead ("The first inference phase that processes the prompt all at once to build
> context."), or leave it out: at the beginner level the video names only the terms the plan
> introduces, each with its gloss.

The saved answers the contract tests keep are flagged the same way: reliability-1 run 2's plan
(`too_many_new_terms`: "producer", "consumer / worker" in its intents), run 2's and run 6's
scripts ("dead-letter queue", "streaming replication", "synchronous replication") and topics-1
run 2's script ("Routing engine").

### The term fallback (step (a), second half)

`term_not_declared` is repaired and blocking while a repair can still follow, and settled by code
on the last attempt, so no single term fails a run (`script/declare-terms.ts`, pure):

- On the Scriptwriter's last attempt the finding is soft. Code then lists every glossary term a
  narration names that no beat introduces, in the order the video says them
  (`undeclaredScriptTerms`), and counts them against the video's budget, starting from what the
  plan already spends (`termSpend`: introduced plus prose-named, the topic's own name free).
- While the budget has room the term is **declared** on the beat that first names it: the spec
  assembly adds it to that beat's `newTerms` (`withDeclaredTerms`, after the unnamed terms are
  dropped), so the video introduces what the viewer hears. Recorded as a `term_declared`
  fallback.
- Once the budget is full nothing is declared: the term is left as it is, recorded as a
  `term_over_budget` fallback naming the beat, the term's plain meaning and the limit. Code
  cannot pay for a slot the video does not have; a person regenerates the beat's narration.
- A declared term is the plan's from then on, so the Curator asks that beat for a concept
  headline ("<term> = <plain meaning>") and for the term to be shown in time — both repairable
  at gate 3. The plan is deliberately not re-checked with the term declared at the script step:
  that would turn the fallback back into a failure.
- Both codes are advisory in the one table and counted in the eval report, like `term_dropped`.

Measured on topics-1 run 2's last answer (the run that failed at `script`): "H3" is dropped
(`term_dropped`) and "Routing engine" is declared on beat-7 (`term_declared`), since the plan
spends 3 of its 4 slots — the answer now finishes its step. With the plan's running example
naming a fourth term, the same answer gives `term_over_budget` instead and the plan is left
untouched.

### What to watch in the next batch

How often `term_over_budget` fires: a video that names a term it has no slot for is still harder
to follow than it should be, and the fallback only records it. If it is common, the fix belongs
in the Director (fewer terms in its prose) or in the Scriptwriter's prompt, not in a weaker
budget. A glossary entry that is also an everyday word ("feature", "dispatch") is the likeliest
cause of a term nobody meant to name.

## Step (b), as built

`above_level` was the batch's commonest clarity finding and the only one nobody ever acted on: at
the beginner level its cap is blocking, but the cap only lowers a severity, so an issue the
Curator itself marked advisory stayed advisory and the repair loop skipped it. It is now repaired
in the first round whatever its severity, and still advisory at the gates.

- **The rule is data, not a special case.** `CategoryRule` (shared `curator/review.ts`) gained
  `repairAdvisory` and `fixNote`; only `above_level` sets them. `repairsWhenAdvisory(category)`
  and `categoryFixNote(category)` read them, so another category joins by a table entry.
- **Round 1 only** (`repairRequests(..., { advisory: round === 1 })`, `jobs/curate.ts`): the
  first round sends every repairable blocking issue as before, plus the advisory issues of a
  `repairAdvisory` category. Round 2 is for what still blocks, so a gloss the Scriptwriter
  declined once is not asked for again.
- **The request says how to pay for the gloss** (`ABOVE_LEVEL_FIX_NOTE`, appended to the issue's
  problem-and-fix line): "A gloss costs words: to stay inside the word budget, cut a sentence, or
  drop the word itself and say what it does in plain words. Keep the terms the plan asks this
  beat to introduce." Without the first half the Scriptwriter trades the gloss against its word
  budget and loses (`narration_over_budget`); the last sentence is there because dropping a
  planned term is not on offer — `reviseCheck` would reject the revision with
  `new_term_missing`.
- **Severity is untouched**, so `blockingKeys` still ignores it: a round that fixes only an
  advisory finding ends `clean`, and one that does not ends `clean` too (nothing blocks), with
  the finding left as an advisory badge at gates 3 and 4. Keep-best still reverts a gloss that
  brings a blocking issue with it.
- **Every other advisory finding is unchanged**: `small_stat_card` and the rest are badge-only,
  and a round with nothing but those makes no call at all (`curate-loop.test.ts`).

### The rate-limiter round fixture

The recorded Curator round the dry-run pipeline tests replay (`curateRound('rate-limiter')`) ran
out of Scriptwriter answers once round 1 began asking for the gloss on its beat5, so it was
re-recorded live (`curate-round:fixture --topic rate-limiter --record`, $0.075): 5 Curator, 4
Scriptwriter and 3 Generator answers, up from 7 / 2 / 4. The run passes gate 3 in one round with
`stop: clean` and nothing blocking, leaving the two advisory badges it had before
(`hook_number_repeated` and `readability_low` on beat7). The tokenizer round needed no change:
its advisory `above_level` on b7 merges into a Scriptwriter request that round already made.

## Step (c), as built

Six measures in the eval report, per video and as batch totals with a compare row each, so the
next batch can be set beside topics-1 on exactly what these steps change. Report only, like the
U8 probes: no agent, check or repair reads them, and nothing here changes a run. Measured on each
run's **latest spec** and its research glossary, so a video that stopped before its script reads
`n/a (stopped at <step>)` as the other sections do.

| Measure                       | How                                                                                                                                                                                                                                                                       |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| New terms introduced          | the glossary terms `story.beats[].newTerms` declare, against the level's `NEW_TERM_LIMITS` (`termSpend`, so the topic's own name is free)                                                                                                                                 |
| Terms named, never declared   | `undeclaredScriptTerms` (step a's helper) on the final spec: a term the narration says that no beat introduces. Empty at the expert level, which has no budget                                                                                                            |
| `above_level`                 | the review findings of the last curate report, the same ones the findings table counts, pulled out as their own line and row                                                                                                                                              |
| Concrete example on screen    | boards drawing one of the plan's `exampleValues` literals word for word (`exampleLiterals`), **falling back** to a board text sharing a word with the running example (`mentionsExample`) while no beat carries the field. Plus the beats the plan marks `exampleNumbers` |
| Unexplained ending-card terms | glossary terms on `story.ending.specCard.lines` or `cta` that no beat introduced: the viewer reads them after the last gloss                                                                                                                                              |
| Tags not spoken               | tags with a content word the beat's narration never says (`mentionsTerm`: whole words, any case, singular or inflected) — step (e)'s check, counted before it exists                                                                                                      |

The example count is deliberately two-sided so **step (d) needs no report change**: the field is
read tolerantly off the story beats (`exampleLiterals` in the renderer's probe module), gives
nothing today, and starts counting the moment step (d) adds it to the schema. `exampleSource` in
the report names which rule produced the number.

A tag's **content** words are what is left after grammar (determiners, quantifiers, pronouns,
prepositions, conjunctions, auxiliaries, the everyday numbers one to three) and after bare digits,
since narration carries none (`digits_in_narration`) and says "four twenty-nine" for a `429` tag.
Without that, "your prompt", "all shards" and "No one healthy" were flagged for words no measure
should care about: 55 findings on topics-1 became 50, and every one left is a word the viewer
reads and never hears. Step (e) then stemmed both sides and freed the degree and question words,
which took it to **46**: "checkout failing" is spoken by a narration that says "checkout failed",
and "too much traffic" by one that says "traffic". The table below is the final matcher's count.

Files: `core/eval/clarity.ts` (pure, the measures), `facts.ts` (`ClarityFacts`, `clarityGap`),
`collect.ts` (`clarityOf`, with the video's glossary read from its root run, so a part uses the
same one), `metrics.ts` (`Clarity`, `EvalTotalsSchema.clarity`, nullable with a default so
`--compare` still reads the four earlier reports and shows their column as n/a), `report.ts` (the
section and six compare rows), and `showsExample` / `exampleLiterals` in the renderer's
`eval-probes.ts`.

### The topics-1 baseline

`DATA_DIR=data/eval/topics-1 pnpm studio eval report topics-1`, over the 9 videos that reached a
script (#2 stopped at `script`, #4 and #5 at the research gate):

| Measure                           | topics-1                                          |
| --------------------------------- | ------------------------------------------------- |
| Terms introduced                  | 23 over 9 videos (2-3 each, limit 4)              |
| Terms named, never declared       | 5, in 3 videos                                    |
| `above_level`                     | 6 (0 blocking)                                    |
| Boards showing a concrete example | 34 of 70, in 9 of 9 videos (by `mentionsExample`) |
| Unexplained ending-card terms     | 0                                                 |
| Tags not spoken                   | 46 over 9 videos                                  |

What it says: the term budget is not the binding constraint any more (no video is at 4), and the
five undeclared terms are the ones step (a) now drops or declares. The ending card was never the
problem. **Tags are:** about 5 a video draw a word the beat never says ("Browser cache" where the
narration says neither, "storage, compute, bandwidth" on a beat that names none of the three),
which is the single largest source of vocabulary the viewer reads without hearing — more than the
terms, the ending card and `above_level` together. That is the evidence for step (e), and the
reason to look at what a repair does to those boards before switching the check on.

## Step (e), as built

Two beginner guardrails, both advisory, from one matcher shared with step (c)'s measures
(`unspokenTagWords` and `unexplainedEndingTerms` in `packages/shared`), so a baseline and its
check can never drift apart.

- **`tag_not_spoken`** (`unspokenTagProblems`, `script/screen-checks.ts`, in `scriptProblems` at
  the beginner level only): a tag with a content word the beat's narration never says, one
  finding per tag, naming the words. Advisory wherever it is read (`ADVISORY_CHECK_CODES`), never
  repaired by the Scriptwriter's own check (`repairsOn` false, so it is `soft` in every
  Scriptwriter call and never the reason for a repair turn), and **asked for once** by the
  Curator's first repair round, like `above_level`. The code-side twin of
  `CategoryRule.repairAdvisory` is `ADVISORY_ROUND_1_REPAIRS` (`curator/repair.ts`), a table of
  code → fields: `tag_not_spoken: ['tags', 'narration']`. Both fields, because a gloss in the
  narration is half the fix and `reviseCheck` would refuse it as `repair_scope` with `tags` alone.
- The fix note is in the check's own message (one source of words, no per-request appending):
  reword the tag in the words the narration already says, **or** say the tag's word in the
  narration with a plain gloss and cut a sentence to stay inside the budget. **Never just drop the
  tag** — the board needs a tag naming what the beat adds, and a repair that empties it trades
  one defect for another.
- **`ending_term_not_introduced`** (`director/ending-terms.ts`, in `directorPlanProblems`): a
  glossary term on a spec-card line or the CTA that no beat introduces, reported at its line with
  the term's `plainMeaning` to say it in plain words instead. Advisory and in nobody's repair
  table: the Director sees it at gate 2 and the Curator badges it at gates 3 and 4. A guardrail,
  not a loop.

**A tag's text is rewritten on the board without a Generator call.** A revision that changes only
the tags used to fail the Generator's `script_text_missing` and cost a redraw; `remapScriptTags`
(`spec/remap-tags.ts`, pure) now replaces each tag element's `props.text` in place when the board's
`tag` elements match the beat's old script tags one for one, leaving the host, the pin, the zone,
the events and the focus alone (`repairBeats` step 4, `board: 'remapped'`, logged). The layout
still runs, so a reworded tag that no longer fits is caught by the usual checks and redrawn by the
usual path. A narration-side fix still goes through the word-anchor remap and can cost a redraw,
as any narration change does.

**A round that changes nothing is not reviewed again** (`changedNothing`, `jobs/curate.ts`): when
every beat comes back `script: 'kept'` and `board: 'kept'`, the review would read the same video,
so the second call is skipped and the round ends `clean` (or `no_progress` if something still
blocks). Without it, every clean beginner video would pay a second review for a round that asked
about its tags and was told they read fine.

### Measured on topics-1's saved data

`unspokenTagWords` over the 9 videos that reached a script, with the round-1 requests each would
make (one request per beat, merged with whatever else that beat is asked about in the same round):

| #         | Topic                        | Tags flagged | Beats asked | Extra Scriptwriter calls | Extra cost     |
| --------- | ---------------------------- | ------------ | ----------- | ------------------------ | -------------- |
| 1         | How an LLM writes its answer | 3            | 3           | 3                        | $0.024 (7.7%)  |
| 3         | WhatsApp offline delivery    | 2            | 2           | 1                        | $0.005 (1.1%)  |
| 6         | ChatGPT conversation memory  | 6            | 5           | 2                        | $0.010 (2.2%)  |
| 7         | Food delivery arrival time   | 7            | 5           | 5                        | $0.024 (10.6%) |
| 8         | Netflix recommendations      | 7            | 5           | 5                        | $0.024 (17.0%) |
| 9         | Typing a URL                 | 7            | 5           | 2                        | $0.010 (3.6%)  |
| 10        | Load balancers               | 5            | 4           | 3                        | $0.008 (3.0%)  |
| 11        | Sharding                     | 7            | 7           | 5                        | $0.016 (4.4%)  |
| 12        | CAP                          | 2            | 2           | 2                        | $0.041 (15.8%) |
| **Total** |                              | **46**       | **38**      | **28**                   | **$0.163**     |

Plus 4 extra Curator calls (a second review where a round now runs and something did change):
**$0.1626 in all, 5.8% of the batch's $2.7852**. No video is asked about more than 7 tags, and
`ending_term_not_introduced` fires once over the batch's committed fixtures (the rate limiter's
"Fail closed" spec-card line) and not at all on topics-1's own videos.

What to watch in the next batch: whether the Scriptwriter rewords the tag (the cheap fix, no
redraw) or glosses it in the narration (a re-time, sometimes a redraw), and whether the tags left
in the clarity measure fall from 5 a video. A round that asks about 4-5 beats and is told "they
read fine" on all of them costs 5 calls for nothing; if that is the common answer, the next move
is to narrow the trigger rather than to drop the check.

## Step (d), as built

`story.beats[].exampleValues` (at most `MAX_EXAMPLE_VALUES_PER_BEAT`, 3, one line each): the
concrete values a beat makes up so a beginner can follow it. The Scriptwriter may say them and
the Generator may draw them, as written; nothing downstream has to invent its own.

**The permission.** The three number checks exempt a beat's own values, each in its own key space
(`script/example-values.ts`, pure: `exampleValueNumbers` for the value readers, `exampleValueTokens`
for the Director's digit-only prose reader, `hasExampleNumber` for the marking rule, so the three
sites can never disagree about what counts as a number):

- the plan's `number_not_in_notes`, **in that beat's intent only**. The video's shared prose (the
  running example, a chapter title, the hero metric, the spec card) is read on every beat, where
  no stamp says the number is invented, so it stays research-only;
- the script's `number_not_in_notes`, on the beat the plan gave the value to (narration, headline,
  tags, stat card labels, the formula caption, the command);
- the board's `screen_number_not_in_notes`, for the beats of that board so far, as a research
  number carries along a `continuesPrevious` chain. A value written in a time unit converts for a
  `sec` leaf ("a 90-second lease" clears a 90 s timer), and the warning lists the board's example
  values, so a redraw can use them.

**The guard.** Three Director codes, in `PLAN_ACCURACY_CODES` (repaired, and blocking at every
gate: an invented number read as a measurement is a correctness problem, not a plan rule):

| Code                        | When                                                                 |
| --------------------------- | -------------------------------------------------------------------- |
| `example_value_not_marked`  | the value states a number and the beat does not set `exampleNumbers` |
| `example_value_in_notes`    | its number is a value the notes give: a fact to cite, not an example |
| `example_value_with_source` | the beat carries a source line, which credits that publisher for it  |

Marking the beat is what draws the EXAMPLE stamp (`scene/example-stamp.ts`, unchanged), and it
also puts the value under the two rules that were already there: `example_not_labelled` (the
narration says "say" or "for example" in that sentence or the one before) and
`example_tied_to_incident` (no sentence near it names the incident's organisation). Both read the
beat's invented numbers now, not only its research numbers from another source, so the existing
checks carry the "never a fact about a real company" half of the rule where code can see a real
company at all.

**Prompts.** `director@v7` (invent a value where the notes give none, put it in `exampleValues`,
mark a number, never a number the notes give or one under a source line; common mistake 11),
`scriptwriter@v10` (research values **and the beat's own exampleValues**; the example-number line
widened from "the incident's company" to any real product) and `generator@v4` (a label's number is
a research number **or one of the beat's example values**, written as the plan writes it). The
beat input of all three carries the field, and the Curator's beat section names it as invented,
so its claims pass does not read a made-up value as an unsupported claim about the real system.
Gate 2's beat card shows it as "made up".

### Measured on topics-1

The real plan checks over the ten saved plans (their inputs and saved check contexts): **no new
finding** — the only one is step (a)'s `too_many_new_terms` on run 9, exactly as its table says.
Nothing in the batch used the field, so the permission costs the earlier measurements nothing.

What the batch _did_ try is the other half: six check retries hit a number the notes lack
(`llm_calls.error`), and **none of them was an illustrative invention** step (d) would now allow —
run 6's were research percentages written approximately ("∼1.5%", "56.1%") and run 9's were
identifiers and constants (`TLS 1.3`, ports `80` and `443`, `14 KB`). Both still fail, which is
right: a derived or approximated number is not an example, and a version or a port is a fact about
the real system. So step (d) adds capability the batch never reached rather than relaxing anything
it hit — which is why the guard, not the permission, is what the next batch has to show.

### What to watch in the next batch

Whether `exampleValues` is used at all, and whether a real constant ever arrives dressed as an
example. `example_value_in_notes` catches a number the notes give, but nothing can catch a true
fact the notes never mention (a port, a protocol version), and marking such a beat would stamp
EXAMPLE on a measurement. If that shows up, the fix is in the Director wording, or a check that
reads the beat's intent for a product name beside the invented number.
