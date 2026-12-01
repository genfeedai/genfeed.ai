import type { MarketingLocale } from '../locale-codes';
import { AGENT_COPY_DE } from './agent.de';
import { AGENT_COPY_EN } from './agent.en';
import { AGENT_COPY_ES } from './agent.es';
import { AGENT_COPY_FR } from './agent.fr';
import type { AgentCopy } from './agent-types';

const COPY: Readonly<Record<MarketingLocale, AgentCopy>> = {
  de: AGENT_COPY_DE,
  en: AGENT_COPY_EN,
  es: AGENT_COPY_ES,
  fr: AGENT_COPY_FR,
};

/** The words of the agent page in one language. */
export function getAgentCopy(locale: MarketingLocale): AgentCopy {
  return COPY[locale];
}
