import AppPageIntlProvider from '@app-i18n/AppPageIntlProvider';
import messages from '@app-i18n/page-scopes/agent';
import type { LayoutProps } from '@props/layout/layout.props';
import AgentConversationRouteHost from '../../~/agent/AgentConversationRouteHost';

export default function BrandAgentLayout({ children }: LayoutProps) {
  return (
    <AppPageIntlProvider pages={messages}>
      <AgentConversationRouteHost>{children}</AgentConversationRouteHost>
    </AppPageIntlProvider>
  );
}
