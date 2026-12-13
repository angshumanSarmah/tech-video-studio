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

## The four steps

- **(a) The term budget counts every term the video names, declared or not** — built, see below.
- **(b) `above_level` is repaired, not only badged** — built, see below. The Curator's first repair round takes the
  advisory `above_level` issues on a beat as a request, and the request says the beat may drop a
  sentence or a term to pay for the gloss (a gloss costs words, so without that line the
  Scriptwriter trades a gloss against its word budget and loses). It stays advisory at the gate.
- **(c) `tag_not_spoken`.** A tag whose words the beat's narration never says is a term the
  viewer reads but never hears. Advisory at the gates and repaired by the Scriptwriter. The
  prompt line is already in `scriptwriter@v9`: "A tag uses words the narration says in that
  beat; it never introduces a term of its own."
- **(d) `exampleValues`.** A beginner video often needs a made-up value to make a mechanism
  concrete, and today every number must come from the notes. The Director may mark a beat's
  invented example values. Invented words and ids are fine; an invented **number** only on a beat
  marked `exampleNumbers`, where code draws the EXAMPLE stamp, and never stated as a fact about a
  real product or company (a number about the real system comes from research). The Director
  wording says so and code enforces what it can.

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
5. **`tag_not_spoken`:** advisory and repaired. Step (c).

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
