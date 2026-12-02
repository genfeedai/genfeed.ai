import type { MarketingLocale } from '../locale-codes';
import { AGENT_CLIENTS_COPY_DE } from './agent-clients.de';
import { AGENT_CLIENTS_COPY_EN } from './agent-clients.en';
import { AGENT_CLIENTS_COPY_ES } from './agent-clients.es';
import { AGENT_CLIENTS_COPY_FR } from './agent-clients.fr';
import type { AgentClientsCopy } from './agent-clients-types';

const COPY: Readonly<Record<MarketingLocale, AgentClientsCopy>> = {
  de: AGENT_CLIENTS_COPY_DE,
  en: AGENT_CLIENTS_COPY_EN,
  es: AGENT_CLIENTS_COPY_ES,
  fr: AGENT_CLIENTS_COPY_FR,
};

/** The words of the agent connect pages (/claude, /cursor ...) in one language. */
export function getAgentClientsCopy(locale: MarketingLocale): AgentClientsCopy {
  return COPY[locale];
}
