import { Suspense } from 'react';
import NewsletterScope from '@/features/newsletter/NewsletterScope';
import type { DetailPageProps } from '@/props/pages/page.props';
import NewsletterIssueContent from './newsletter-issue-content';

export default function Page(props: DetailPageProps) {
  return (
    <Suspense fallback={null}>
      <NewsletterScope>
        <NewsletterIssueContent {...props} />
      </NewsletterScope>
    </Suspense>
  );
}
