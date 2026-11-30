import {
  GateDecisionResponseSchema,
  GateDtoSchema,
  type GateDecisionRequest,
  type GateDecisionResponse,
  type GateDto,
  type GateId,
} from '@explainer-studio/shared';
import { postJson, request } from './client.ts';

/** A gate's review payload: its subject and content, checks, what blocks it, the run's cost. */
export function getGate(runId: number, gate: GateId): Promise<GateDto> {
  return request(`/runs/${runId}/gates/${gate}`, GateDtoSchema);
}

/**
 * A decision at a gate the run waits at. A stale subject or a gate the run left is a 409; an
 * edit that fails its schema is a 400 whose `issues` list each problem by path.
 */
export function decideGate(
  runId: number,
  gate: GateId,
  body: GateDecisionRequest,
): Promise<GateDecisionResponse> {
  return postJson(`/runs/${runId}/gates/${gate}`, GateDecisionResponseSchema, body);
}
