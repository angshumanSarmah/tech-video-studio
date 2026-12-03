import {
  BacklogGroupDtoSchema,
  BacklogListResponseSchema,
  type BacklogGroupDto,
  type BacklogListResponse,
  type BacklogStatus,
} from '@explainer-studio/shared';
import { request } from './client.ts';

/** The backlog's groups, ranked, optionally of one status, with the counts per status. */
export function listBacklog(status?: BacklogStatus): Promise<BacklogListResponse> {
  return request(`/backlog${status ? `?status=${status}` : ''}`, BacklogListResponseSchema);
}

/** Sets a status on the request's whole group. */
export function setBacklogStatus(id: number, status: BacklogStatus): Promise<BacklogGroupDto> {
  return request(`/backlog/${id}`, BacklogGroupDtoSchema, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ status }),
  });
}
