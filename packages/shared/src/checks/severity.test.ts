import { describe, expect, it } from 'vitest';
import { DIRECTOR_PROBLEM_CODES } from '../director/checks.ts';
import { RESEARCH_ISSUE_CODES } from '../research/checks.ts';
import { RESEARCH_GATE_CODES, researchGateFindings } from '../research/gate.ts';
import { SCRIPT_PROBLEM_CODES } from '../script/context.ts';
import { SPEC_ERROR_CODES, SPEC_WARNING_CODES } from '../spec/integrity/issue.ts';
import {
  ADVISORY_CHECK_CODES,
  CHECK_RATINGS,
  LEVEL_CHECK_CODES,
  PLAN_ACCURACY_CODES,
  PLAN_RULE_CODES,
  REPAIRED_ADVISORY_CHECK_CODES,
  SETTING_RATED_CHECK_CODES,
  VALIDITY_CHECK_CODES,
  gateSeverity,
  laterGateSeverity,
  repairsOn,
} from './severity.ts';
import {
  ADVISORY_ROUND_1_REPAIRS,
  advisoryRepairFields,
  repairsCodeWhenAdvisory,
} from '../curator/repair.ts';

describe('CHECK_RATINGS', () => {
  it('rates every research, plan, script and spec warning code (but the setting-rated one)', () => {
    const codes = [
      ...RESEARCH_ISSUE_CODES,
      ...RESEARCH_GATE_CODES,
      ...DIRECTOR_PROBLEM_CODES,
      ...SCRIPT_PROBLEM_CODES,
      ...SPEC_WARNING_CODES,
    ].filter((code) => !(SETTING_RATED_CHECK_CODES as readonly string[]).includes(code));
    expect(codes.filter((code) => !(code in CHECK_RATINGS))).toEqual([]);
  });

  it('never rates a code advisory that is also a validation error (errors always block)', () => {
    const advisory = SPEC_ERROR_CODES.filter(
      (code) => gateSeverity(code, 'expert') === 'advisory' || !repairsOn(code),
    );
    expect(advisory).toEqual([]);
  });

  it('lists each code in one list only, and none with a level rating', () => {
    const listed = [
      ...VALIDITY_CHECK_CODES,
      ...REPAIRED_ADVISORY_CHECK_CODES,
      ...ADVISORY_CHECK_CODES,
    ];
    expect(new Set(listed).size).toBe(listed.length);
    expect(listed.filter((code) => code in LEVEL_CHECK_CODES)).toEqual([]);
  });

  it('repairs and blocks every validity code, at every gate, whoever owns it', () => {
    for (const code of VALIDITY_CHECK_CODES) {
      expect(repairsOn(code)).toBe(true);
      expect(gateSeverity(code, 'expert')).toBe('blocking');
      expect(laterGateSeverity(code, 'expert', 'director')).toBe('blocking');
    }
  });

  it('repairs on every Generator code that was hard before the table, as the Curator rated it', () => {
    for (const code of REPAIRED_ADVISORY_CHECK_CODES) {
      expect(repairsOn(code)).toBe(true);
      expect(laterGateSeverity(code, 'beginner', 'generator')).toBe('advisory');
    }
    expect(repairsOn('static_beats')).toBe(true);
    expect(repairsOn('unknown_asset')).toBe(false);
  });

  it('keeps key_element_too_small and subtitle_word_too_wide out of repairs, advisory', () => {
    for (const code of ['key_element_too_small', 'subtitle_word_too_wide']) {
      expect(CHECK_RATINGS[code]).toEqual({ repair: false, gate: 'advisory' });
    }
  });

  it('repairs zoom_continues_board and blocks it at G2 (a plan rule: advisory later)', () => {
    expect(CHECK_RATINGS.zoom_continues_board).toEqual({ repair: true, gate: 'blocking' });
    expect(laterGateSeverity('zoom_continues_board', 'beginner', 'director')).toBe('advisory');
  });

  it('blocks every plan rule at G2 but the judgement calls and off_angle, which is repaired', () => {
    const advisory = DIRECTOR_PROBLEM_CODES.filter(
      (code) => gateSeverity(code, 'beginner') === 'advisory',
    );
    expect(advisory.sort()).toEqual(['ending_term_not_introduced', 'hook_repeated', 'off_angle']);
    expect(repairsOn('off_angle')).toBe(true);
    expect(repairsOn('hook_repeated')).toBe(false);
    // The ending card's unintroduced terms are a guardrail: nobody is asked to fix one.
    expect(repairsOn('ending_term_not_introduced')).toBe(false);
    expect(repairsCodeWhenAdvisory('ending_term_not_introduced')).toBe(false);
  });

  it('rates plan rules advisory at G3 and G4 (decided at G2), on the plan only', () => {
    for (const code of PLAN_RULE_CODES) {
      expect(laterGateSeverity(code, 'beginner', 'director')).toBe('advisory');
    }
    expect(laterGateSeverity('layout_mode_not_allowed', 'beginner', 'generator')).toBe('advisory');
    expect(laterGateSeverity('source_label_bare', 'beginner', 'scriptwriter')).toBe('blocking');
    expect(laterGateSeverity('text_truncated', 'beginner', 'director')).toBe('blocking');
  });

  it("keeps the plan's accuracy and originality codes blocking at G3 and G4, whoever wrote it", () => {
    expect(PLAN_ACCURACY_CODES.filter((code) => PLAN_RULE_CODES.includes(code))).toEqual([]);
    for (const code of PLAN_ACCURACY_CODES) {
      for (const owner of ['director', 'scriptwriter', 'generator'] as const) {
        expect(laterGateSeverity(code, 'expert', owner)).toBe('blocking');
      }
    }
  });

  it('keeps the script rules blocking at G3 and G4 but the judgement calls', () => {
    const advisory = SCRIPT_PROBLEM_CODES.filter(
      (code) => laterGateSeverity(code, 'beginner', 'scriptwriter') === 'advisory',
    );
    expect(advisory.sort()).toEqual([
      'narration_describes_visuals',
      'tag_not_spoken',
      'topic_term_unclear',
    ]);
    for (const code of advisory) expect(repairsOn(code)).toBe(false);
  });

  it('repairs the advisory round-1 codes once, without changing what they weigh', () => {
    for (const code of Object.keys(ADVISORY_ROUND_1_REPAIRS)) {
      expect(repairsCodeWhenAdvisory(code)).toBe(true);
      // Advisory wherever it is read, and never the agent's own repair: the Curator asks once.
      expect(repairsOn(code)).toBe(false);
      expect(gateSeverity(code, 'beginner')).toBe('advisory');
      expect(laterGateSeverity(code, 'beginner', 'scriptwriter')).toBe('advisory');
      expect(advisoryRepairFields(code)?.length).toBeGreaterThan(0);
    }
    expect(repairsCodeWhenAdvisory('narration_describes_visuals')).toBe(false);
  });

  it('rates by level where clarity is at stake, and repairs and blocks an unknown code', () => {
    expect(gateSeverity('term_shown_late', 'beginner')).toBe('blocking');
    expect(gateSeverity('term_shown_late', 'expert')).toBe('advisory');
    expect(gateSeverity('not_a_code', 'expert')).toBe('blocking');
    expect(repairsOn('not_a_code')).toBe(true);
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
    for (const f of blocking) expect(gateSeverity(f.code, 'beginner')).toBe('blocking');
    for (const f of warnings) expect(gateSeverity(f.code, 'beginner')).toBe('advisory');
  });
});
