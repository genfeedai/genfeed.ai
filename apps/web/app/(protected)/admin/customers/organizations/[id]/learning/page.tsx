import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import OrganizationDetailPage from '@protected/customers/organizations/[id]/organization-detail-page';

export const generateMetadata = createPageMetadata('Organization learning');

export default function AdminOrganizationLearningPage() {
  return <OrganizationDetailPage activeTab="learning" />;
}
