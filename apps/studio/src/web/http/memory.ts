import {
  MemoryRuleDtoSchema,
  MemoryRuleListResponseSchema,
  UsageSummarySchema,
  type CreateMemoryRuleRequest,
  type MemoryRuleDto,
  type MemoryRuleScope,
  type MemoryRuleStatus,
  type UpdateMemoryRuleRequest,
  type UsageSummary,
} from '@explainer-studio/shared';
import { postJson, request, requestNoContent } from './client.ts';

/** Style rules, oldest first, optionally of one status or scope. */
export async function listRules(
  query: { status?: MemoryRuleStatus; scope?: MemoryRuleScope } = {},
): Promise<MemoryRuleDto[]> {
  const params = new URLSearchParams(query);
  const search = params.size > 0 ? `?${params.toString()}` : '';
  return (await request(`/memory/rules${search}`, MemoryRuleListResponseSchema)).items;
}

/** Accept, reject, switch on or off, or change a rule's text or scope. */
export function updateRule(id: number, body: UpdateMemoryRuleRequest): Promise<MemoryRuleDto> {
  return request(`/memory/rules/${id}`, MemoryRuleDtoSchema, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/** A rule written by hand: active at once (a 409 past an agent's cap). */
export function addRule(body: CreateMemoryRuleRequest): Promise<MemoryRuleDto> {
  return postJson('/memory/rules', MemoryRuleDtoSchema, body);
}

/** Deletes a rule for good (204). */
export function deleteRule(id: number): Promise<void> {
  return requestNoContent(`/memory/rules/${id}`, { method: 'DELETE' });
}

/** What the last `videos` exported videos used: each video's structure and counts per kind. */
export function getUsage(videos: number): Promise<UsageSummary> {
  return request(`/memory/usage?videos=${videos}`, UsageSummarySchema);
}
