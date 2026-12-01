import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';
import ScenesPageContent from './scenes-page-content';

export const generateMetadata = createAdminPageMetadata('scenes');

export default function ScenesPage() {
  return <ScenesPageContent />;
}
