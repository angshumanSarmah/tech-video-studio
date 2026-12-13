import { missingPlanTerms, withoutMissingTerms } from '@explainer-studio/shared';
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

function codesOf(step: SavedStep, answer: number): string[] {
  const saved = {
    input: scriptContract.inputSchema.parse(step.input),
    context: scriptContract.contextSchema.parse(step.context),
  };
  const outcome = evaluateAnswer(
    { content: step.answers[answer]!.content, finishReason: 'stop' },
    answerContract(scriptContract, saved),
  );
  return outcome.ok ? [] : outcome.issues.filter((i) => !i.soft).map((i) => i.code ?? '?');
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
    expect(codesOf(queues, 0)).toEqual([]);
  });

  it('run 6: "The read replica" names "database replicas"; only the real finding is left', () => {
    expect(replicas.answers[0]!.recorded).toContain('topic_not_defined');
    expect(replicas.answers[1]!.recorded).toContain('[topic_not_defined]');
    expect(opening(replicas, 1)).toContain('The read replica');
    expect(codesOf(replicas, 0)).toEqual(['too_many_tags_continuing']);
    expect(codesOf(replicas, 1)).toEqual([]);
  });
});

/**
 * Topics-1 run 2 ("How Uber matches you with a driver"): the Director asked beat-2 to introduce
 * "H3". The first answer wrote it as digits (`digits_in_narration`), and both repairs then left
 * it out of the narration altogether, so the run failed at `script` on `new_term_missing`. Its
 * saved input, check context and all three answers: the last one now passes, with "H3" dropped
 * from the beat as a `term_dropped` fallback.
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

/** The answer of an attempt that passed. */
function scriptOf(content: string) {
  const outcome = attempt(content, true);
  if (!outcome.ok) throw new Error(`expected it to pass: ${JSON.stringify(outcome.issues)}`);
  return outcome.value;
}

describe('scriptwriter check on run 2 (topics-1)', () => {
  it('fails the repairs on the unnamed term while a repair can still follow', () => {
    for (const content of [firstRepair, last]) {
      expect(codes(content, false)).toEqual(['new_term_missing', '~topic_term_unclear']);
    }
  });

  it('keeps the first answer failing: it named the term, but in digits', () => {
    expect(codes(first, true)).toEqual([
      'digits_in_narration',
      'number_not_in_notes',
      '~topic_term_unclear',
    ]);
  });

  it('passes the last attempt with the term dropped, and nothing else blocking', () => {
    const outcome = attempt(last, true);
    if (!outcome.ok) throw new Error(`expected it to pass: ${JSON.stringify(outcome.issues)}`);
    const issues = run2Contract.check!(outcome.value, { final: true });
    expect(blockingIssues(issues)).toEqual([]);
    expect(issues[0]).toEqual({
      path: '$.script[1].narration',
      code: 'new_term_missing',
      message: '"H3" is never named here: dropped from the beat (term_dropped).',
      soft: true,
    });
  });

  it('settles the last attempt with a term_dropped fallback and the script as written', () => {
    const answer = scriptOf(last);
    const settled = scriptContract.settle!(answer, run2);
    expect(settled.output).toEqual(answer);
    expect(settled.fallbacks).toHaveLength(1);
    expect(settled.fallbacks[0]).toMatchObject({
      code: 'term_dropped',
      path: '$.story.beats[1].newTerms[0]',
    });
    expect(settled.fallbacks[0]?.message).toContain('"H3"');
    expect(settled.fallbacks[0]?.message).toContain('does not introduce it at all');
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
