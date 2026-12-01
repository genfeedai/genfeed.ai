import PlatformSettingsSection from '@protected/platform/(settings)/platform-settings-section';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata('billingSettings');

export default function PlatformBillingSettingsPage() {
  return <PlatformSettingsSection tab="billing" />;
}
