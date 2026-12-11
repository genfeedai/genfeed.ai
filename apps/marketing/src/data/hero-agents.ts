import { getAgentClient } from '@data/agent-clients.data';
import type { AgentClientSlug } from '@website-src/i18n/copy/agent-client-slugs';

/**
 * The agents the homepage hero names: one entry per product people actually
 * open. Codex shares ChatGPT's mark and Claude Code and Cowork share Claude's,
 * so each family appears once.
 */
const HERO_AGENT_SLUGS = [
  'claude',
  'chatgpt',
  'cursor',
  'gemini',
  'hermes',
  'openclaw',
  'grok',
  'muse',
] as const satisfies readonly AgentClientSlug[];

export interface HeroAgent {
  logo: string;
  name: string;
  slug: AgentClientSlug;
}

export function getHeroAgents(): HeroAgent[] {
  return HERO_AGENT_SLUGS.map((slug) => {
    const { logo, name } = getAgentClient(slug);

    return { logo, name, slug };
  });
}
