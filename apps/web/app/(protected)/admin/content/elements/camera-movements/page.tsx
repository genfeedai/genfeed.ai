import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';
import CameraMovementsPageContent from './camera-movements-page-content';

export const generateMetadata = createAdminPageMetadata('cameraMovements');

export default function CameraMovementsPage() {
  return <CameraMovementsPageContent />;
}
