import PlatformSettingsSection from '@protected/platform/(settings)/platform-settings-section';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata('aiSettings');

export default function PlatformAISettingsPage() {
  return <PlatformSettingsSection tab="ai" />;
}
