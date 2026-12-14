import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  LLM_CALL_ROLES,
  LlmCallRoleSchema,
  ScriptwriterOutputSchema,
  type LlmCallRole,
} from '@explainer-studio/shared';
import { z } from 'zod';
import { RawUsageSchema, parseUsage } from './usage.ts';
import type { LlmTransport, TransportRequest } from './types.ts';

/** One recorded response. `usage` is in the API's raw form, so cost maths runs as for real calls. */
export const DryRunResponseSchema = z.strictObject({
  content: z.string().nullable(),
  reasoningContent: z.string().nullable().default(null),
  servedModel: z.string().default('dry-run'),
  finishReason: z.string().default('stop'),
  usage: RawUsageSchema.nullable().default(null),
});
export type DryRunResponse = z.input<typeof DryRunResponseSchema>;

/**
 * One role's recorded answers: in call order, or one queue per replay key (the Generator's beat
 * ids, `{ [beatId]: DryRunResponse[] }`), so calls made in parallel replay deterministically.
 */
export type DryRunRecording =
  readonly DryRunResponse[] | Readonly<Record<string, readonly DryRunResponse[]>>;

export const DryRunRecordingSchema = z.union([
  z.array(DryRunResponseSchema),
  z.record(z.string(), z.array(DryRunResponseSchema)),
]);

/** Recorded answers per role. */
export type DryRunFixtures = Partial<Record<LlmCallRole, DryRunRecording>>;

export class DryRunExhaustedError extends Error {
  override readonly name = 'DryRunExhaustedError';
}

type Parsed = z.output<typeof DryRunResponseSchema>;

/**
 * Replays recorded responses instead of calling the API: each call for a role takes that role's
 * next response (from its replay key's queue when the role is recorded per key), and running
 * out throws. Calls are still logged and costed by the client.
 */
export function dryRunTransport(fixtures: DryRunFixtures): LlmTransport {
  const queues = new Map<string, Parsed[]>();
  const keyed = new Set<LlmCallRole>();
  for (const role of LLM_CALL_ROLES) {
    const recording = fixtures[role] ?? [];
    if (isOrdered(recording)) {
      queues.set(
        role,
        recording.map((r) => DryRunResponseSchema.parse(r)),
      );
      continue;
    }
    keyed.add(role);
    for (const [key, list] of Object.entries(recording)) {
      queues.set(
        queueName(role, key),
        list.map((r) => DryRunResponseSchema.parse(r)),
      );
    }
  }
  return {
    send(request) {
      if (request.signal?.aborted) return Promise.reject(request.signal.reason as Error);
      const { role, replayKey } = request;
      if (keyed.has(role) && replayKey === undefined) {
        return Promise.reject(
          new DryRunExhaustedError(`${role} is recorded per key, but the call has no replayKey`),
        );
      }
      const queue = keyed.has(role) ? queueName(role, replayKey ?? '') : role;
      const list = queues.get(queue);
      const revision = role === 'scriptwriter' ? reviseAnswer(request, list ?? []) : null;
      const next = revision ? DryRunResponseSchema.parse(revision) : list?.shift();
      if (!next) {
        const where = keyed.has(role) ? ` for "${replayKey}"` : '';
        return Promise.reject(
          new DryRunExhaustedError(`No recorded ${role} response left${where} (dry run)`),
        );
      }
      return Promise.resolve({
        content: next.content,
        reasoningContent: next.reasoningContent,
        servedModel: next.servedModel,
        finishReason: next.finishReason,
        usage: parseUsage(next.usage),
        rawUsage: next.usage,
      });
    },
  };
}

/**
 * The answer to one Scriptwriter revise call (a Curator repair, `repairBeats`): the queued one for
 * *its* beat, taken out of `queue`, else the beat exactly as the call's own prompt says it stands
 * ("nothing to change here"). Null when the call is not a revise call (the script job's own),
 * which replays in order like every other role.
 *
 * A revise call is the one call whose number and order follow the checks rather than the
 * pipeline's shape, so a recording cannot enumerate them: the advisory `tag_not_spoken` (the
 * simpler-beginner plan, step e) asks the Scriptwriter about every beat whose tag its narration
 * never says, before whatever a recorded round asked for. Matching each answer to its beat keeps
 * a recording's answers on their own beats, and a no-op answer for the rest leaves those beats
 * `kept`, which is what the Scriptwriter does when it judges a tag right as it is. The acceptance
 * `Harness`, which keeps its own queues across drains, calls this too.
 */
export function reviseAnswer(
  request: TransportRequest,
  queue: DryRunResponse[],
): DryRunResponse | null {
  const user = request.messages.find((m) => m.role === 'user')?.content ?? '';
  const beatId = /^## REVISE beat (.+)$/m.exec(user)?.[1];
  if (!beatId) return null;
  const mine = queue.findIndex((r) => revisedBeatId(r) === beatId);
  if (mine >= 0) return queue.splice(mine, 1)[0]!;
  const script = /^## CURRENT SCRIPT\n([\s\S]*?)\n\n## /m.exec(user)?.[1];
  const parsed = script ? ScriptwriterOutputSchema.safeParse(JSON.parse(script)) : undefined;
  const beat = parsed?.success ? parsed.data.script.find((b) => b.beatId === beatId) : undefined;
  if (!beat) return null;
  return { content: JSON.stringify({ script: [beat] }), servedModel: 'quiet-revision' };
}

/** The beat a recorded one-beat answer revises; null when it is not one. */
function revisedBeatId(response: DryRunResponse): string | null {
  const parsed = ScriptwriterOutputSchema.safeParse(JSON.parse(response.content ?? 'null'));
  const beats = parsed.success ? parsed.data.script : [];
  return beats.length === 1 ? (beats[0]?.beatId ?? null) : null;
}

function isOrdered(recording: DryRunRecording): recording is readonly DryRunResponse[] {
  return Array.isArray(recording);
}

const queueName = (role: LlmCallRole, key: string) => `${role}\u0000${key}`;

/**
 * Loads `<dir>/<role>.json` files, each recorded answers in call order or per replay key. Other
 * files are ignored.
 */
export function loadDryRunFixtures(dir: string): DryRunFixtures {
  const fixtures: DryRunFixtures = {};
  for (const file of readdirSync(dir)) {
    const role = LlmCallRoleSchema.safeParse(file.replace(/\.json$/, ''));
    if (!file.endsWith('.json') || !role.success) continue;
    const json: unknown = JSON.parse(readFileSync(join(dir, file), 'utf8'));
    fixtures[role.data] = DryRunRecordingSchema.parse(json);
  }
  return fixtures;
}

/** One role's recording in `dir`, which must be in call order (every role but the Generator's). */
export function recordedInOrder(dir: string, role: LlmCallRole): readonly DryRunResponse[] {
  const recording = loadDryRunFixtures(dir)[role];
  if (!recording) throw new Error(`No ${role}.json in ${dir}`);
  if (!isOrdered(recording)) throw new Error(`${role}.json in ${dir} is recorded per key`);
  return recording;
}
