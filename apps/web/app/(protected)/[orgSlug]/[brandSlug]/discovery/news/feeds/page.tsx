import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import { Suspense } from 'react';
import NewsFeeds from './news-feeds';

export const generateMetadata = createPageMetadata('RSS feeds');

export default function NewsFeedsPage() {
  return (
    <Suspense fallback={null}>
      <NewsFeeds />
    </Suspense>
  );
}
