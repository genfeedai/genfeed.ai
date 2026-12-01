import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';
import ModelDetailContent from './content';
export const generateMetadata = createAdminPageMetadata('modelDetails');
export default function ModelDetailPage() {
  return <ModelDetailContent />;
}
