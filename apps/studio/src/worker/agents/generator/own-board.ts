import type { BeatScene, VideoSpec } from '@explainer-studio/shared';
import type { OutputIssue } from '#core/agents/types.ts';
import type { GeneratorCheckDeps, ScenePlacement } from './check.ts';
import { splitBoard } from './split-board.ts';

/**
 * A board code split onto a board of its own (`splitBoard`: the plan says the beat continues the
 * board before, its drawn board starts one) stays there when it is drawn again (reliability-2
 * fix A). The Generator sees the beat as the plan has it (continuing, the same prompt that made
 * the board), and code moves each answer onto a board of its own again, carrying the inherited
 * elements it uses, and checks it there. Without this a redraw rejoined the crowded board and
 * failed on room, as run 3's b6 did. Pure.
 */

/** Beat `index`'s board when code split it onto its own board, else undefined. */
export function splitBoardOf(
  spec: VideoSpec,
  scenes: readonly (BeatScene | undefined)[],
  index: number,
): BeatScene | undefined {
  const scene = scenes[index];
  const planned = spec.story.beats[index]?.continuesPrevious ?? false;
  return planned && scene?.continuesPrevious === false ? scene : undefined;
}

/**
 * The check's placement for a beat that stays on its own board: its answer split as the
 * generate job split it, or as the plan has it when it cannot be (`splitBoard` refuses).
 */
export function ownBoardPlacement(deps: GeneratorCheckDeps): ScenePlacement {
  return (scene) => {
    const split = splitBoard(deps.spec, deps.scenes, deps.beatIndex, scene);
    if (!split) return undefined;
    return {
      scene: split.scene,
      answerIssue: (issue) => answerIssue(issue, split.carried),
    };
  };
}

/**
 * An issue on the split board as one on the answer: a split board's elements are the carried
 * ones, then the answer's own; its events the carried elements' entrance (when any), then the
 * answer's. An issue on what was carried names it instead of a path the answer does not have.
 */
export function answerIssue(issue: OutputIssue, carried: readonly string[]): OutputIssue {
  const n = carried.length;
  const shifts = { elements: n, events: n > 0 ? 1 : 0 };
  const match = /^\$\.(elements|events)\[(\d+)\](.*)$/.exec(issue.path);
  if (!match) return issue;
  const list = match[1] as keyof typeof shifts;
  const k = Number(match[2]) - shifts[list];
  if (k >= 0) return { ...issue, path: `$.${list}[${k}]${match[3]}` };
  const what =
    list === 'elements'
      ? `the element "${carried[Number(match[2])]}"`
      : 'the entrance of the elements';
  return {
    ...issue,
    path: '$',
    message: `On ${what} carried from the board this beat continues: ${issue.message}`,
  };
}
