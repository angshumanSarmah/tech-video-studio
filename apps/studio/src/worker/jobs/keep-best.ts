import {
  validateRenderableVideoSpec,
  type Claim,
  type CodeIssue,
  type CuratorIssue,
  type LogLevel,
  type RenderableVideoSpec,
} from '@explainer-studio/shared';
import { readDataJson } from '#core/data-files.ts';
import type { Db } from '#core/db/client.ts';
import { getSpecVersion } from '#core/db/repositories/spec-versions.ts';
import { blockingPerBeat, crossBeatBlame } from '../agents/curator/loop.ts';
import { restoreBeats, type RepairDeps } from '../repair/repair-beats.ts';

/**
 * Where the Curator's loop stands: the current version, its code issues (with the claim audit's
 * `claim_drops_condition`), the review's issues and the claim audit standing on it (a scoped
 * round's new claims over the ones it carried).
 */
export interface Standing {
  readonly spec: RenderableVideoSpec;
  readonly specVersionId: number;
  readonly version: number;
  readonly code: CodeIssue[];
  readonly issues: CuratorIssue[];
  readonly claims: Claim[];
}

export interface KeepBestArgs {
  readonly runId: number;
  /** Where the loop stood before the round. */
  readonly before: Standing;
  /** The repaired version, its code issues and the merged review. */
  readonly after: Standing;
  /** Beats the round changed (script revised or board not kept). */
  readonly changed: ReadonlySet<string>;
  /** The code checks on a spec, with the claim audit's findings. */
  readonly findings: (spec: RenderableVideoSpec, claims: readonly Claim[]) => CodeIssue[];
  /** The script checks on a spec (`curatorScriptProblems`): who caused a cross-beat finding. */
  readonly scriptCheck: (spec: RenderableVideoSpec) => readonly { path: string; code: string }[];
  readonly signal: AbortSignal;
  readonly log: (level: LogLevel, message: string) => void;
}

/**
 * Keep-best after a repair round: a changed beat that came out with more blocking issues than it
 * had is put back, alone (`restoreBeats`), and keeps its earlier issues and claims; the other
 * beats keep the round's fixes. A new cross-beat script finding counts on the revised beat that
 * caused it (`crossBeatBlame`), not the beat it stands on (reliability-2 fix C).
 */
export async function keepBest(
  deps: RepairDeps,
  args: KeepBestArgs,
): Promise<{ standing: Standing; restored: string[] }> {
  const { before, after } = args;
  const worse = worseBeats(args);
  if (worse.length === 0) return { standing: after, restored: [] };
  const restored = await restoreBeats(deps, {
    runId: args.runId,
    current: after.spec,
    best: before.spec,
    beatIds: worse,
    signal: args.signal,
  });
  args.log('warn', `Beats ${restored.beatIds.join(', ')} came out worse: put back as they were.`);
  const spec = loadSpec(deps, restored.specVersionId);
  const back = new Set(restored.beatIds);
  const claims = [
    ...after.claims.filter((c) => !back.has(c.beatId)),
    ...before.claims.filter((c) => back.has(c.beatId)),
  ];
  return {
    standing: {
      spec,
      specVersionId: restored.specVersionId,
      version: restored.version,
      code: args.findings(spec, claims),
      claims,
      issues: [
        ...after.issues.filter((i) => !back.has(i.beatId)),
        ...before.issues.filter((i) => back.has(i.beatId)),
      ],
    },
    restored: restored.beatIds,
  };
}

/** Changed beats with more blocking issues after the round than before, blame applied. */
export function worseBeats(
  args: Pick<KeepBestArgs, 'before' | 'after' | 'changed' | 'scriptCheck'>,
): string[] {
  const { before, after } = args;
  const blame = crossBeatBlame({
    before: before.spec,
    after: after.spec,
    had: before.code,
    code: after.code,
    check: args.scriptCheck,
  });
  const was = blockingPerBeat(before.spec, before.code, before.issues);
  const is = blockingPerBeat(after.spec, after.code, after.issues, blame);
  return [...args.changed].filter((id) => (is.get(id) ?? 0) > (was.get(id) ?? 0));
}

/** A saved spec version, renderable. */
export function loadSpec(
  deps: { readonly db: Db; readonly dataDir: string },
  id: number,
): RenderableVideoSpec {
  const version = getSpecVersion(deps.db, id);
  if (!version) throw new Error(`Spec version ${id} does not exist.`);
  const result = validateRenderableVideoSpec(readDataJson(deps.dataDir, version.jsonPath));
  if (!result.ok) throw new Error(`Spec v${version.version} is not renderable.`);
  return result.spec;
}
