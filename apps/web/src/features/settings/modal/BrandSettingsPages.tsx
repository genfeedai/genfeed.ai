'use client';

import AgentSettingsShell from '@app/(protected)/[orgSlug]/[brandSlug]/settings/agent/agent-settings-shell';
import AppPageIntlProvider from '@app-i18n/AppPageIntlProvider';
import brandMessages from '@app-i18n/page-scopes/brand-settings';
import dynamic from 'next/dynamic';
import type { ReactElement } from 'react';

const LOADING = () => null;

const AgentPage = dynamic(
  () => import('@app/(protected)/[orgSlug]/[brandSlug]/settings/agent/page'),
  {
    loading: LOADING,
  },
);
const BrandKitPage = dynamic(
  () =>
    import('@app/(protected)/[orgSlug]/[brandSlug]/settings/brand-kit/page'),
  {
    loading: LOADING,
  },
);
const KnowledgePage = dynamic(
  () =>
    import('@app/(protected)/[orgSlug]/[brandSlug]/settings/knowledge/page'),
  {
    loading: LOADING,
  },
);
const LinksPage = dynamic(
  () => import('@app/(protected)/[orgSlug]/[brandSlug]/settings/links/page'),
  {
    loading: LOADING,
  },
);
const PostingSetsPage = dynamic(
  () =>
    import('@app/(protected)/[orgSlug]/[brandSlug]/settings/posting-sets/page'),
  {
    loading: LOADING,
  },
);
const ProfilePage = dynamic(
  () => import('@app/(protected)/[orgSlug]/[brandSlug]/settings/profile/page'),
  {
    loading: LOADING,
  },
);
const PublishingPage = dynamic(
  () =>
    import('@app/(protected)/[orgSlug]/[brandSlug]/settings/publishing/page'),
  {
    loading: LOADING,
  },
);
const ReadinessPage = dynamic(
  () =>
    import('@app/(protected)/[orgSlug]/[brandSlug]/settings/readiness/page'),
  {
    loading: LOADING,
  },
);
const RssSourcesPage = dynamic(
  () =>
    import('@app/(protected)/[orgSlug]/[brandSlug]/settings/rss-sources/page'),
  {
    loading: LOADING,
  },
);
const SkillsPage = dynamic(
  () => import('@app/(protected)/[orgSlug]/[brandSlug]/settings/skills/page'),
  {
    loading: LOADING,
  },
);
const UsagePage = dynamic(
  () => import('@app/(protected)/[orgSlug]/[brandSlug]/settings/usage/page'),
  {
    loading: LOADING,
  },
);

/**
 * The brand pages the Settings modal shows, each the component its route
 * renders, inside the catalogs that route's layout gives it.
 */
export default function BrandSettingsPages({
  page,
}: {
  page: string;
}): ReactElement | null {
  return (
    <AppPageIntlProvider pages={brandMessages}>
      {renderPage(page)}
    </AppPageIntlProvider>
  );
}

function renderPage(page: string): ReactElement | null {
  switch (page) {
    case 'agent':
      return (
        <AgentSettingsShell>
          <AgentPage />
        </AgentSettingsShell>
      );
    case 'brand-kit':
      return <BrandKitPage />;
    case 'knowledge':
      return <KnowledgePage />;
    case 'links':
      return <LinksPage />;
    case 'posting-sets':
      return <PostingSetsPage />;
    case 'profile':
      return <ProfilePage />;
    case 'publishing':
      return <PublishingPage />;
    case 'readiness':
      return <ReadinessPage />;
    case 'rss-sources':
      return <RssSourcesPage />;
    case 'skills':
      return <SkillsPage />;
    case 'usage':
      return <UsagePage />;
    default:
      return null;
  }
}
