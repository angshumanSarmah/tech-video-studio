import {
  CostEstimateDtoSchema,
  CreateRunResponseSchema,
  LlmCallDetailDtoSchema,
  LlmCallListResponseSchema,
  RunDetailDtoSchema,
  RunDtoSchema,
  RunListResponseSchema,
  type CostEstimateDto,
  type CreateRunRequest,
  type CreateRunResponse,
  type LlmCallDetailDto,
  type LlmCallSummaryDto,
  type RerunRequest,
  type RunDetailDto,
  type RunDto,
  type UpdateRunSettingsRequest,
} from '@explainer-studio/shared';
import { postJson, putJson, request } from './client.ts';

export async function listRuns(): Promise<RunDto[]> {
  return (await request('/runs', RunListResponseSchema)).items;
}

/** Snapshot of one run for its page; `lastEventId` is the SSE cursor that continues from it. */
export function getRun(id: number): Promise<RunDetailDto> {
  return request(`/runs/${id}`, RunDetailDtoSchema);
}

/** Starts a run on a topic that has its sources; warns about earlier topics close to it. */
export function createRun(body: CreateRunRequest): Promise<CreateRunResponse> {
  return postJson('/runs', CreateRunResponseSchema, body);
}

/** What recent videos cost (min, median, max over the last exported ones). */
export function getCostEstimate(): Promise<CostEstimateDto> {
  return request('/runs/estimate', CostEstimateDtoSchema);
}

/** Cancels the run and its parts (a finished run is a 409). */
export function cancelRun(id: number): Promise<RunDto> {
  return postJson(`/runs/${id}/cancel`, RunDtoSchema);
}

/** A failed run goes on from the step it failed at (any other run is a 409). */
export function resumeRun(id: number): Promise<RunDto> {
  return postJson(`/runs/${id}/resume`, RunDtoSchema);
}

/** Sends a run that is not busy back to a step (a refused step is a 409 saying why). */
export function rerunRun(id: number, body: RerunRequest): Promise<RunDto> {
  return postJson(`/runs/${id}/rerun`, RunDtoSchema, body);
}

/**
 * Changes the named settings of a run waiting at a gate or paused; raising a paused video's cap
 * above its spend resumes it.
 */
export function updateRunSettings(
  id: number,
  settings: UpdateRunSettingsRequest['settings'],
): Promise<RunDto> {
  return putJson(`/runs/${id}/settings`, RunDtoSchema, { settings });
}

/** The run's LLM calls, in the order they were made, each with the job it was made in. */
export async function listRunLlmCalls(id: number): Promise<LlmCallSummaryDto[]> {
  return (await request(`/runs/${id}/llm-calls`, LlmCallListResponseSchema)).items;
}

/** One call with its messages and response. */
export function getLlmCall(id: number): Promise<LlmCallDetailDto> {
  return request(`/llm-calls/${id}`, LlmCallDetailDtoSchema);
}
