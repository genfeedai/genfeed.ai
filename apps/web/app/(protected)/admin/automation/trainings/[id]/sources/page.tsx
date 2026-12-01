import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';
import TrainingSourcesTab from './training-sources-tab';

export const generateMetadata = createAdminPageMetadata('trainingSources');

export default function TrainingSourcesPage() {
  return <TrainingSourcesTab />;
}
