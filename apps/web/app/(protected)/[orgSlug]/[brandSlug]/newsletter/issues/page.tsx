import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import { Suspense } from 'react';
import NewsletterIssuesPage from '@/features/newsletter/NewsletterIssuesPage';
import NewsletterScope from '@/features/newsletter/NewsletterScope';

export const generateMetadata = createPageMetadata('Newsletter Issues');
export default function Page() {
  return (
    <Suspense fallback={null}>
      <NewsletterScope>
        <NewsletterIssuesPage />
      </NewsletterScope>
    </Suspense>
  );
}
