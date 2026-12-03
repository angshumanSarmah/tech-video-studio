import { describe, expect, it } from 'vitest';
import { makeResearchNotes, makeSourceStat } from '#web/testing.ts';
import {
  chunkSourceId,
  contentWords,
  excerpt,
  fetchDate,
  groupBySource,
  matchingExcerpt,
  namedNumbers,
  omittedSummary,
  sentenceSpans,
  sourceHref,
  sourceLabel,
  thinReasons,
  sourceTitleProblem,
} from './research-gate.ts';

describe('the research view', () => {
  it('groups facts and numbers by the source of their first citation, in table order', () => {
    const notes = makeResearchNotes();
    const groups = groupBySource(notes, [makeSourceStat(1), makeSourceStat(2)]);
    expect(
      groups.map((g) => [
        g.sourceId,
        g.facts.map((f) => f.fact.id),
        g.numbers.map((n) => n.number.id),
      ]),
    ).toEqual([
      [1, ['fact-1'], ['num-1']],
      [2, ['fact-2'], ['num-2']],
    ]);
    // A citation of a source the step did not read goes last, under "Other citations".
    const other = groupBySource(notes, [makeSourceStat(2)]);
    expect(other.map((g) => [g.sourceId, g.label])).toEqual([
      [2, 'Queue notes 2'],
      [null, 'Other citations'],
    ]);
  });

  it('labels and links sources: pages open, uploads and pasted text do not', () => {
    const page = makeSourceStat(1);
    expect(sourceLabel(page)).toBe('Queue notes 1');
    expect(sourceLabel({ ...page, title: null })).toBe('https://queue.example.com/1');
    expect(sourceHref(page)).toBe('https://queue.example.com/1');
    expect(sourceHref({ kind: 'text', origin: 'Team notes' })).toBeNull();
    expect(chunkSourceId('source-12#chunk-3')).toBe(12);
    expect(chunkSourceId('fact-1')).toBeNull();
  });

  it('summarises the budget cut, thin text and fetch date', () => {
    const read = makeSourceStat(1).read!;
    expect(omittedSummary(read)).toBeNull();
    expect(
      omittedSummary({
        ...read,
        omittedChunks: [
          { id: 'source-1#chunk-5', tokens: 1000 },
          { id: 'source-1#chunk-6', tokens: 240 },
        ],
      }),
    ).toBe('2 left out (~1,240 tokens)');
    expect(thinReasons(read)).toBeNull();
    expect(thinReasons({ ...read, thin: ['points_at_image', 'short'] })).toBe(
      'points at a diagram it does not contain; short',
    );
    expect(fetchDate('2026-11-17T09:30:00.000Z')).toBe('2026-11-17');
    expect(fetchDate(null)).toBe('—');
  });

  it('cuts an excerpt at a word, and names a disagreement’s numbers', () => {
    expect(excerpt('short   text')).toBe('short text');
    expect(excerpt('one two three four five six', 15)).toBe('one two three…');
    const { numbers } = makeResearchNotes();
    expect(namedNumbers(['num-1', 'num-2', 'num-9'], numbers)).toEqual([
      'num-1 = 30 s',
      'num-2 = 90 s',
      'num-9',
    ]);
  });
});

describe('matchingExcerpt', () => {
  const chunk =
    'Queues hold jobs in arrival order. The visibility timeout is 30 s by default.\n' +
    'A worker that crashes leaves its job hidden until the timeout ends. Nothing else is kept.';

  it('picks the sentence sharing the most words with the item, not the opening', () => {
    const match = matchingExcerpt(chunk, 'A crashed worker’s job stays hidden until its timeout.');
    expect(match.text).toBe(
      'The visibility timeout is 30 s by default. A worker that crashes leaves its job hidden until the timeout ends.',
    );
    expect(chunk.slice(match.start, match.end)).toContain('A worker that crashes');
  });

  it('keeps one sentence when its neighbours share nothing, and the opening when none does', () => {
    expect(matchingExcerpt(chunk, 'Arrival order of queues').text).toBe(
      'Queues hold jobs in arrival order.',
    );
    expect(matchingExcerpt(chunk, 'zebra').text).toBe('Queues hold jobs in arrival order.');
    expect(matchingExcerpt('', 'anything').text).toBe('');
  });

  it('splits at sentence ends and blank lines, never inside a number or a wrapped line', () => {
    const text = '# Heading\n\nIt took 2.5 s. Then the\nqueue stopped.';
    expect(sentenceSpans(text).map((s) => text.slice(s.start, s.end).trim())).toEqual([
      '# Heading',
      'It took 2.5 s.',
      'Then the\nqueue stopped.',
    ]);
    expect([...contentWords('The workers polled 30 jobs')]).toEqual([
      'worker',
      'polled',
      '30',
      'job',
    ]);
  });
});

describe('sourceTitleProblem', () => {
  it('says why a typed source name cannot be saved', () => {
    expect(sourceTitleProblem('  ')).toBe('Type a name.');
    expect(sourceTitleProblem('x'.repeat(500))).toMatch(/^At most \d+ characters\.$/);
    expect(sourceTitleProblem('https://www.rfc-editor.org/rfc/rfc5861.html')).toMatch(
      /not its address/,
    );
    expect(sourceTitleProblem('RFC 5861')).toBeNull();
  });
});
