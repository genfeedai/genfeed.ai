import TemplateDetailRoute from '@app/(protected)/admin/content/templates/[id]/TemplateDetailRoute';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata('templateDetail');

export default function TemplateDetailPage() {
  return <TemplateDetailRoute />;
}
