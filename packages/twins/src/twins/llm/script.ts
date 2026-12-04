/**
 * Rules the LLM twin starts with. A turn is scripted by a trigger word in the
 * latest user message, so a spec or a person drives a chat turn by typing it.
 * Every other message gets the `emulate` default, an echo of the user's text.
 */
export interface LlmRule {
  id: string;
  match?: Record<string, unknown>;
  times?: number;
  reply?: Array<Record<string, unknown>>;
  variants?: unknown[];
  error?: { status: number; message: string; headers?: Record<string, string> };
  timing?: { ttftMs?: number; chunkDelayMs?: number };
  fault?: Record<string, unknown>;
  finish?: string;
}

export interface LlmScript {
  rules: LlmRule[];
  /** Keep only the given rules; the default trigger words are dropped. */
  replaceDefaults?: boolean;
  strict?: boolean;
  timing?: { ttftMs?: number; chunkDelayMs?: number };
  models?: string[];
}

/** How long a `twin-hold` turn waits for its first byte; Stop cancels it. */
export const HOLD_MS = 120_000;

export const TRIGGER_WORDS = {
  fail: 'twin-fail',
  hello: 'twin-hello',
  hold: 'twin-hold',
  rateLimit: 'twin-rate-limit',
} as const;

export const DEFAULT_LLM_RULES: readonly LlmRule[] = [
  {
    id: 'twin-fail',
    match: { textContains: TRIGGER_WORDS.fail },
    error: { message: 'Injected upstream failure.', status: 500 },
  },
  {
    error: {
      headers: { 'retry-after': '1' },
      message: 'Injected rate limit. Retry this request.',
      status: 429,
    },
    id: 'twin-rate-limit',
    match: { textContains: TRIGGER_WORDS.rateLimit },
  },
  {
    id: 'twin-hold',
    match: { textContains: TRIGGER_WORDS.hold },
    reply: [{ text: 'This reply was held.', type: 'text' }],
    timing: { ttftMs: HOLD_MS },
  },
  {
    id: 'twin-hello',
    match: { textContains: TRIGGER_WORDS.hello },
    reply: [{ text: 'Hello from the twin.', type: 'text' }],
  },
];

export function mergeScript(script: LlmScript): Record<string, unknown> {
  const { replaceDefaults, rules, ...rest } = script;
  return {
    ...rest,
    rules: replaceDefaults ? rules : [...rules, ...DEFAULT_LLM_RULES],
  };
}
