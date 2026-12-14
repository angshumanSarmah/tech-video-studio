import { describe, expect, it } from 'vitest';
import { evaluateAnswer } from '../answer.ts';
import { answerContract } from '../stage-contract.ts';
import { directContract } from './contract.ts';
import cdn from './fixtures/reliability-1/run-1-cdn.json';
import embeddings from './fixtures/reliability-1/run-7-embeddings.json';
import queues from './fixtures/reliability-1/run-2-queues.json';

/**
 * Reliability-1's Director steps whose first answer failed only on a check that was too strict
 * (reliability-1 fix 9): each step's saved input and check context, and the first answer as the
 * model sent it. Each cost the run a repair turn; each now passes on its first attempt. Trimmed to
 * what the check reads: the notes keep their ids, numbers, glossary terms, tags and citations, with
 * every prose field a placeholder; no reference briefs or names. The check gives the same issues on
 * the trimmed steps as on the saved ones, before fix 9 and after.
 */
interface SavedStep {
  readonly input: unknown;
  readonly context: unknown;
  readonly answers: readonly { readonly content: string }[];
}

function firstAttempt(step: SavedStep) {
  const saved = {
    input: directContract.inputSchema.parse(step.input),
    context: directContract.contextSchema.parse(step.context),
  };
  return evaluateAnswer(
    { content: step.answers[0]!.content, finishReason: 'stop' },
    answerContract(directContract, saved),
  );
}

function issuesOf(step: SavedStep) {
  const outcome = firstAttempt(step);
  return outcome.ok ? [] : outcome.issues.map((i) => `${i.code ?? '?'} at ${i.path}`);
}

describe('director check on reliability-1 answers that failed falsely', () => {
  it('run 1: status codes named with an article ("a 304", "a 200") are not research numbers', () => {
    const plan = JSON.parse(cdn.answers[0]!.content) as { story: { beats: { intent: string }[] } };
    expect(plan.story.beats[5]!.intent).toContain('a 304 keeps the old copy, a 200 fetches');
    // Only fix 5's true positive is left (next test).
    expect(issuesOf(cdn)).toEqual(['zoom_continues_board at $.story.beats[3].continuesPrevious']);
  });

  it('run 1: a semantic_zoom beat that continues its board is flagged (fix 5)', () => {
    const plan = JSON.parse(cdn.answers[0]!.content) as {
      story: { beats: { id: string; device?: string; continuesPrevious?: boolean }[] };
    };
    expect(plan.story.beats[3]).toMatchObject({
      id: 'b4_miss',
      device: 'semantic_zoom',
      continuesPrevious: true,
    });
    expect(issuesOf(cdn)).toContain('zoom_continues_board at $.story.beats[3].continuesPrevious');
  });

  it('run 2: a count of the video\'s own structure ("A 3-line spec card") is not one', () => {
    const plan = JSON.parse(queues.answers[0]!.content) as {
      story: { beats: { intent: string }[] };
    };
    expect(plan.story.beats[6]!.intent).toMatch(/^A 3-line spec card/);
    // The structural count is gone; the term budget (the simpler-beginner plan, step a) now
    // counts the two terms this plan's intents lean on without introducing them, and step (e)
    // reads the first spec-card line as a term the video never introduces (advisory either way).
    expect(issuesOf(queues)).toEqual([
      'too_many_new_terms at $.story.beats',
      'ending_term_not_introduced at $.story.ending.specCard.lines[0]',
    ]);
  });

  it('run 7: whole-video devices (question_chapters, the ending kind) need no beat', () => {
    const plan = JSON.parse(embeddings.answers[0]!.content) as {
      story: { devices: string[]; ending: { kind: string }; beats: { device?: string }[] };
    };
    const onBeats = plan.story.beats.map((b) => b.device);
    expect(plan.story.devices).toEqual(
      expect.arrayContaining(['question_chapters', 'spec_card_ending']),
    );
    expect(onBeats).not.toContain('question_chapters');
    expect(onBeats).not.toContain('spec_card_ending');
    expect(plan.story.ending.kind).toBe('spec_card_ending');
    expect(issuesOf(embeddings)).toEqual([]);
  });

  it('recorded each failure with the code that is now loosened', () => {
    expect(cdn.answers[0]!.recorded).toContain('[number_not_in_notes]');
    expect(queues.answers[0]!.recorded).toContain('[number_not_in_notes]');
    expect(embeddings.answers[0]!.recorded).toContain('[devices_unused]');
  });
});
