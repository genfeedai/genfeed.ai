import PlatformSettingsSection from '@protected/platform/(settings)/platform-settings-section';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata('mediaSettings');

export default function PlatformMediaSettingsPage() {
  return <PlatformSettingsSection tab="media" />;
}
