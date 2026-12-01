import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import OrganizationDetailPage from '@protected/customers/organizations/[id]/organization-detail-page';

export const generateMetadata = createPageMetadata('Organization community');

export default function AdminOrganizationCommunityPage() {
  return <OrganizationDetailPage activeTab="community" />;
}
