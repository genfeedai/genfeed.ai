import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import { Suspense } from 'react';
import NewsletterReports from '@/features/newsletter/analytics/NewsletterReports';
import NewsletterScope from '@/features/newsletter/NewsletterScope';

export const generateMetadata = createPageMetadata('Newsletter Analytics');

export default function Page() {
  return (
    <Suspense fallback={null}>
      <NewsletterScope>
        <NewsletterReports />
      </NewsletterScope>
    </Suspense>
  );
}
