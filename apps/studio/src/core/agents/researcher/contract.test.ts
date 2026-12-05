import {
  citableChunks,
  ResearchInputSchema,
  researchGateFindings,
  researchNotesProblems,
} from '@explainer-studio/shared';
import { describe, expect, it } from 'vitest';
import { blockingIssues, evaluateAnswer } from '../answer.ts';
import { answerContract } from '../stage-contract.ts';
import { researchContract } from './contract.ts';
import answers from './fixtures/reliability-1-run-3/answers.json';
import input from './fixtures/reliability-1-run-3/input.json';

/**
 * Reliability-1 run 3 ("Why databases write to a log before the data"): the Researcher cited
 * `num-6` ("4MB", a WAL of about 1000 pages) from source-9#chunk-13, but chunk-12 states it. Told
 * only "cite the chunk that states it", it kept the citation and rewrote the value on both repairs,
 * and the run failed. Its saved input and all three answers, trimmed to what the check reads: each
 * chunk keeps only its sentences that state a quantity, and each answer keeps its ids, numbers,
 * tags and citations and only the sentences of its prose that state a quantity (the rest a
 * placeholder). The check gives the same issues on them as on the saved ones, before and after.
 */
const saved = { input: ResearchInputSchema.parse(input), context: {} };
const contract = answerContract(researchContract, saved);
const [first, second, last] = answers as [string, string, string];
const chunks = citableChunks(saved.input);

function attempt(content: string, final: boolean) {
  return evaluateAnswer({ content, finishReason: 'stop' }, contract, { final });
}

function issuesOf(content: string, final = false) {
  const outcome = attempt(content, final);
  if (outcome.ok) throw new Error('expected the answer to fail');
  return outcome.issues;
}

const HINT = 'but source-9#chunk-12 states it';

describe('researcher check on run 3 (reliability-1)', () => {
  it('names the chunk that states the value in every repair turn', () => {
    const byPath = (content: string) =>
      issuesOf(content).find((i) => i.path === '$.numbers[5].value');
    expect(byPath(first)).toMatchObject({ code: 'number_not_in_source' });
    expect(byPath(first)!.message).toContain(`"4" is not in source-9#chunk-13, ${HINT}`);
    expect(byPath(second)!.message).toContain(`"4MB" is not in source-9#chunk-13, ${HINT}`);
    expect(byPath(last)!.message).toContain(`"4" is not in source-9#chunk-13, ${HINT}`);
  });

  it('fails the last answer on a repair attempt, as the run did', () => {
    expect(issuesOf(last).map((i) => i.code)).toEqual(['number_not_in_source']);
  });

  it('passes the last answer on the last attempt, num-6 soft', () => {
    const outcome = attempt(last, true);
    expect(outcome.ok).toBe(true);
  });

  it('keeps failing the first answer on the last attempt: only the unverifiable number is let go', () => {
    const issues = issuesOf(first, true);
    expect(issues.filter((i) => i.soft).map((i) => i.path)).toEqual(['$.numbers[5].value']);
    expect(blockingIssues(issues).map((i) => i.code)).toEqual(
      expect.arrayContaining(['unsourced_number', 'number_value_not_numeric']),
    );
    expect(blockingIssues(issues).map((i) => i.code)).not.toContain('number_not_in_source');
  });

  it('settles the passing answer: num-6 dropped as a fallback, the rest kept and clean', () => {
    const outcome = attempt(last, true);
    if (!outcome.ok) throw new Error('expected the last answer to pass');
    const notes = outcome.value;
    const { output, fallbacks } = researchContract.settle!(notes, saved);

    expect(output.numbers.map((n) => n.id)).toEqual(
      notes.numbers.map((n) => n.id).filter((id) => id !== 'num-6'),
    );
    expect(output.facts).toEqual(notes.facts);
    expect(researchNotesProblems(output, chunks)).toEqual([]);
    expect(fallbacks).toEqual([
      {
        code: 'number_dropped',
        path: '$.numbers',
        message: expect.stringContaining('num-6 ("4" MB) was dropped') as string,
      },
    ]);
    expect(fallbacks[0]!.message).toContain('source-9#chunk-12 states that value');

    // The thin-research rule reads the settled notes: run 3 still has its facts and numbers.
    const gate = researchGateFindings(output, [], { disagreementBlocks: 'numbers' });
    expect(gate.blocking.map((i) => i.code)).not.toContain('research_no_numbers');
    expect(gate.blocking.map((i) => i.code)).not.toContain('research_thin_facts');
  });

  it('settles an answer with nothing to drop unchanged', () => {
    const outcome = attempt(last, true);
    if (!outcome.ok) throw new Error('expected the last answer to pass');
    const { output } = researchContract.settle!(outcome.value, saved);
    expect(researchContract.settle!(output, saved)).toEqual({ output, fallbacks: [] });
  });
});
