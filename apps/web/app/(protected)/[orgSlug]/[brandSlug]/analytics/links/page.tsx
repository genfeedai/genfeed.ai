import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import { Suspense } from 'react';
import LinksContent from '@/features/analytics/links/links-content';

export const generateMetadata = createPageMetadata('Short Links');

export default function AnalyticsLinksPage() {
  return (
    <Suspense fallback={null}>
      <LinksContent />
    </Suspense>
  );
}
