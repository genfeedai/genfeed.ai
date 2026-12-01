import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';
import SoundsPageContent from './sounds-page-content';

export const generateMetadata = createAdminPageMetadata('sounds');

export default function SoundsPage() {
  return <SoundsPageContent />;
}
