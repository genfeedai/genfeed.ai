import ModelsTypePageClientContent from '@app/(protected)/[orgSlug]/~/settings/models/models-page-content';
import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';

export const generateMetadata = createPageMetadata('Models');

export default function ModelTrainingsPage() {
  return <ModelsTypePageClientContent type="trainings" />;
}
