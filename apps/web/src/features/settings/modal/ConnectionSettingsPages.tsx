'use client';

import AgentConnectionsContent from '@app/(protected)/[orgSlug]/~/connectors/agents/content';
import ConnectorsShell, {
  ConnectorsSection,
} from '@app/(protected)/[orgSlug]/~/connectors/connectors-shell';
import AppPageIntlProvider from '@app-i18n/AppPageIntlProvider';
import connectMessages from '@app-i18n/page-scopes/connect';
import dynamic from 'next/dynamic';
import type { ReactElement } from 'react';

const LOADING = () => null;

const ApiKeysContent = dynamic(
  () => import('@app/(protected)/[orgSlug]/~/connectors/api-keys/content'),
  { loading: LOADING },
);
const IntegrationsContent = dynamic(
  () => import('@app/(protected)/[orgSlug]/~/connectors/providers/content'),
  { loading: LOADING },
);
const WebhooksContent = dynamic(
  () => import('@app/(protected)/[orgSlug]/~/connectors/webhooks/content'),
  { loading: LOADING },
);

/**
 * What an organization connects: agents, AI providers, API keys and webhooks.
 * They are pages of the Settings modal only, with no route of their own.
 */
export default function ConnectionSettingsPages({
  page,
}: {
  page: string;
}): ReactElement {
  return (
    <AppPageIntlProvider pages={connectMessages}>
      <ConnectorsShell>{renderPage(page)}</ConnectorsShell>
    </AppPageIntlProvider>
  );
}

function renderPage(page: string): ReactElement | null {
  switch (page) {
    case 'agent-connections':
      return (
        <ConnectorsSection>
          <AgentConnectionsContent />
        </ConnectorsSection>
      );
    case 'api-keys':
      return <ApiKeysContent />;
    case 'integrations':
      return (
        <ConnectorsSection>
          <IntegrationsContent />
        </ConnectorsSection>
      );
    case 'webhooks':
      return (
        <ConnectorsSection>
          <WebhooksContent />
        </ConnectorsSection>
      );
    default:
      return null;
  }
}
