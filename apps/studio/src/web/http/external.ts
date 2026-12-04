import {
  PromptPackDtoSchema,
  RunDtoSchema,
  StageAnswerCheckDtoSchema,
  type ExternalStage,
  type ImportStageAnswerRequest,
  type PromptPackDto,
  type RunDto,
  type StageAnswerCheckDto,
  type StageModeRequest,
} from '@explainer-studio/shared';
import { postJson, request } from './client.ts';

/**
 * External stages (P1C.14 / P1D.11): the prompt pack of the stage a run waits at, frozen on the
 * first read (the same pack after, until rebuilt), a chat model's answer checked or imported, and
 * the stage switched between the in-app agent and an external chat. A run not waiting for that
 * stage is a 409.
 */

const stagePath = (runId: number, stage: ExternalStage) => `/runs/${runId}/stages/${stage}`;

export function getPromptPack(runId: number, stage: ExternalStage): Promise<PromptPackDto> {
  return request(`${stagePath(runId, stage)}/prompt-pack`, PromptPackDtoSchema);
}

/** A new pack from the run as it is now; the old one's answers are refused after. */
export function rebuildPromptPack(runId: number, stage: ExternalStage): Promise<PromptPackDto> {
  return postJson(`${stagePath(runId, stage)}/prompt-pack/rebuild`, PromptPackDtoSchema);
}

/** A pasted answer checked (`checkOnly`) or imported; a failed answer is a 200 with its issues. */
export function importStageAnswer(
  runId: number,
  stage: ExternalStage,
  body: ImportStageAnswerRequest,
): Promise<StageAnswerCheckDto> {
  return postJson(`${stagePath(runId, stage)}/import`, StageAnswerCheckDtoSchema, body);
}

/** The stage the run is at, answered in-app or externally, for this step only. */
export function setStageMode(
  runId: number,
  stage: ExternalStage,
  body: StageModeRequest,
): Promise<RunDto> {
  return postJson(`${stagePath(runId, stage)}/mode`, RunDtoSchema, body);
}
