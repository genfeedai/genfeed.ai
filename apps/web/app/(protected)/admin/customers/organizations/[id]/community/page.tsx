import OrganizationDetailPage from '@protected/customers/organizations/[id]/organization-detail-page';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata(
  'organizationCommunity',
);

export default function AdminOrganizationCommunityPage() {
  return <OrganizationDetailPage activeTab="community" />;
}
