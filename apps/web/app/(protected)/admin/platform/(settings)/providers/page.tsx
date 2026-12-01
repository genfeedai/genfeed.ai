import PlatformSettingsSection from '@protected/platform/(settings)/platform-settings-section';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata('providersSettings');

export default function PlatformProvidersSettingsPage() {
  return <PlatformSettingsSection tab="providers" />;
}
