import { describe, expect, it } from 'vitest';
import { DIRECTOR_PROBLEM_CODES } from '../director/checks.ts';
import { RESEARCH_ISSUE_CODES } from '../research/checks.ts';
import { RESEARCH_GATE_CODES, researchGateFindings } from '../research/gate.ts';
import { SCRIPT_PROBLEM_CODES } from '../script/context.ts';
import { SPEC_ERROR_CODES, SPEC_WARNING_CODES } from '../spec/integrity/issue.ts';
import {
  ADVISORY_CHECK_CODES,
  CHECK_SEVERITY,
  LEVEL_CHECK_CODES,
  SETTING_RATED_CHECK_CODES,
  checkSeverity,
} from './severity.ts';

describe('CHECK_SEVERITY', () => {
  it('rates every research, plan, script and spec warning code (but the setting-rated one)', () => {
    const codes = [
      ...RESEARCH_ISSUE_CODES,
      ...RESEARCH_GATE_CODES,
      ...DIRECTOR_PROBLEM_CODES,
      ...SCRIPT_PROBLEM_CODES,
      ...SPEC_WARNING_CODES,
    ].filter((code) => !(SETTING_RATED_CHECK_CODES as readonly string[]).includes(code));
    expect(codes.filter((code) => !(code in CHECK_SEVERITY))).toEqual([]);
  });

  it('never rates a code advisory that is also a validation error (errors always block)', () => {
    const advisory = SPEC_ERROR_CODES.filter(
      (code) => checkSeverity(code, 'expert') === 'advisory',
    );
    expect(advisory).toEqual([]);
  });

  it('lists each advisory code once, and none with a level rating', () => {
    expect(new Set(ADVISORY_CHECK_CODES).size).toBe(ADVISORY_CHECK_CODES.length);
    expect(ADVISORY_CHECK_CODES.filter((code) => code in LEVEL_CHECK_CODES)).toEqual([]);
  });

  it('blocks every plan and script rule but the judgement calls', () => {
    const advisory = [...DIRECTOR_PROBLEM_CODES, ...SCRIPT_PROBLEM_CODES].filter(
      (code) => checkSeverity(code, 'beginner') === 'advisory',
    );
    expect(advisory.sort()).toEqual([
      'hook_repeated',
      'narration_describes_visuals',
      'topic_term_unclear',
    ]);
    expect(checkSeverity('off_angle', 'expert')).toBe('blocking');
  });

  it('rates by level where clarity is at stake, and blocks an unknown code', () => {
    expect(checkSeverity('term_shown_late', 'beginner')).toBe('blocking');
    expect(checkSeverity('term_shown_late', 'expert')).toBe('advisory');
    expect(checkSeverity('key_element_too_small', 'beginner')).toBe('advisory');
    expect(checkSeverity('not_a_code', 'expert')).toBe('blocking');
  });

  it("agrees with the research gate's split", () => {
    const { blocking, warnings } = researchGateFindings(
      {
        mechanism: { summary: 's', sourceChunkIds: [], steps: [] },
        plainSummary: 'p',
        analogies: [],
        glossary: [],
        facts: [],
        numbers: [],
        tradeOffs: [],
        rejectedAlternatives: [],
        misconceptions: [],
        failureModes: [],
        hooks: [],
        openQuestions: [],
      },
      [],
      { disagreementBlocks: 'none' },
    );
    expect(blocking.length).toBeGreaterThan(0);
    for (const f of blocking) expect(checkSeverity(f.code, 'beginner')).toBe('blocking');
    for (const f of warnings) expect(checkSeverity(f.code, 'beginner')).toBe('advisory');
  });
});
