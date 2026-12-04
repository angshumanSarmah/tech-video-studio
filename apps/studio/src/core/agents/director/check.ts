import { DirectorPlanSchema, isAdvisoryCode } from '@explainer-studio/shared';
import { planIssues, type PlanCheckDeps } from '#core/checks/plan.ts';
import type { OutputIssue } from '../types.ts';

export type DirectorCheckDeps = PlanCheckDeps;

/**
 * Everything the Director's answer must pass beyond its schema, as one `callJson` check
 * (`planIssues`, which the beat-sheet gate runs on a user's edit too). Advisory issues (the one
 * severity table, `checkSeverity`) are soft: listed in a repair turn, never the reason for one.
 */
export function directorCheck(deps: DirectorCheckDeps): (value: unknown) => OutputIssue[] {
  return (value) => {
    const parsed = DirectorPlanSchema.safeParse(value);
    if (!parsed.success) return [];
    const level = deps.video.explanationLevel;
    return planIssues(parsed.data, deps).map((issue) =>
      isAdvisoryCode(issue.code, level) ? { ...issue, soft: true } : issue,
    );
  };
}
