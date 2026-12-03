import { describe, expect, it } from 'vitest';
import { exportMetadataProblems, hashtagProblem, type MetadataCheckContext } from './checks.ts';
import { EXPORT_METADATA_LIMITS } from './schema.ts';

const CTX: MetadataCheckContext = {
  narration: [
    'An example queue holds ten thousand jobs before it sheds load.',
    'Each worker takes one job at a time, and a retry waits two seconds.',
  ],
  sources: [
    { title: 'Example queue notes', url: 'https://example.com/queue-notes' },
    { title: 'Our load test', url: null },
  ],
};

const SOURCES_LINE =
  'Sources: Example queue notes (https://example.com/queue-notes); Our load test';

function answer(overrides: Record<string, unknown> = {}) {
  return {
    titles: ['How an example queue works', 'Why a queue sheds load', 'A queue of 10,000 jobs'],
    description: `What a queue does when it fills up, and why it sheds load.\n${SOURCES_LINE}`,
    hashtags: ['#queue', '#systemdesign', '#backend', '#shorts'],
    ...overrides,
  };
}

const codes = (value: unknown) => exportMetadataProblems(value, CTX).map((p) => p.code);

describe('exportMetadataProblems', () => {
  it('passes an answer that keeps every rule (digits matching a spoken number)', () => {
    expect(exportMetadataProblems(answer(), CTX)).toEqual([]);
  });

  it('refuses a number the narration never says, in a title or the description', () => {
    const problems = exportMetadataProblems(
      answer({
        titles: ['How an example queue works', 'Why 3x more jobs fail', 'A queue of 50,000 jobs'],
        description: `A queue retries after 5 seconds.\n${SOURCES_LINE}`,
      }),
      CTX,
    );
    expect(problems.map((p) => [p.path, p.code])).toEqual([
      ['$.titles[1]', 'number_not_in_narration'],
      ['$.titles[2]', 'number_not_in_narration'],
      ['$.description', 'number_not_in_narration'],
    ]);
    expect(problems[1]!.message).toContain('50,000');
  });

  it('leaves everyday one to three alone, but not with a unit the narration does not say', () => {
    expect(codes(answer({ titles: ['One queue, two workers', 'B', 'C'] }))).toEqual([]);
    expect(codes(answer({ titles: ['A retry waits three seconds', 'B', 'C'] }))).toEqual([
      'number_not_in_narration',
    ]);
  });

  it('does not read numbers in the Sources line', () => {
    const description = `What a queue does.\nSources: Example queue notes (https://example.com/queue-notes), RFC 9110 aside; Our load test`;
    expect(codes(answer({ description }))).toEqual([]);
  });

  it(`refuses a title over ${EXPORT_METADATA_LIMITS.titleMaxChars} characters`, () => {
    const sixty = 'A'.repeat(EXPORT_METADATA_LIMITS.titleMaxChars);
    expect(codes(answer({ titles: [sixty, 'B', 'C'] }))).toEqual([]);
    const problems = exportMetadataProblems(answer({ titles: ['B', `${sixty}!`, 'C'] }), CTX);
    expect(problems.map((p) => [p.path, p.code])).toEqual([['$.titles[1]', 'title_too_long']]);
    expect(problems[0]!.message).toContain('61 characters');
  });

  it('refuses a 70-character title', () => {
    expect(codes(answer({ titles: ['x'.repeat(70), 'B', 'C'] }))).toEqual(['title_too_long']);
  });

  it('refuses a hashtag with a space, capitals, no "#", and the wrong count', () => {
    const problems = exportMetadataProblems(
      answer({ hashtags: ['#system design', '#Queue', 'backend', '#shorts'] }),
      CTX,
    );
    expect(problems.map((p) => [p.path, p.code])).toEqual([
      ['$.hashtags[0]', 'hashtag_format'],
      ['$.hashtags[1]', 'hashtag_format'],
      ['$.hashtags[2]', 'hashtag_format'],
    ]);
    expect(problems[0]!.message).toContain('has a space');
    expect(codes(answer({ hashtags: ['#queue', '#shorts'] }))).toEqual(['hashtag_count']);
    const seven = ['#a', '#b', '#c', '#d', '#e', '#f', '#shorts'];
    expect(codes(answer({ hashtags: seven }))).toEqual(['hashtag_count']);
  });

  it('requires a Sources line listing every source, with its link', () => {
    expect(codes(answer({ description: 'What a queue does.' }))).toEqual(['sources_line_missing']);
    const noLink = 'What a queue does.\nSources: Example queue notes; Our load test';
    expect(codes(answer({ description: noLink }))).toEqual(['source_missing']);
    const oneMissing =
      'What a queue does.\nSources: Example queue notes (https://example.com/queue-notes/)';
    const problems = exportMetadataProblems(answer({ description: oneMissing }), CTX);
    expect(problems.map((p) => p.code)).toEqual(['source_missing']);
    expect(problems[0]!.message).toContain('Our load test');
  });

  it('needs no Sources line when the run has no sources', () => {
    const none = { ...CTX, sources: [] };
    expect(exportMetadataProblems(answer({ description: 'What a queue does.' }), none)).toEqual([]);
  });

  it('refuses a link that is not a source, in the description or a title', () => {
    const description = `Read more at https://example.org/other.\n${SOURCES_LINE}`;
    expect(codes(answer({ description }))).toEqual(['url_not_a_source']);
    expect(codes(answer({ titles: ['See www.example.net', 'B', 'C'] }))).toEqual([
      'url_not_a_source',
    ]);
  });

  it('takes any JSON: nothing to say about what is not an object', () => {
    expect(exportMetadataProblems(null, CTX)).toEqual([]);
    expect(exportMetadataProblems({ titles: 'x', hashtags: 3 }, CTX)).toEqual([]);
  });
});

describe('hashtagProblem', () => {
  it('accepts lowercase letters and digits after "#", with a letter', () => {
    expect(hashtagProblem('#systemdesign')).toBeNull();
    expect(hashtagProblem('#http2')).toBeNull();
    expect(hashtagProblem('#2024')).not.toBeNull();
    expect(hashtagProblem('#rate-limiter')).not.toBeNull();
  });
});
