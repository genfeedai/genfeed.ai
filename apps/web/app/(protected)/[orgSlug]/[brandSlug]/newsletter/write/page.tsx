import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import { Suspense } from 'react';
import NewsletterScope from '@/features/newsletter/NewsletterScope';
import NewsletterWritePage from '@/features/newsletter/NewsletterWritePage';

export const generateMetadata = createPageMetadata('Newsletter Write');
export default function Page() {
  return (
    <Suspense fallback={null}>
      <NewsletterScope>
        <NewsletterWritePage />
      </NewsletterScope>
    </Suspense>
  );
}
