import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';
import LightingsPageContent from './lightings-page-content';

export const generateMetadata = createAdminPageMetadata('lightings');

export default function LightingsPage() {
  return <LightingsPageContent />;
}
