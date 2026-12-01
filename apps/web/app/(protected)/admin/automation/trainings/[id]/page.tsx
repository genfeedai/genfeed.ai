import { PageScope } from '@genfeedai/contracts';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';
import TrainingImagesTab from './training-images-tab';

export const generateMetadata = createAdminPageMetadata('trainingImages');

export default function TrainingImagesPage() {
  return <TrainingImagesTab scope={PageScope.SUPERADMIN} />;
}
