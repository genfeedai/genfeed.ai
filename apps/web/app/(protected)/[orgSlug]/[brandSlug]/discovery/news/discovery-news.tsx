'use client';

import { ButtonVariant, Platform, Timeframe } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import Masonry from '@ui/display/masonry/Masonry';
import { SkeletonCard } from '@ui/display/skeleton/skeleton';
import Container from '@ui/layout/container/Container';
import SectionTopbar from '@ui/layout/section-topbar/SectionTopbar';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Text } from '@ui/typography/text';
import { PLATFORM_CONFIGS } from '@ui-constants/platform.constant';
import { Rss } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import NewsItemCard from '@/features/news/news-item-card';
import { useDiscoveryNews } from './useDiscoveryNews';

const LOADING_CARDS = ['first', 'second', 'third', 'fourth', 'fifth'];

export default function DiscoveryNews() {
  const { brandSlug, href } = useOrgUrl();
  const discovery = useTranslations('ui.discovery');
  const translate = useTranslations('ui.discovery.news');
  const {
    NEWS_DRAFT_PLATFORMS,
    draft,
    draftStateOf,
    error,
    isLoading,
    items,
    platform,
    reload,
    setPlatform,
    setTimeframe,
    summary,
    timeframe,
  } = useDiscoveryNews();
  const nicheTerms = summary?.nicheTerms ?? [];
  // Feeds belong to one brand, so the organization's News has none to manage.
  const manageFeeds = brandSlug ? (
    <Button asChild variant={ButtonVariant.SECONDARY}>
      <Link href={href(APP_ROUTES.DISCOVERY.NEWS_FEEDS)}>
        {translate('manageFeeds')}
      </Link>
    </Button>
  ) : undefined;
  const counts = { shown: items.length, total: summary?.totalItems ?? 0 };

  return (
    <>
      <SectionTopbar
        title={translate('title')}
        icon={Rss}
        refresh={
          <ButtonRefresh
            onClick={() => {
              void reload();
            }}
          />
        }
        actions={
          <SubbarControls
            filters={
              <FilterMenu
                facets={[
                  {
                    defaultValue: Platform.TWITTER,
                    key: 'platform',
                    label: translate('draftFor'),
                    onChange: (value) => {
                      const next = NEWS_DRAFT_PLATFORMS.find(
                        (option) => option === value,
                      );
                      if (next) setPlatform(next);
                    },
                    options: NEWS_DRAFT_PLATFORMS.map((value) => ({
                      label: PLATFORM_CONFIGS[value].label,
                      value,
                    })),
                    selection: 'single',
                    value: platform,
                  },
                  {
                    defaultValue: Timeframe.H72,
                    key: 'timeframe',
                    label: translate('timeframe'),
                    onChange: (value) => {
                      if (
                        value === Timeframe.H24 ||
                        value === Timeframe.H72 ||
                        value === Timeframe.D7
                      ) {
                        setTimeframe(value);
                      }
                    },
                    options: [
                      { label: discovery('hours24'), value: Timeframe.H24 },
                      { label: discovery('hours72'), value: Timeframe.H72 },
                      { label: discovery('days7'), value: Timeframe.D7 },
                    ],
                    selection: 'single',
                    value: timeframe,
                  },
                ]}
                onClear={() => {
                  setPlatform(Platform.TWITTER);
                  setTimeframe(Timeframe.H72);
                }}
              />
            }
            secondaryActions={manageFeeds}
          />
        }
      />

      <Container bodyClassName="space-y-6" moduleChrome={false}>
        <div className="space-y-1">
          <Text as="p" color="muted" size="sm">
            {translate('description')}
          </Text>
          {items.length > 0 ? (
            <Text as="p" color="muted" size="sm">
              {nicheTerms.length > 0
                ? translate('ranked', {
                    ...counts,
                    terms: nicheTerms.join(', '),
                  })
                : translate('unranked', counts)}
            </Text>
          ) : null}
          {summary && nicheTerms.length === 0 ? (
            <Text as="p" color="muted" size="sm">
              {translate('noNiche')}
            </Text>
          ) : null}
        </div>
        {error ? (
          <InlineMessage tone="error">{translate('loadError')}</InlineMessage>
        ) : null}
        {isLoading ? (
          <Masonry>
            {LOADING_CARDS.map((card) => (
              <SkeletonCard key={card} />
            ))}
          </Masonry>
        ) : null}
        {items.length > 0 ? (
          <Masonry>
            {items.map((item) => (
              <NewsItemCard
                key={item.id}
                draftStateOf={draftStateOf}
                item={item}
                onDraft={(story, kind) => {
                  void draft(story, kind);
                }}
              />
            ))}
          </Masonry>
        ) : null}
        {!isLoading && !error && items.length === 0 ? (
          <EmptyState
            description={translate('emptyDescription')}
            icon={Rss}
            surface="card"
            title={translate('emptyTitle')}
          />
        ) : null}
      </Container>
    </>
  );
}
