import PlatformSettingsSection from '@protected/platform/(settings)/platform-settings-section';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata(
  'notificationsSettings',
);

export default function PlatformNotificationsSettingsPage() {
  return <PlatformSettingsSection tab="notifications" />;
}
