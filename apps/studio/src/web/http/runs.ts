import {
  CostEstimateDtoSchema,
  CreateRunResponseSchema,
  RunDetailDtoSchema,
  RunListResponseSchema,
  type CostEstimateDto,
  type CreateRunRequest,
  type CreateRunResponse,
  type RunDetailDto,
  type RunDto,
} from '@explainer-studio/shared';
import { postJson, request } from './client.ts';

export async function listRuns(): Promise<RunDto[]> {
  return (await request('/runs', RunListResponseSchema)).items;
}

/** Snapshot of one run; `lastEventId` is the SSE cursor that continues from it. */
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
