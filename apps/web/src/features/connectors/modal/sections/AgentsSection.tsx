'use client';

import ConnectorsAgentsContent from '@app/(protected)/[orgSlug]/~/connectors/agents/content';
import { ConnectorsSection } from '@app/(protected)/[orgSlug]/~/connectors/connectors-shell';

export default function AgentsSection() {
  return (
    <ConnectorsSection>
      <ConnectorsAgentsContent />
    </ConnectorsSection>
  );
}
