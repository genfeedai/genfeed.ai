import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import { Suspense } from 'react';
import NewsletterWritePage from '@/features/newsletter/NewsletterWritePage';

export const generateMetadata = createPageMetadata('Newsletter Write');
export default function Page() {
  return (
    <Suspense fallback={null}>
      <NewsletterWritePage />
    </Suspense>
  );
}
