import { createHash } from 'node:crypto';
import { EXTERNAL_STAGES, type ExternalStage } from '@explainer-studio/shared';
import type { BuiltPrompt, ChatMessage } from './types.ts';

/**
 * A prompt pack (P1C.14): a stage's prompt as one plain-text block a person pastes into an
 * external chat model. The body is the exact messages the in-app agent would send (system, then
 * user: the same rules, output JSON Schema, catalogue and inputs), each under a marker line, and
 * the closing instruction; a short header above it names the run, stage, prompt version and step,
 * and the body's sha and size. Pure: the same prompt always renders the same text and sha.
 */

/** The pack's last line (design doc P1C.14). */
export const PACK_END_LINE = 'Return only JSON matching the schema.';
/** Above this many body characters, attach the pack as a file rather than paste it. */
export const PACK_ATTACH_ABOVE_CHARS = 100_000;
/** Characters per token for the size estimate (the catalogue's measure, JSON-heavy text). */
export const PACK_CHARS_PER_TOKEN = 3.5;

const SYSTEM_MARK = '===== SYSTEM =====';
const USER_MARK = '===== USER =====';
const USER_SPLIT = `\n\n${USER_MARK}\n`;
const BODY_END = `\n\n${PACK_END_LINE}\n`;

export interface PackIdentity {
  readonly runId: number;
  readonly stage: ExternalStage;
  readonly stepId: number;
}

export interface PackSize {
  /** The body's sha256, first 12 hex characters: what the header names and imports check. */
  readonly sha: string;
  /** Characters of the body (what the chat model reads). */
  readonly chars: number;
  readonly estTokens: number;
  /** Too long to paste comfortably: attach the file instead. */
  readonly attach: boolean;
}

export interface RenderedPack extends PackSize {
  readonly text: string;
}

export function renderPromptPack(prompt: BuiltPrompt, id: PackIdentity): RenderedPack {
  const [system, user] = systemAndUser(prompt.messages);
  const body = `${SYSTEM_MARK}\n${system}${USER_SPLIT}${user}${BODY_END}`;
  const size = packSize(body);
  return { ...size, text: `${packHeader(prompt, id, size)}\n\n${body}` };
}

/** The messages a pack carries, read back from its text. Throws on text that is not a pack. */
export function packMessages(text: string): [ChatMessage, ChatMessage] {
  const body = packBody(text);
  const inner = body.slice(SYSTEM_MARK.length + 1, body.length - BODY_END.length);
  const split = inner.indexOf(USER_SPLIT);
  if (split < 0) throw new Error(`A prompt pack has a "${USER_MARK}" line.`);
  return [
    { role: 'system', content: inner.slice(0, split) },
    { role: 'user', content: inner.slice(split + USER_SPLIT.length) },
  ];
}

/** What a pack's header names: its run, stage, prompt version and step. */
export interface PackHeader extends PackIdentity {
  readonly promptVersion: string;
}

const HEADER_LINE = /^EXPLAINER STUDIO PROMPT PACK · run (\d+) · (\w+) · (\S+) · step (\d+)$/;

/** The identity a pack's first line names. Throws on text that is not a pack. */
export function readPackHeader(text: string): PackHeader {
  const match = HEADER_LINE.exec(text.slice(0, text.indexOf('\n')));
  const stage = EXTERNAL_STAGES.find((s) => s === match?.[2]);
  if (!match || !stage) throw new Error('A prompt pack starts with its header line.');
  return {
    runId: Number(match[1]),
    stage,
    promptVersion: match[3]!,
    stepId: Number(match[4]),
  };
}

/** A pack's sha and size, recomputed from its body. */
export function describePack(text: string): PackSize {
  return packSize(packBody(text));
}

function systemAndUser(messages: readonly ChatMessage[]): [string, string] {
  const [system, user, ...rest] = messages;
  if (system?.role !== 'system' || user?.role !== 'user' || rest.length > 0) {
    throw new Error('A prompt pack holds exactly a system message and a user message.');
  }
  return [system.content, user.content];
}

function packBody(text: string): string {
  const start = text.indexOf(`\n${SYSTEM_MARK}\n`);
  if (start < 0) throw new Error(`A prompt pack has a "${SYSTEM_MARK}" line.`);
  const body = text.slice(start + 1);
  if (!body.endsWith(BODY_END)) throw new Error(`A prompt pack ends with "${PACK_END_LINE}".`);
  return body;
}

function packSize(body: string): PackSize {
  const chars = body.length;
  return {
    sha: createHash('sha256').update(body).digest('hex').slice(0, 12),
    chars,
    estTokens: Math.ceil(chars / PACK_CHARS_PER_TOKEN),
    attach: chars > PACK_ATTACH_ABOVE_CHARS,
  };
}

function packHeader(prompt: BuiltPrompt, id: PackIdentity, size: PackSize): string {
  const count = (n: number) => n.toLocaleString('en-US');
  return [
    `EXPLAINER STUDIO PROMPT PACK · run ${id.runId} · ${id.stage} · ${prompt.versions.role} · ` +
      `step ${id.stepId}`,
    `sha ${size.sha} · ${count(size.chars)} characters · about ${count(size.estTokens)} tokens`,
    `Send everything from the "${SYSTEM_MARK}" line to the end as one message in a new chat` +
      `${size.attach ? ' (attach this file: it is long to paste)' : ''}, then paste the ` +
      `model's JSON answer back into the studio.`,
  ].join('\n');
}
