import OrganizationDetailPage from '@protected/customers/organizations/[id]/organization-detail-page';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata('organizationSpending');

export default function AdminOrganizationSpendingPage() {
  return <OrganizationDetailPage activeTab="spending" />;
}
