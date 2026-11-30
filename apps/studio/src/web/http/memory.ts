import {
  MemoryRuleDtoSchema,
  MemoryRuleListResponseSchema,
  type MemoryRuleDto,
  type MemoryRuleScope,
  type MemoryRuleStatus,
  type UpdateMemoryRuleRequest,
} from '@explainer-studio/shared';
import { request } from './client.ts';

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
