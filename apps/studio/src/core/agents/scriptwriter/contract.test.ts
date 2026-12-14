import {
  missingPlanTerms,
  undeclaredScriptTerms,
  withDeclaredTerms,
  withoutMissingTerms,
  type DirectorPlan,
} from '@explainer-studio/shared';
import { describe, expect, it } from 'vitest';
import { blockingIssues, evaluateAnswer } from '../answer.ts';
import { answerContract } from '../stage-contract.ts';
import { ScriptCheckContextSchema, scriptContract } from './contract.ts';
import queues from './fixtures/reliability-1/run-2-queues.json';
import replicas from './fixtures/reliability-1/run-6-replicas.json';
import run2Answers from './fixtures/topics-1-run-2/answers.json';
import run2Context from './fixtures/topics-1-run-2/context.json';
import run2Input from './fixtures/topics-1-run-2/input.json';

/**
 * Reliability-1's Scriptwriter steps that failed `topic_not_defined` though their opening beats
 * named the topic in other words (reliability-1 fix 9): each step's saved input and check
 * context, and its answers as the model sent them. Trimmed to what the check reads: the notes keep
 * their ids, numbers, glossary terms, tags and citations, the plan its structure, terms and source
 * lines, with every other prose field a placeholder; no reference names. The check gives the same
 * issues on the trimmed steps as on the saved ones, before fix 9 and after.
 */
interface SavedStep {
  readonly input: unknown;
  readonly context: unknown;
  readonly answers: readonly { readonly content: string; readonly recorded: string | null }[];
}

/** The terms `term_not_declared` names on an answer, in order. */
function undeclaredTerms(step: SavedStep, answer: number): string[] {
  return issuesOf(step, answer)
    .filter((i) => i.code === 'term_not_declared')
    .map((i) => /names "([^"]+)"/.exec(i.message)?.[1] ?? i.message);
}

function issuesOf(step: SavedStep, answer: number) {
  const saved = {
    input: scriptContract.inputSchema.parse(step.input),
    context: scriptContract.contextSchema.parse(step.context),
  };
  const outcome = evaluateAnswer(
    { content: step.answers[answer]!.content, finishReason: 'stop' },
    answerContract(scriptContract, saved),
  );
  return outcome.ok ? [] : outcome.issues.filter((i) => !i.soft);
}

function codesOf(step: SavedStep, answer: number): string[] {
  return issuesOf(step, answer).map((i) => i.code ?? '?');
}

function opening(step: SavedStep, answer: number): string {
  const { script } = JSON.parse(step.answers[answer]!.content) as {
    script: { narration: string }[];
  };
  return script
    .slice(0, 2)
    .map((b) => b.narration)
    .join(' ');
}

describe('scriptwriter check on reliability-1 answers that failed falsely', () => {
  it('run 2: "A queue holds them" names "message queues" by its head noun', () => {
    expect(queues.answers[0]!.recorded).toContain('[topic_not_defined]');
    expect(opening(queues, 0)).toContain('A queue holds them');
    // `topic_not_defined` is gone; the term budget (the simpler-beginner plan, step a) now finds
    // two glossary terms this narration names that no beat introduces.
    expect(codesOf(queues, 0)).toEqual(['term_not_declared', 'term_not_declared']);
    expect(undeclaredTerms(queues, 0)).toEqual(['consumer / worker', 'dead-letter queue']);
  });

  it('run 6: "The read replica" names "database replicas"; only the real finding is left', () => {
    expect(replicas.answers[0]!.recorded).toContain('topic_not_defined');
    expect(replicas.answers[1]!.recorded).toContain('[topic_not_defined]');
    expect(opening(replicas, 1)).toContain('The read replica');
    expect(codesOf(replicas, 0)).toEqual([
      'too_many_tags_continuing',
      'term_not_declared',
      'term_not_declared',
    ]);
    expect(codesOf(replicas, 1)).toEqual(['term_not_declared', 'term_not_declared']);
    expect(undeclaredTerms(replicas, 1)).toEqual([
      'streaming replication',
      'synchronous replication',
    ]);
  });
});

/**
 * Topics-1 run 2 ("How Uber matches you with a driver"): the Director asked beat-2 to introduce
 * "H3". The first answer wrote it as digits (`digits_in_narration`), and both repairs then left
 * it out of the narration altogether, so the run failed at `script` on `new_term_missing`. Its
 * saved input, check context and all three answers: "H3" is now dropped from the beat as a
 * `term_dropped` fallback, and every answer names "Routing engine", a glossary term no beat
 * introduces (the term budget, the simpler-beginner plan, step a) — which the last attempt
 * settles as a `term_declared` fallback, since the plan spends 3 of its 4 slots, so this script,
 * written against scriptwriter@v8, still finishes its step.
 */
const run2 = {
  input: scriptContract.inputSchema.parse(run2Input),
  context: ScriptCheckContextSchema.parse(run2Context),
};
const run2Contract = answerContract(scriptContract, run2);
const [first, firstRepair, last] = run2Answers as [string, string, string];

function attempt(content: string, final: boolean) {
  return evaluateAnswer({ content, finishReason: 'stop' }, run2Contract, { final });
}

function codes(content: string, final: boolean) {
  const outcome = attempt(content, final);
  const issues = outcome.ok ? run2Contract.check!(outcome.value, { final }) : outcome.issues;
  return issues.map((i) => `${i.soft ? '~' : ''}${i.code}`);
}

/**
 * The codes but the tag guardrail (the simpler-beginner plan, step e), which every answer of this
 * run raises on eight tags: soft, so it is never the reason for a repair turn (its own test).
 */
const codesButTags = (content: string, final: boolean) =>
  codes(content, final).filter((c) => c !== '~tag_not_spoken');

/** An answer as the model sent it (the recorded answers are plain JSON). */
function scriptOf(content: string) {
  return scriptContract.schema.parse(JSON.parse(content));
}

describe('scriptwriter check on run 2 (topics-1)', () => {
  it('fails the repairs on the unnamed term while a repair can still follow', () => {
    for (const content of [firstRepair, last]) {
      expect(codesButTags(content, false)).toEqual([
        'new_term_missing',
        'term_not_declared',
        '~topic_term_unclear',
      ]);
    }
  });

  it('keeps the first answer failing: it named the term, but in digits', () => {
    expect(codesButTags(first, true)).toEqual([
      'digits_in_narration',
      'number_not_in_notes',
      '~term_not_declared',
      '~topic_term_unclear',
    ]);
  });

  it('never repairs the tags it never speaks: eight soft findings (step e)', () => {
    expect(codes(last, false).filter((c) => c === '~tag_not_spoken')).toHaveLength(8);
  });

  it('passes the last attempt: both terms are left to code, neither blocking', () => {
    const outcome = attempt(last, true);
    expect(outcome.ok).toBe(true);
    const issues = run2Contract.check!(scriptOf(last), { final: true });
    expect(issues[0]).toEqual({
      path: '$.script[1].narration',
      code: 'new_term_missing',
      message: '"H3" is never named here: dropped from the beat (term_dropped).',
      soft: true,
    });
    expect(blockingIssues(issues)).toEqual([]);
    const undeclared = issues.find((i) => i.code === 'term_not_declared');
    expect(undeclared?.path).toBe('$.script[6].narration');
    expect(undeclared?.soft).toBe(true);
    expect(undeclared?.message).toContain('names "Routing engine"');
  });

  it('settles the last attempt with the term dropped, the term declared, the script as written', () => {
    const answer = scriptOf(last);
    const settled = scriptContract.settle!(answer, run2);
    expect(settled.output).toEqual(answer);
    expect(settled.fallbacks.map((f) => `${f.code} ${f.path}`)).toEqual([
      'term_dropped $.story.beats[1].newTerms[0]',
      'term_declared $.story.beats[6].newTerms[0]',
    ]);
    expect(settled.fallbacks[0]?.message).toContain('"H3"');
    expect(settled.fallbacks[0]?.message).toContain('does not introduce it at all');
    expect(settled.fallbacks[1]?.message).toContain('"Routing engine"');
    expect(settled.fallbacks[1]?.message).toContain('code introduced it on that beat');
  });

  it('declares "Routing engine" on the beat that names it: the plan spends 3 of its 4 slots', () => {
    const { script } = scriptOf(last);
    const plan = withoutMissingTerms(run2.context.plan, script);
    const terms = {
      glossary: run2.context.notes.glossary,
      topicTitle: run2.context.topicTitle,
      level: run2.input.explanationLevel,
    };
    expect(undeclaredScriptTerms(plan, script, terms)).toMatchObject([
      { beatId: 'beat-7', term: 'Routing engine', declared: true, limit: 4 },
    ]);
    const declared = withDeclaredTerms(plan, script, terms);
    expect(declared.story.beats.map((b) => b.newTerms)).toEqual(
      plan.story.beats.map((b) => (b.id === 'beat-7' ? ['Routing engine'] : b.newTerms)),
    );
  });

  it('leaves it undeclared when the plan already spends every slot', () => {
    const { script } = scriptOf(last);
    const plan = withoutMissingTerms(run2.context.plan, script);
    // A running example naming "Grid cell" fills the budget: batched matching and ETA introduced,
    // H3 in the spec card, grid cell in the prose.
    const full: DirectorPlan = {
      ...plan,
      story: { ...plan.story, runningExample: 'One grid cell of a city at rush hour.' },
    };
    const terms = {
      glossary: run2.context.notes.glossary,
      topicTitle: run2.context.topicTitle,
      level: run2.input.explanationLevel,
    };
    const found = undeclaredScriptTerms(full, script, terms);
    expect(found).toMatchObject([
      { beatId: 'beat-7', term: 'Routing engine', declared: false, path: '$.script[6].narration' },
    ]);
    expect(withDeclaredTerms(full, script, terms)).toBe(full);
    const fallbacks = scriptContract.settle!(scriptOf(last), {
      input: run2.input,
      context: { ...run2.context, plan: full },
    }).fallbacks;
    // The plan here is already the dropped one, so "H3" is gone and only the term is left.
    expect(fallbacks.map((f) => `${f.code} ${f.path}`)).toEqual([
      'term_over_budget $.script[6].narration',
    ]);
    expect(fallbacks[0]?.message).toContain('already names its 4 terms');
    expect(fallbacks[0]?.message).toContain('asking for plain words');
  });

  it('takes the term off the beat it was planned on and leaves every other term', () => {
    const { script } = scriptOf(last);
    const { plan } = run2.context;
    expect(missingPlanTerms(plan, script)).toEqual([
      { beatId: 'beat-2', term: 'H3', path: '$.story.beats[1].newTerms[0]', namedIn: null },
    ]);
    const dropped = withoutMissingTerms(plan, script);
    expect(dropped.story.beats.map((b) => b.newTerms)).toEqual(
      plan.story.beats.map((b) => (b.id === 'beat-2' ? [] : b.newTerms)),
    );
    // Idempotent: a plan whose terms are all named comes back as it was.
    expect(withoutMissingTerms(dropped, script)).toBe(dropped);
  });
});
