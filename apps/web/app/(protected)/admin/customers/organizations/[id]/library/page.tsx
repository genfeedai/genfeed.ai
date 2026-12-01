import OrganizationDetailPage from '@protected/customers/organizations/[id]/organization-detail-page';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata('organizationLibrary');

export default function AdminOrganizationLibraryPage() {
  return <OrganizationDetailPage activeTab="library" />;
}
