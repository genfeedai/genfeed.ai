'use client';

import { ConnectorsSection } from '@app/(protected)/[orgSlug]/~/connectors/connectors-shell';
import SettingsWebhooksPage from '@app/(protected)/[orgSlug]/~/connectors/webhooks/content';

export default function WebhooksSection() {
  return (
    <ConnectorsSection>
      <SettingsWebhooksPage />
    </ConnectorsSection>
  );
}
