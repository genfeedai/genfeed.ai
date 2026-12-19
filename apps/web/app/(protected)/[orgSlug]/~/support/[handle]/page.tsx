import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import CreatorSupportContent from './creator-support-content';

export const generateMetadata = createPageMetadata('Support a creator');

export default function CreatorSupportPage() {
  return <CreatorSupportContent />;
}
