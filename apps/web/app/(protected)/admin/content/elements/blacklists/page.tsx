import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';
import BlacklistsPageContent from './blacklists-page-content';

export const generateMetadata = createAdminPageMetadata('blacklists');

export default function BlacklistsPage() {
  return <BlacklistsPageContent />;
}
