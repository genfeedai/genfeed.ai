import GenerationsPage from '@protected/content/generations/generations-page';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata('generations');

export default function GenerationsPageWrapper() {
  return <GenerationsPage />;
}
