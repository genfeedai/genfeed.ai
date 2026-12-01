import OrganizationDetailPage from '@protected/customers/organizations/[id]/organization-detail-page';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata('organizationLearning');

export default function AdminOrganizationLearningPage() {
  return <OrganizationDetailPage activeTab="learning" />;
}
