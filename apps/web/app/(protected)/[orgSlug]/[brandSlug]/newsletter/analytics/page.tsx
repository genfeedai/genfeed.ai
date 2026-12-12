import { Suspense } from 'react';
import NewsletterReports from '@/features/newsletter/analytics/NewsletterReports';

export default function Page() {
  return (
    <Suspense fallback={null}>
      <NewsletterReports />
    </Suspense>
  );
}
