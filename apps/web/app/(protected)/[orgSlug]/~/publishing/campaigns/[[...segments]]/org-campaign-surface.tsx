import ContentCalendarPage from '@app/(protected)/[orgSlug]/[brandSlug]/publishing/calendar/content-calendar-page';
import PublishingCampaignComparePage from '@app/(protected)/[orgSlug]/[brandSlug]/publishing/campaigns/compare/page';
import PublishingLayoutContent from '@app/(protected)/[orgSlug]/[brandSlug]/publishing/publishing-layout-content';
import { renderPostsListPage } from '@app/(protected)/[orgSlug]/[brandSlug]/publishing/publishing-list-page';
import { PageScope } from '@genfeedai/contracts';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import CampaignDetailAds from '@/features/campaigns/detail/CampaignDetailAds';
import CampaignDetailOverview from '@/features/campaigns/detail/CampaignDetailOverview';
import CampaignDetailPerformance from '@/features/campaigns/detail/CampaignDetailPerformance';
import CampaignDetailShell from '@/features/campaigns/detail/CampaignDetailShell';
import CampaignFormPage from '@/features/campaigns/form/CampaignFormPage';
import CampaignsListPage from '@/features/campaigns/list/CampaignsListPage';
import type { OrgRootAppEntryPageProps } from '@/props/layout/org-root-app-page.props';
import type { PostsListSearchParams } from '@/props/publishing/publishing-list-page.props';

async function renderOrgCampaignSurface({
  campaignId,
  campaignSection,
  searchParams,
}: {
  campaignId?: string;
  campaignSection?: string;
  searchParams: PostsListSearchParams;
}) {
  if (!campaignId) {
    return (
      <Suspense fallback={null}>
        <CampaignsListPage />
      </Suspense>
    );
  }

  if (campaignId === 'new') {
    return (
      <Suspense fallback={null}>
        <CampaignsListPage isCreateOpen />
      </Suspense>
    );
  }

  if (campaignId === 'compare') {
    if (campaignSection) {
      notFound();
    }

    return <PublishingCampaignComparePage />;
  }

  if (!campaignSection) {
    return (
      <Suspense fallback={null}>
        <CampaignDetailShell campaignId={campaignId} section="overview">
          <CampaignDetailOverview campaignId={campaignId} />
        </CampaignDetailShell>
      </Suspense>
    );
  }

  if (campaignSection === 'edit') {
    return (
      <Suspense fallback={null}>
        <CampaignFormPage campaignId={campaignId} />
      </Suspense>
    );
  }

  if (campaignSection === 'content') {
    const postsListPage = await renderPostsListPage({
      campaignId,
      searchParams,
      scope: PageScope.ORGANIZATION,
    });

    return (
      <Suspense fallback={null}>
        <CampaignDetailShell campaignId={campaignId} section="content">
          {postsListPage}
        </CampaignDetailShell>
      </Suspense>
    );
  }

  if (campaignSection === 'calendar') {
    return (
      <Suspense fallback={null}>
        <CampaignDetailShell campaignId={campaignId} section="calendar">
          <ContentCalendarPage campaignId={campaignId} />
        </CampaignDetailShell>
      </Suspense>
    );
  }

  if (campaignSection === 'performance') {
    return (
      <Suspense fallback={null}>
        <CampaignDetailShell campaignId={campaignId} section="performance">
          <CampaignDetailPerformance campaignId={campaignId} />
        </CampaignDetailShell>
      </Suspense>
    );
  }

  if (campaignSection === 'ads') {
    return (
      <Suspense fallback={null}>
        <CampaignDetailShell campaignId={campaignId} section="ads">
          <CampaignDetailAds campaignId={campaignId} />
        </CampaignDetailShell>
      </Suspense>
    );
  }

  notFound();
}

export default async function OrgCampaignSurface({
  params,
  searchParams,
}: OrgRootAppEntryPageProps) {
  const { segments = [] } = await params;
  const [campaignId, campaignSection] = segments;
  if (segments.length > 2 || (campaignId === 'new' && campaignSection)) {
    notFound();
  }

  return (
    <PublishingLayoutContent>
      {
        await renderOrgCampaignSurface({
          campaignId,
          campaignSection,
          searchParams: searchParams ?? Promise.resolve({}),
        })
      }
    </PublishingLayoutContent>
  );
}
