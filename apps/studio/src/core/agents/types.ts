/**
 * What a prompt is and what is wrong with an answer: shared by the worker's LLM client and by
 * anything else that builds a prompt or checks an answer to one.
 */

export interface ChatMessage {
  readonly role: 'system' | 'user' | 'assistant';
  readonly content: string;
}

/** An assembled prompt (`buildPrompt`) and the versions it was built from. */
export interface BuiltPrompt {
  /** Static content first (system message), the run's input last, so provider caching hits. */
  readonly messages: readonly ChatMessage[];
  readonly versions: {
    /** e.g. `preamble@v1`; null for a prompt without the shared preamble. */
    readonly preamble: string | null;
    /** e.g. `director@v1`. */
    readonly role: string;
  };
}

/** A validation problem in model output, at a JSON path (`$.script[0].headline`). */
export interface OutputIssue {
  readonly path: string;
  readonly message: string;
  readonly code?: string;
  /**
   * Advisory: listed when a repair happens for another issue, but never the reason for one and
   * never a failure (e.g. an unknown asset id, which is drawn as a placeholder and recorded).
   */
  readonly soft?: boolean;
}
