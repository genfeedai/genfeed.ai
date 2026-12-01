import FeaturesPageContent from '@public/features/features-page';
import { buildFeaturesMetadata } from './features-page-data';

export const generateMetadata = buildFeaturesMetadata('en');

export default function FeaturesPage() {
  return <FeaturesPageContent />;
}
