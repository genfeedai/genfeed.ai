import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import { Suspense } from 'react';
import NewsletterScope from '@/features/newsletter/NewsletterScope';
import NewsletterSettingsPage from '@/features/newsletter/settings/NewsletterSettingsPage';

export const generateMetadata = createPageMetadata('Newsletter Settings');
export default function Page() {
  return (
    <Suspense fallback={null}>
      <NewsletterScope>
        <NewsletterSettingsPage />
      </NewsletterScope>
    </Suspense>
  );
}
