import OrganizationDetailPage from '@protected/customers/organizations/[id]/organization-detail-page';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata('organization');

export default function AdminOrganizationDetailPage() {
  return <OrganizationDetailPage activeTab="analytics" />;
}
