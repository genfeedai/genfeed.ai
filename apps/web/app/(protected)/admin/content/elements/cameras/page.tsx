import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';
import CamerasPageContent from './cameras-page-content';

export const generateMetadata = createAdminPageMetadata('cameras');

export default function CamerasPage() {
  return <CamerasPageContent />;
}
