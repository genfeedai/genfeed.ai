import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';
import MoodsPageContent from './moods-page-content';

export const generateMetadata = createAdminPageMetadata('moods');

export default function MoodsPage() {
  return <MoodsPageContent />;
}
