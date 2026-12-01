import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';
import LensesPageContent from './lenses-page-content';

export const generateMetadata = createAdminPageMetadata('lenses');

export default function LensesPage() {
  return <LensesPageContent />;
}
