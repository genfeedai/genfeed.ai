export const AGENT_CLIENT_SLUGS = [
  'claude',
  'claude-code',
  'claude-cowork',
  'chatgpt',
  'codex',
  'cursor',
  'gemini',
  'openclaw',
  'hermes',
  'grok',
  'grok-bot',
  'muse',
] as const;

export type AgentClientSlug = (typeof AGENT_CLIENT_SLUGS)[number];
