import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import { Suspense } from 'react';
import NewsletterScope from '@/features/newsletter/NewsletterScope';
import NewsletterSubscribersPage from '@/features/newsletter/subscribers/NewsletterSubscribersPage';

export const generateMetadata = createPageMetadata('Newsletter Subscribers');
export default function Page() {
  return (
    <Suspense fallback={null}>
      <NewsletterScope>
        <NewsletterSubscribersPage />
      </NewsletterScope>
    </Suspense>
  );
}
