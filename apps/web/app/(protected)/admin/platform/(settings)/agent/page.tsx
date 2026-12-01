import PlatformSettingsSection from '@protected/platform/(settings)/platform-settings-section';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata('agentSettings');

export default function PlatformAgentSettingsPage() {
  return <PlatformSettingsSection tab="agent" />;
}
