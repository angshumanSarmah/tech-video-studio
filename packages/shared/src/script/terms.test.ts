import { describe, expect, it } from 'vitest';
import {
  mainTerm,
  mentionsTerm,
  namesMainTerm,
  termForms,
  topicOwnTerms,
  topicSubject,
} from './terms.ts';

describe('mentionsTerm', () => {
  it('finds terms in any case, plural, singular or inflected, across hyphens', () => {
    expect(mentionsTerm('Two Token-Buckets fill', 'token bucket')).toBe(true);
    expect(mentionsTerm('It fails closed', 'fail closed')).toBe(true);
    expect(mentionsTerm('A rate limiter counts', 'Rate limiters')).toBe(true);
    expect(mentionsTerm('backlogs', 'backlog')).toBe(true);
    expect(mentionsTerm('a tokenbucket', 'token bucket')).toBe(false);
    expect(mentionsTerm('backlogger', 'backlog')).toBe(false);
    expect(mentionsTerm('the status code', 'status')).toBe(true);
  });
});

describe('mainTerm', () => {
  const glossary = ['capacity', 'token bucket', 'shared store', 'fail closed'];

  it('is the longest topic or glossary term the title names', () => {
    expect(mainTerm('One shared token bucket, 24 gateways', 'Rate limiters', glossary)).toBe(
      'token bucket',
    );
    expect(mainTerm('How rate limiters keep capacity', 'Rate limiters', glossary)).toBe(
      'Rate limiters',
    );
  });

  it('falls back to the topic title', () => {
    expect(mainTerm('Why slow limiter stores send 40x traffic', 'Rate limiters', glossary)).toBe(
      'Rate limiters',
    );
  });
});

/** Run 3 ("How Redis works"): the plan's terms, glossary and the last Scriptwriter answer. */
describe('run 3: terms written with alternatives', () => {
  const EVENT_LOOP =
    "Redis is an in-memory store served by one thread. That's multiplexing, an event loop: it " +
    'watches many connections and answers whichever is ready.';
  const NAIVE_RTT =
    'By default the service sends one GET and waits. Each command pays a round trip, an RTT: ' +
    "time there and back. That's about two hundred microseconds.";

  it('splits a spaced slash and a parenthesised alias into forms; keeps I/O whole', () => {
    expect(termForms('multiplexing / event loop')).toEqual(['multiplexing', 'event loop']);
    expect(termForms('round trip (RTT)')).toEqual(['round trip', 'RTT']);
    expect(termForms('AOF (append only file)')).toEqual(['AOF', 'append only file']);
    expect(termForms('sharding / multiple instances')).toEqual(['sharding', 'multiple instances']);
    expect(termForms('I/O')).toEqual(['I/O']);
    expect(termForms('pipelining')).toEqual(['pipelining']);
  });

  it('names a term when the narration uses any of its forms', () => {
    expect(mentionsTerm(EVENT_LOOP, 'multiplexing / event loop')).toBe(true);
    expect(mentionsTerm(NAIVE_RTT, 'round trip (RTT)')).toBe(true);
    expect(mentionsTerm('Each command pays an RTT.', 'round trip (RTT)')).toBe(true);
    expect(mentionsTerm('One loop watches every socket.', 'multiplexing / event loop')).toBe(false);
    // A concept headline "X = …" naming one form names the term.
    expect(mentionsTerm('round trip (RTT) ', 'round trip (RTT)')).toBe(true);
    expect(mentionsTerm('RTT ', 'round trip (RTT)')).toBe(true);
  });

  it('the main term is the topic\'s subject, not its question: "How Redis works" is Redis', () => {
    expect(topicSubject('How Redis works')).toBe('Redis');
    expect(topicSubject('What is a tokenizer?')).toBe('tokenizer');
    expect(topicSubject('Why does consistent hashing work')).toBe('consistent hashing');
    expect(topicSubject('Rate limiters')).toBe('Rate limiters');
    const glossary = ['multiplexing / event loop', 'pipelining', 'round trip (RTT)'];
    expect(mainTerm('Redis: Fast on One Thread', 'How Redis works', glossary)).toBe('Redis');
    expect(
      mentionsTerm(EVENT_LOOP, mainTerm('Redis: Fast on One Thread', 'How Redis works', glossary)),
    ).toBe(true);
  });
});

// Reliability-1 runs 1, 2 and 6: each opening named its topic, in other words.
describe('namesMainTerm', () => {
  it('reads an abbreviation spelled out, and the other way round', () => {
    const run1 =
      'A single origin makes every viewer cross a long path. A content delivery network keeps copies near them.';
    expect(mentionsTerm(run1, 'CDN')).toBe(false);
    expect(namesMainTerm(run1, 'CDN')).toBe(true);
    expect(namesMainTerm('Every CDN keeps copies near you.', 'content delivery network')).toBe(
      true,
    );
    expect(namesMainTerm('Postgres writes a write-ahead log first.', 'WAL')).toBe(true);
    expect(namesMainTerm('Copies sit near the viewer.', 'CDN')).toBe(false);
    expect(namesMainTerm('A cdn keeps copies.', 'content delivery network')).toBe(false);
  });

  it('reads the head noun of a longer term, singular or plural', () => {
    const run2 =
      'Without it, a burst hits the service directly. A queue holds them, so the service sets the pace.';
    expect(mentionsTerm(run2, 'message queues')).toBe(false);
    expect(namesMainTerm(run2, 'message queues')).toBe(true);
    const run6 =
      "You post a comment and reload. The read replica, a read-only copy, doesn't show it yet.";
    expect(namesMainTerm(run6, 'database replicas')).toBe(true);
    expect(namesMainTerm('Messages wait their turn.', 'message queues')).toBe(false);
    expect(namesMainTerm('It works on one machine.', 'Redis')).toBe(false);
  });
});

describe('topicOwnTerms', () => {
  const GLOSSARY = ['token', 'tokenizer', 'vocabulary'];

  it('gives the video title’s main term and the topic title’s subject', () => {
    // The fixture topic: the video title names "token", the topic names "tokenizer"; both are
    // the topic's own name, so neither spends a term budget slot.
    expect(
      topicOwnTerms(
        'How a model reads your prompt in tokens',
        'How an LLM tokenizer works',
        GLOSSARY,
      ),
    ).toEqual(['token', 'tokenizer']);
  });

  it('gives one term when the title and the topic agree', () => {
    expect(topicOwnTerms('Why rate limiters fail open', 'Rate limiters', ['rate limiter'])).toEqual(
      ['rate limiter'],
    );
  });

  it('falls back to the topic’s subject when the title names no glossary term', () => {
    expect(topicOwnTerms('A burst, and what gives way', 'Why queues shed load', GLOSSARY)).toEqual([
      'queues shed load',
    ]);
  });
});
