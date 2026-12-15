import type { MemoryRuleDto } from '@explainer-studio/shared';
import { describe, expect, it } from 'vitest';
import { makeResearchGate } from '#web/testing.ts';
import {
  blockingReasons,
  decisionLine,
  editableSubject,
  findingLabel,
  fixAction,
  gateStateLine,
  issueAnchorId,
  noteFields,
  orderedWarnings,
  regenerateOptions,
  approveLabel,
  beatIdOfPath,
  rulesInEffect,
  subjectBeatIds,
  subjectLabel,
  subjectTitle,
} from './gate-view.ts';

const rule = (id: number, scope: MemoryRuleDto['scope'], status: MemoryRuleDto['status']) =>
  ({ id, scope, status, text: `Rule ${id}` }) as MemoryRuleDto;

describe('the gate frame', () => {
  it('names the subject and where the gate stands', () => {
    const step = { kind: 'step', id: 12, version: 3 } as const;
    const spec = { kind: 'spec_version', id: 40, version: 7 } as const;
    expect(subjectLabel(step, 'research')).toBe('research version 3');
    expect(subjectLabel(step, 'beat_sheet')).toBe('beat sheet version 3');
    expect(subjectLabel(spec, 'scenes')).toBe('scenes version 7');
    expect(subjectTitle(step)).toBe('run step #12');
    expect(subjectTitle(spec)).toBe('spec version #40 (v7)');
    expect(gateStateLine(makeResearchGate())).toBe('waiting for your review');
    expect(gateStateLine(makeResearchGate({ waiting: false, status: null }))).toBe(
      'not reached yet',
    );
    expect(
      gateStateLine(makeResearchGate({ waiting: false, status: 'approved', decidedBy: 'auto' })),
    ).toBe('approved itself');
    expect(
      gateStateLine(
        makeResearchGate({
          waiting: false,
          status: 'approved',
          decidedBy: 'user',
          carriedFrom: 'draft',
        }),
      ),
    ).toBe('approved by you, carried from G4 draft');
    expect(gateStateLine(makeResearchGate({ waiting: false }))).toBe(
      'not waiting for a decision now',
    );
  });

  it('lists only the active rules reaching the gate’s agents; none at G1', () => {
    const rules = [
      rule(1, 'director', 'active'),
      rule(2, 'all', 'active'),
      rule(3, 'scriptwriter', 'active'),
      rule(4, 'curator', 'active'),
      rule(5, 'director', 'proposed'),
    ];
    expect(rulesInEffect(rules, 'research')).toEqual([]);
    expect(rulesInEffect(rules, 'beat_sheet').map((r) => r.id)).toEqual([1, 2]);
    expect(rulesInEffect(rules, 'scenes').map((r) => r.id)).toEqual([2, 3, 4]);
  });

  it('points a finding’s path at an item or its section', () => {
    expect(issueAnchorId('$.openQuestions[5].question')).toBe('item-openQuestions-5');
    expect(issueAnchorId('$.facts[2]')).toBe('item-facts-2');
    expect(issueAnchorId('$.facts')).toBe('item-facts');
    expect(issueAnchorId('$.mechanism.steps[1].text')).toBe('item-mechanism');
    expect(issueAnchorId('$.story.beats[3].intent')).toBe('item-beats-3');
    expect(issueAnchorId('$.story.plantedQuestion')).toBe('item-plantedQuestion');
    expect(issueAnchorId('$.parts[1].beatIds')).toBe('item-parts-1');
    expect(issueAnchorId('$')).toBeNull();
  });

  it('names a finding’s place in words, never by its path', () => {
    expect(findingLabel('$.openQuestions[1].question')).toBe('Open question 2');
    expect(findingLabel('$.facts[6].statement')).toBe('Fact 7');
    expect(findingLabel('$.sources[1]')).toBe('Source 2');
    expect(findingLabel('$.numbers[0].value')).toBe('Number 1');
    expect(findingLabel('$.facts')).toBe('Facts');
    expect(findingLabel('$.mechanism.steps[1].text')).toBe('Mechanism step 2');
    expect(findingLabel('$.meta.title')).toBe('Title');
    expect(findingLabel('$.story.plantedQuestion')).toBe('Planted question');
    expect(findingLabel('$.parts[1].beatIds')).toBe('Part 2');
    expect(findingLabel('$')).toBe('The whole');
    // Beats by id, each list in its own order; by number without ids.
    const beats = {
      beats: ['b1', 'b2', 'b3', 'b4'],
      script: ['b1', 'b2', 'b3', 'b4'],
      scenes: ['b2'],
    };
    expect(findingLabel('$.story.beats[3].intent', beats)).toBe('Beat b4 · intent');
    expect(findingLabel('$.script[1].narration', beats)).toBe('Beat b2 · narration');
    expect(findingLabel('$.scenes[0].events[0].at', beats)).toBe('Beat b2 · board');
    expect(findingLabel('$.story.beats[3]')).toBe('Beat 4');
    expect(subjectBeatIds(null)).toEqual({});
  });

  it('orders the research warnings: angle gaps, disagreements, thin sources, many sources', () => {
    const issue = (code: string) => ({ path: '$', code, message: code });
    const codes = orderedWarnings(
      ['sources_many', 'other', 'source_thin', 'sources_disagree', 'angle_not_covered'].map(issue),
    ).map((i) => i.code);
    expect(codes).toEqual([
      'angle_not_covered',
      'sources_disagree',
      'source_thin',
      'sources_many',
      'other',
    ]);
  });

  it('lists blocking reasons by path, else as the payload’s lines', () => {
    const gate = makeResearchGate();
    expect(blockingReasons(gate)).toEqual(gate.blockingIssues);
    expect(blockingReasons({ blocking: ['b2: hook_retold'], blockingIssues: [] })).toEqual([
      { path: null, code: null, message: 'b2: hook_retold' },
    ]);
  });

  it('sends a note only with text, and a proposal only with a note', () => {
    expect(noteFields('notes', '  ', true)).toEqual({});
    expect(noteFields('notes', ' Fine ', false)).toEqual({ notes: 'Fine' });
    expect(noteFields('feedback', 'More numbers', true)).toEqual({
      feedback: 'More numbers',
      proposeRule: true,
    });
  });

  it('edits the whole subject and says what a decision did', () => {
    const gate = makeResearchGate();
    expect(editableSubject(gate.content!)).toBe((gate.content as { notes: unknown }).notes);
    expect(decisionLine('approve', { status: 'running', step: 'direct' }, null, 'research')).toBe(
      'Approved: the run is running at direct.',
    );
    expect(
      decisionLine(
        'edit',
        { status: 'awaiting_review', step: 'gate_research' },
        { kind: 'step', id: 9, version: 2 },
        'research',
      ),
    ).toBe('Saved your edit as research version 2: the run is awaiting review at gate research.');
  });

  it('says Approve final at G4, and reruns every script or board from there', () => {
    expect(approveLabel('draft')).toBe('Approve final');
    expect(approveLabel('scenes')).toBe('Approve');
    expect(regenerateOptions('draft').map((o) => o.target)).toEqual(['scriptwriter', 'generator']);
  });

  it("splits a final blocker's path off its message and names its beat", () => {
    const [reason] = blockingReasons({
      blocking: ['$.scenes[2].elements[0].props.asset [unknown_asset] Unknown asset "x".'],
      blockingIssues: [],
    });
    expect(reason).toEqual({
      path: '$.scenes[2].elements[0].props.asset',
      code: 'unknown_asset',
      message: 'Unknown asset "x".',
    });
    const beats = { scenes: ['b1', 'b2', 'b3'] };
    expect(beatIdOfPath(reason!.path!, beats)).toBe('b3');
    expect(beatIdOfPath('$.meta.title', beats)).toBeNull();
  });
});

// The simple-review plan, step 2: the button shows only while something blocks the gate.
describe('fix automatically', () => {
  it('offers nothing when nothing blocks', () => {
    expect(fixAction(null)).toBeNull();
  });

  it('names the beats a fix would act on', () => {
    expect(fixAction({ beatIds: ['b2'], reason: null })).toEqual({
      label: 'Fix automatically',
      title: 'Sends what blocks this gate back to the agents that own it, on beat b2.',
      reason: null,
    });
    expect(fixAction({ beatIds: ['b2', 'b5'], reason: null })?.title).toContain('on beats b2, b5.');
  });

  it('carries the reason a fix would do nothing, as the button’s own words', () => {
    const reason = 'All 2 things blocking this gate cannot be fixed automatically.';
    expect(fixAction({ beatIds: [], reason })).toEqual({
      label: 'Fix automatically',
      title: reason,
      reason,
    });
  });

  it('says a fix is under way', () => {
    expect(decisionLine('fix', { status: 'running', step: 'repair' }, null, 'scenes')).toBe(
      'Fixing: the run is running at repair.',
    );
  });
});
