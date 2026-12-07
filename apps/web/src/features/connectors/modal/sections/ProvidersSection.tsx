'use client';

import { ConnectorsSection } from '@app/(protected)/[orgSlug]/~/connectors/connectors-shell';
import SettingsIntegrationsPage from '@app/(protected)/[orgSlug]/~/connectors/providers/content';

export default function ProvidersSection() {
  return (
    <ConnectorsSection>
      <SettingsIntegrationsPage />
    </ConnectorsSection>
  );
}
