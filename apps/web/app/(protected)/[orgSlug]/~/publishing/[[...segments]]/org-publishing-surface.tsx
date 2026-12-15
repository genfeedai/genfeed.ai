import ContentCalendarPage from '@app/(protected)/[orgSlug]/[brandSlug]/publishing/calendar/content-calendar-page';
import PublishingOverviewRoute from '@app/(protected)/[orgSlug]/[brandSlug]/publishing/overview/page';
import PublishingContentEditorPage from '@app/(protected)/[orgSlug]/[brandSlug]/publishing/posts/[id]/PublishingContentEditorPage';
import PublishingLayoutContent from '@app/(protected)/[orgSlug]/[brandSlug]/publishing/publishing-layout-content';
import ReviewQueueContent from '@app/(protected)/[orgSlug]/[brandSlug]/publishing/review/review-queue-content';
import {
  APP_ROUTES,
  createOrganizationAppRoute,
} from '@genfeedai/contracts/constants';
import { notFound, redirect } from 'next/navigation';
import { type ComponentType, Suspense } from 'react';
import NewsletterSettingsPage from '@/features/newsletter/settings/NewsletterSettingsPage';
import NewsletterSubscribersPage from '@/features/newsletter/subscribers/NewsletterSubscribersPage';
import PublishingContentLibrary from '@/features/posts/library/publishing-content-library';
import type { OrgRootAppEntryPageProps } from '@/props/layout/org-root-app-page.props';

const NEWSLETTER_PAGES: Readonly<Record<string, ComponentType>> = {
  '': NewsletterSubscribersPage,
  settings: NewsletterSettingsPage,
};

/**
 * The organization Publishing app behind `/:org/~/publishing/*`. Its own module
 * keeps the Publishing features out of every other organization app's client
 * manifest.
 */
export default async function OrgPublishingSurface({
  params,
}: OrgRootAppEntryPageProps) {
  const { orgSlug, segments } = await params;

  const publishingSegments = segments ?? [];
  const [section, itemId] = publishingSegments;

  if (!section) {
    redirect(
      createOrganizationAppRoute(orgSlug, APP_ROUTES.PUBLISHING.OVERVIEW),
    );
  }

  if (publishingSegments.length === 1 && section === 'overview') {
    return (
      <PublishingLayoutContent>
        <PublishingOverviewRoute />
      </PublishingLayoutContent>
    );
  }

  if (publishingSegments.length === 1 && section === 'posts') {
    // The same Posts library the brand route renders: first-image thumbnail
    // and hover preview on every row.
    return (
      <PublishingLayoutContent>
        <PublishingContentLibrary />
      </PublishingLayoutContent>
    );
  }

  if (publishingSegments.length === 1 && section === 'calendar') {
    return (
      <PublishingLayoutContent>
        <ContentCalendarPage embedded />
      </PublishingLayoutContent>
    );
  }

  if (section === 'approvals' && publishingSegments.length <= 3) {
    return (
      <PublishingLayoutContent>
        <ReviewQueueContent />
      </PublishingLayoutContent>
    );
  }

  if (publishingSegments.length === 2 && section === 'posts' && itemId) {
    const detailPage = (
      <Suspense fallback={null}>
        <PublishingContentEditorPage contentId={itemId} />
      </Suspense>
    );

    return <PublishingLayoutContent>{detailPage}</PublishingLayoutContent>;
  }

  // Newsletter pages belong to one brand; the all-brands view asks for one.
  if (section === 'newsletter' && publishingSegments.length <= 2) {
    const NewsletterPage = Object.hasOwn(NEWSLETTER_PAGES, itemId ?? '')
      ? NEWSLETTER_PAGES[itemId ?? '']
      : undefined;
    if (!NewsletterPage) {
      notFound();
    }
    return (
      <PublishingLayoutContent>
        <Suspense fallback={null}>
          <NewsletterPage />
        </Suspense>
      </PublishingLayoutContent>
    );
  }

  notFound();
}
