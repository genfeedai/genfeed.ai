import PlatformSettingsSection from '@protected/platform/(settings)/platform-settings-section';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata('accountsSettings');

export default function PlatformAccountsSettingsPage() {
  return <PlatformSettingsSection tab="accounts" />;
}
