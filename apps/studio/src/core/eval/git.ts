import { execFileSync } from 'node:child_process';

/**
 * The code a batch runs on: the commit, and whether tracked files differ from it. A batch
 * measures one version of the pipeline, so it starts only on a clean tree and stops if HEAD
 * moves under it. Untracked files are ignored (scratch notes, local data).
 */

export interface GitState {
  readonly head: string;
  /** Modified or staged tracked files (`git status` paths). */
  readonly dirty: readonly string[];
}

export function gitState(workspaceRoot: string): GitState {
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: workspaceRoot, encoding: 'utf8' });
  return {
    head: git('rev-parse', 'HEAD').trim(),
    dirty: dirtyTrackedFiles(git('status', '--porcelain', '--untracked-files=no')),
  };
}

/** Pure: the paths `git status --porcelain` lists, untracked (`??`) and ignored (`!!`) left out. */
export function dirtyTrackedFiles(porcelain: string): string[] {
  return porcelain
    .split('\n')
    .filter((line) => line.length > 3 && !line.startsWith('??') && !line.startsWith('!!'))
    .map((line) => line.slice(3).trim());
}
