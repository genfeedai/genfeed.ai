import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';
import StylesPageContent from './styles-page-content';

export const generateMetadata = createAdminPageMetadata('styles');

export default function StylesPage() {
  return <StylesPageContent />;
}
