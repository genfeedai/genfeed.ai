'use client';

import AgentSettingsShell from '@app/(protected)/[orgSlug]/[brandSlug]/settings/agent/agent-settings-shell';
import AppPageIntlProvider from '@app-i18n/AppPageIntlProvider';
import brandMessages from '@app-i18n/page-scopes/brand-settings';
import connectMessages from '@app-i18n/page-scopes/connect';
import dynamic from 'next/dynamic';
import type { ReactElement } from 'react';

const LOADING = () => null;

const AccountsPage = dynamic(
  () =>
    import('@app/(protected)/[orgSlug]/[brandSlug]/settings/accounts/content'),
  {
    loading: LOADING,
  },
);
const AgentPage = dynamic(
  () => import('@app/(protected)/[orgSlug]/[brandSlug]/settings/agent/page'),
  {
    loading: LOADING,
  },
);
const AgentContextPage = dynamic(
  () =>
    import(
      '@app/(protected)/[orgSlug]/[brandSlug]/settings/agent/context/page'
    ),
  {
    loading: LOADING,
  },
);
const AgentLearningPage = dynamic(
  () =>
    import(
      '@app/(protected)/[orgSlug]/[brandSlug]/settings/agent/learning/page'
    ),
  {
    loading: LOADING,
  },
);
const AgentReceiptsPage = dynamic(
  () =>
    import(
      '@app/(protected)/[orgSlug]/[brandSlug]/settings/agent/receipts/page'
    ),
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
const BrandKitRulesPage = dynamic(
  () =>
    import(
      '@app/(protected)/[orgSlug]/[brandSlug]/settings/brand-kit/rules/page'
    ),
  {
    loading: LOADING,
  },
);
const BrandKitSetupPage = dynamic(
  () =>
    import(
      '@app/(protected)/[orgSlug]/[brandSlug]/settings/brand-kit/setup/page'
    ),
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
  subpage,
}: {
  page: string;
  subpage?: string;
}): ReactElement | null {
  return (
    <AppPageIntlProvider pages={brandMessages}>
      {renderPage(page, subpage)}
    </AppPageIntlProvider>
  );
}

function renderAgentPage(subpage?: string): ReactElement {
  switch (subpage) {
    case 'context':
      return <AgentContextPage />;
    case 'learning':
      return <AgentLearningPage />;
    case 'receipts':
      return <AgentReceiptsPage />;
    default:
      return <AgentPage />;
  }
}

function renderBrandKitPage(subpage?: string): ReactElement {
  switch (subpage) {
    case 'rules':
      return <BrandKitRulesPage />;
    case 'setup':
      return <BrandKitSetupPage />;
    default:
      return <BrandKitPage />;
  }
}

function renderPage(page: string, subpage?: string): ReactElement | null {
  switch (page) {
    case 'accounts':
      return (
        <AppPageIntlProvider pages={connectMessages}>
          <AccountsPage />
        </AppPageIntlProvider>
      );
    case 'agent':
      return (
        <AgentSettingsShell>{renderAgentPage(subpage)}</AgentSettingsShell>
      );
    case 'brand-kit':
      return renderBrandKitPage(subpage);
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
