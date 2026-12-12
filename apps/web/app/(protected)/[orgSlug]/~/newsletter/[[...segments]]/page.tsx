import { notFound } from 'next/navigation';
import NewsletterScope from '@/features/newsletter/NewsletterScope';
import type { OrgRootAppEntryPageProps } from '@/props/layout/org-root-app-page.props';

export default async function NewsletterOrganizationPage({
  params,
}: OrgRootAppEntryPageProps) {
  const { segments = [] } = await params;
  const [section] = segments;
  const isIndex = segments.length === 0;
  const isSection =
    segments.length === 1 &&
    ['issues', 'write', 'subscribers', 'analytics', 'settings'].includes(
      section,
    );
  const isIssue = segments.length === 2 && section === 'issues';
  if (!isIndex && !isSection && !isIssue) notFound();
  // Never mount brand-owned reads in the organization scope.
  return <NewsletterScope>{null}</NewsletterScope>;
}
