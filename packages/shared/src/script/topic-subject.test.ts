import { describe, expect, it } from 'vitest';
import { DirectorPlanSchema } from '../director/plan.ts';
import { ResearchNotesSchema } from '../research/notes.ts';
import { scriptProblems } from './checks.ts';
import { isAdvisoryCode } from '../checks/severity.ts';
import { ScriptwriterOutputSchema } from './output.ts';
import answer from './fixtures/u8-run4/answer.json';
import context from './fixtures/u8-run4/context.json';
import notes from './fixtures/u8-run4/notes.json';
import plan from './fixtures/u8-run4/plan.json';
import { mainTermOf, topicSubject, topicSubjectOf } from './terms.ts';

describe('topicSubject: a short noun phrase, never a clause', () => {
  it('prefers the longest glossary term the title names, plural or singular', () => {
    const glossary = ['query', 'index', 'database index', 'B-tree'];
    expect(topicSubject('How database indexes make queries fast', glossary)).toBe('database index');
    expect(topicSubject('How database indexes make queries fast', ['indexes'])).toBe('indexes');
    expect(topicSubject('What a database index is', ['database indexes'])).toBe('database indexes');
  });

  it('without a glossary match, cuts the framing and everything from the main verb', () => {
    expect(topicSubject('How database indexes make queries fast')).toBe('database indexes');
    expect(topicSubject('How Redis works')).toBe('Redis');
    expect(topicSubject('How an LLM tokenizer works', ['byte pair encoding'])).toBe(
      'LLM tokenizer',
    );
    expect(topicSubject('Why read replicas fail over slowly')).toBe('read replicas');
    expect(topicSubject('When caches stay warm')).toBe('caches');
    expect(topicSubjectOf('How Redis works').clear).toBe(true);
  });

  it('caps a phrase with no verb at three words, as a guess that is not clear', () => {
    const subject = topicSubjectOf('Consistent hashing in distributed caches and rings');
    expect(subject).toEqual({ term: 'Consistent hashing', clear: false });
    expect(topicSubjectOf('Load balancing across many regions and zones')).toEqual({
      term: 'Load balancing',
      clear: false,
    });
  });

  it('a glossary term the video title names wins over an unclear subject', () => {
    const topic = 'Consistent hashing in distributed caches and rings';
    expect(mainTermOf('Rings of nodes', topic, [])).toEqual({
      term: 'Consistent hashing',
      clear: false,
    });
    expect(mainTermOf('Consistent hashing on a ring', topic, ['consistent hashing'])).toEqual({
      term: 'consistent hashing',
      clear: true,
    });
  });
});

/**
 * U8 run #4 ("How database indexes make queries fast"), trimmed to what the topic check reads:
 * the first plan's title, beats, lengths and new terms (step 94), the notes' glossary terms
 * (step 93) and the narration of beats 1 and 2 from the Scriptwriter's answer that failed on
 * `topic_not_defined` (step 96, call 106); everything else is a placeholder. The main term was the
 * whole clause "database indexes make queries fast", and beat 2 says "an index". Only the topic
 * check is asserted: the trimmed notes hold no numbers, so the number checks fire on the rest.
 */
describe('U8 run #4: the main term is no longer a title clause', () => {
  const ctx = {
    ...context,
    level: 'beginner' as const,
    plan: DirectorPlanSchema.parse(plan),
    notes: ResearchNotesSchema.parse(notes),
  };

  it('takes "index" from the glossary as the main term', () => {
    const glossary = ctx.notes.glossary.map((g) => g.term);
    expect(mainTermOf(ctx.plan.meta.title, ctx.topicTitle, glossary)).toEqual({
      term: 'index',
      clear: true,
    });
  });

  it('passes the topic check on the answer that failed for not saying the clause', () => {
    const problems = scriptProblems(ScriptwriterOutputSchema.parse(answer), ctx);
    expect(problems.filter((p) => p.code.startsWith('topic_'))).toEqual([]);
  });

  it('downgrades to an advisory when the title has no short main term', () => {
    const topicTitle = 'Sorted lookups across very large production tables';
    const unclear = {
      ...ctx,
      topicTitle,
      plan: { ...ctx.plan, meta: { ...ctx.plan.meta, title: topicTitle } },
    };
    const problems = scriptProblems(ScriptwriterOutputSchema.parse(answer), unclear);
    const topic = problems.filter((p) => p.code.startsWith('topic_'));
    expect(topic.map((p) => [p.path, p.code, isAdvisoryCode(p.code, 'beginner')])).toEqual([
      ['$.script[0].narration', 'topic_term_unclear', true],
    ]);
    expect(topic[0]!.message).toContain('in your own words');
    expect(topic[0]!.message).not.toContain('names "');
  });
});
