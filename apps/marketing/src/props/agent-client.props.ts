import type { AgentClient, AgentClientChannel } from '@data/agent-clients.data';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';

export interface AgentClientContentProps {
  channels: readonly AgentClientChannel[];
  client: AgentClient;
  locale?: MarketingLocale;
}

export interface AgentClientVisualProps {
  channelName?: string;
  client: AgentClient;
  locale?: MarketingLocale;
}

export interface AgentClientLogoProps {
  className?: string;
  client: Pick<AgentClient, 'logo'>;
}

export interface AgentConnectDialogProps {
  openOnMount?: boolean;
  returnFocusTo?: HTMLElement | null;
}
