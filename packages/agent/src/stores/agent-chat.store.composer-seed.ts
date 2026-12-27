/** Text put into the composer by something other than typing. */
export interface AgentComposerSeed {
  content: string;
  /** A message that was not sent: it goes before what was typed since. */
  isGivenBack?: boolean;
  /** Quoted from the thread: it goes under what was typed so far. */
  isQuote?: boolean;
  nonce: number;
  threadId: string | null;
}

export function buildComposerSeed(
  content: string,
  threadId: string | null = null,
  isGivenBack = false,
): AgentComposerSeed {
  return {
    content,
    ...(isGivenBack ? { isGivenBack } : {}),
    nonce: Date.now(),
    threadId,
  };
}

export function buildComposerQuote(content: string): AgentComposerSeed {
  return { content, isQuote: true, nonce: Date.now(), threadId: null };
}
