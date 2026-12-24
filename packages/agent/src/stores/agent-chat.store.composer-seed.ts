/** Text put into the composer by something other than typing. */
export interface AgentComposerSeed {
  content: string;
  /** A message that was not sent: it goes before what was typed since. */
  isGivenBack?: boolean;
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
