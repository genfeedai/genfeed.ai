import OrganizationDetailPage from '@protected/customers/organizations/[id]/organization-detail-page';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata('organizationSettings');

export default function AdminOrganizationSettingsPage() {
  return <OrganizationDetailPage activeTab="settings" />;
}
