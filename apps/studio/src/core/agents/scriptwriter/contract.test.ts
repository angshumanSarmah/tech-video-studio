import { describe, expect, it } from 'vitest';
import { evaluateAnswer } from '../answer.ts';
import { answerContract } from '../stage-contract.ts';
import { scriptContract } from './contract.ts';
import queues from './fixtures/reliability-1/run-2-queues.json';
import replicas from './fixtures/reliability-1/run-6-replicas.json';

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
