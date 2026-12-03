import type { LlmCallRole } from '@explainer-studio/shared';
import type { ChatMessage } from '#core/agents/types.ts';

/** Token counts from one response. `out` includes `reasoning` (both are billed as output). */
export interface TokenUsage {
  readonly inCached: number;
  readonly inUncached: number;
  readonly out: number;
  readonly reasoning: number;
}

export interface TransportRequest {
  readonly role: LlmCallRole;
  readonly model: string;
  readonly messages: readonly ChatMessage[];
  readonly signal?: AbortSignal;
  /** Which recorded queue a dry run replays from (`CallJsonRequest.replayKey`); HTTP ignores it. */
  readonly replayKey?: string;
}

export interface TransportResponse {
  /** The answer. Null when the model returned none (e.g. it hit its length limit). */
  readonly content: string | null;
  /** Reasoning ("thinking") text, when the model returns it. Never parsed as the answer. */
  readonly reasoningContent: string | null;
  readonly servedModel: string | null;
  readonly finishReason: string | null;
  readonly usage: TokenUsage;
  /** The usage object as the API sent it, kept in the response file. */
  readonly rawUsage: unknown;
}

/** Sends one chat completion. HTTP (`httpTransport`) or recorded fixtures (`dryRunTransport`). */
export interface LlmTransport {
  send(request: TransportRequest): Promise<TransportResponse>;
}
