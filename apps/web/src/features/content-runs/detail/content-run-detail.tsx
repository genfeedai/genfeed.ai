'use client';
import {
  ButtonVariant,
  CardGap,
  CardPadding,
  ComponentSize,
} from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type {
  ContentRunAnalyticsSummary,
  ContentRunBrief,
  ContentRunPublishContext,
  ContentRunRecommendation,
  ContentRunVariant,
} from '@genfeedai/contracts/interfaces';
import { keyListItems } from '@genfeedai/helpers/ui/list/key-list-items';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import type { ContentRunRecord } from '@services/content/content-runs.service';
import { ContentRunsService } from '@services/content/content-runs.service';
import { useQueryClient } from '@tanstack/react-query';
import Card from '@ui/card/Card';
import MetricCard from '@ui/cards/metric-card/MetricCard';
import { MetricCardGrid } from '@ui/dashboard/MetricCardGrid';
import PlatformBadge from '@ui/display/platform-badge/PlatformBadge';
import Container from '@ui/layout/container/Container';
import { Alert } from '@ui/primitives/alert';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import {
  ChartColumn,
  CircleCheck,
  CirclePlay,
  Clock,
  FileText,
  RefreshCw,
  Send,
  Sparkles,
  TriangleAlert,
} from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { type ReactNode, useMemo, useState } from 'react';

export interface ContentRunDetailPageProps {
  runId: string;
}

type TimelineStep = {
  description: string;
  key: string;
  label: string;
  state: 'complete' | 'current' | 'pending' | 'error';
};

const DATE_TIME_FORMATTER = new Intl.DateTimeFormat('en-US', {
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  month: 'short',
  year: 'numeric',
});

const METRIC_FORMATTER_COMPACT = new Intl.NumberFormat('en-US', {
  maximumFractionDigits: 1,
  notation: 'compact',
});

const METRIC_FORMATTER_STANDARD = new Intl.NumberFormat('en-US', {
  maximumFractionDigits: 1,
  notation: 'standard',
});

function getRunId(run: ContentRunRecord): string {
  return run.id;
}

function formatDateTime(
  value: Date | string | undefined,
  notSet: string,
): string {
  if (!value) {
    return notSet;
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return String(value);
  }

  return DATE_TIME_FORMATTER.format(date);
}

function formatMetric(value: number | undefined): string {
  if (typeof value !== 'number') {
    return '-';
  }

  return (
    value >= 1000 ? METRIC_FORMATTER_COMPACT : METRIC_FORMATTER_STANDARD
  ).format(value);
}

function formatPercent(value: number | undefined): string {
  if (typeof value !== 'number') {
    return '-';
  }

  return `${value.toFixed(2)}%`;
}

function getBriefTitle(
  brief: ContentRunBrief | undefined,
  untitled: string,
): string {
  return brief?.angle ?? brief?.hypothesis ?? brief?.sourceId ?? untitled;
}

function getTimelineSteps(
  run: ContentRunRecord,
  translate: ReturnType<typeof useTranslations>,
): TimelineStep[] {
  const hasBrief = Boolean(run.brief);
  const hasVariants = Boolean(run.variants?.length);
  const hasPublish = Boolean(run.publish);
  const hasAnalytics = Boolean(run.analyticsSummary);
  const hasRecommendations = Boolean(run.recommendations?.length);
  const hasError = Boolean(run.error);

  return [
    {
      description: hasBrief
        ? translate('timeline.captured')
        : translate('timeline.waiting'),
      key: 'brief',
      label: translate('timeline.brief'),
      state: hasBrief ? 'complete' : 'pending',
    },
    {
      description: hasVariants
        ? translate('timeline.variantCount', {
            count: run.variants?.length ?? 0,
          })
        : translate('timeline.queued'),
      key: 'variants',
      label: translate('timeline.remix'),
      state: hasVariants ? 'complete' : hasBrief ? 'current' : 'pending',
    },
    {
      description: hasPublish
        ? translate('timeline.publishSaved')
        : translate('timeline.notPublished'),
      key: 'publish',
      label: translate('timeline.publish'),
      state: hasPublish ? 'complete' : hasVariants ? 'current' : 'pending',
    },
    {
      description: hasAnalytics
        ? translate('timeline.performanceAttached')
        : translate('timeline.noSyncYet'),
      key: 'analytics',
      label: translate('timeline.analytics'),
      state: hasAnalytics ? 'complete' : hasPublish ? 'current' : 'pending',
    },
    {
      description: hasError
        ? translate('timeline.needsReview')
        : hasRecommendations
          ? translate('timeline.actionCount', {
              count: run.recommendations?.length ?? 0,
            })
          : translate('timeline.pending'),
      key: 'actions',
      label: translate('timeline.next'),
      state: hasError ? 'error' : hasRecommendations ? 'complete' : 'pending',
    },
  ];
}

function getStepClasses(state: TimelineStep['state']): string {
  if (state === 'complete') {
    return 'bg-success/10 text-success shadow-border';
  }

  if (state === 'current') {
    return 'bg-info/10 text-info shadow-border';
  }

  if (state === 'error') {
    return 'bg-destructive/10 text-destructive shadow-border';
  }

  return 'bg-muted text-foreground/70 shadow-border';
}

function Panel({
  as: Tag = 'div',
  children,
  className,
}: {
  as?: 'div' | 'article';
  children: ReactNode;
  className?: string;
}) {
  return (
    <Tag className={`rounded-md bg-muted shadow-border ${className ?? ''}`}>
      {children}
    </Tag>
  );
}

function Section({
  children,
  icon,
  title,
}: {
  children: ReactNode;
  icon: ReactNode;
  title: string;
}) {
  return (
    <section>
      <Card padding={CardPadding.LG} gap={CardGap.NONE}>
        <div className="mb-4 flex items-center gap-2">
          <span className="flex size-8 items-center justify-center rounded-md bg-tertiary text-foreground/80 shadow-border">
            {icon}
          </span>
          <h2 className="text-sm font-semibold">{title}</h2>
        </div>
        {children}
      </Card>
    </section>
  );
}

function DetailRow({ label, value }: { label: string; value?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 border-border border-t py-3 first:border-t-0">
      <dt className="text-xs text-foreground/50">{label}</dt>
      <dd className="max-w-[70%] text-right text-sm text-foreground/90">
        {value ?? '-'}
      </dd>
    </div>
  );
}

function BriefSection({ brief }: { brief?: ContentRunBrief }) {
  const translate = useTranslations('pages.contentRuns');

  if (!brief) {
    return <EmptyState title={translate('noBriefHasBeenAttached')} />;
  }

  return (
    <div className="space-y-4">
      <dl>
        <DetailRow label={translate('angle')} value={brief.angle} />
        <DetailRow label={translate('audience')} value={brief.audience} />
        <DetailRow label={translate('hypothesis')} value={brief.hypothesis} />
        <DetailRow label={translate('channelFit')} value={brief.channelFit} />
        <DetailRow label={translate('risk')} value={brief.risk} />
        <DetailRow
          label={translate('confidence')}
          value={
            typeof brief.confidence === 'number'
              ? formatPercent(brief.confidence * 100)
              : undefined
          }
        />
      </dl>
      {brief.evidence?.length ? (
        <div className="grid gap-2">
          {brief.evidence.map((item) => (
            <Panel key={item} className="px-3 py-2 text-sm text-foreground/80">
              {item}
            </Panel>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function VariantsSection({ variants }: { variants?: ContentRunVariant[] }) {
  const translate = useTranslations('pages.contentRuns');

  if (!variants?.length) {
    return <EmptyState title={translate('noRemixVariantsHaveBeen')} />;
  }

  return (
    <div className="grid gap-3 md:grid-cols-2">
      {variants.map((variant) => (
        <Panel as="article" key={variant.id} className="p-4">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Badge variant="secondary">{variant.format ?? variant.type}</Badge>
            <PlatformBadge
              platform={variant.platform}
              size={ComponentSize.SM}
            />
            {variant.status ? (
              <Badge variant="secondary">{variant.status}</Badge>
            ) : null}
          </div>
          <h3 className="text-sm font-medium">{variant.angle ?? variant.id}</h3>
          {variant.hypothesis ? (
            <p className="mt-2 text-sm text-foreground/70">
              {variant.hypothesis}
            </p>
          ) : null}
          {variant.content ? (
            <p className="mt-3 line-clamp-4 text-sm text-foreground/80">
              {variant.content}
            </p>
          ) : null}
        </Panel>
      ))}
    </div>
  );
}

function PublishSection({ publish }: { publish?: ContentRunPublishContext }) {
  const translate = useTranslations('pages.contentRuns');

  if (!publish) {
    return <EmptyState title={translate('noPublishContextHasBeen')} />;
  }

  return (
    <div className="grid gap-3">
      <Panel as="article" className="p-4">
        <dl>
          <DetailRow label={translate('platform')} value={publish.platform} />
          <DetailRow label={translate('channel')} value={publish.channel} />
          <DetailRow label={translate('variant')} value={publish.variantId} />
          <DetailRow
            label={translate('experiment')}
            value={publish.experimentId}
          />
          <DetailRow
            label={translate('scheduled')}
            value={formatDateTime(publish.scheduledFor, translate('notSet'))}
          />
          <DetailRow
            label={translate('published')}
            value={formatDateTime(publish.publishedAt, translate('notSet'))}
          />
          <DetailRow
            label={translate('posts')}
            value={publish.postIds?.length ? publish.postIds.join(', ') : '-'}
          />
        </dl>
      </Panel>
    </div>
  );
}

function AnalyticsSection({
  analytics,
}: {
  analytics?: ContentRunAnalyticsSummary;
}) {
  const translate = useTranslations('pages.contentRuns');

  if (!analytics) {
    return <EmptyState title={translate('noAnalyticsSummaryHasBeen')} />;
  }

  return (
    <div className="grid gap-3">
      <MetricCardGrid columns={4}>
        <MetricCard
          label={translate('impressions')}
          size="sm"
          value={formatMetric(analytics.impressions)}
        />
        <MetricCard
          label={translate('engagements')}
          size="sm"
          value={formatMetric(analytics.engagements)}
        />
        <MetricCard
          label={translate('engagementRate')}
          size="sm"
          value={formatPercent(analytics.engagementRate)}
        />
        <MetricCard
          label={translate('winningVariant')}
          size="xs"
          value={analytics.winningVariantId ?? '-'}
        />
      </MetricCardGrid>
      {analytics.summary ? (
        <p className="text-sm text-foreground/80">{analytics.summary}</p>
      ) : null}
      {analytics.topSignals?.length ? (
        <div className="grid gap-2">
          {analytics.topSignals.map((signal) => (
            <Panel
              key={signal}
              className="px-3 py-2 text-sm text-foreground/80"
            >
              {signal}
            </Panel>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function RecommendationsSection({
  recommendations,
}: {
  recommendations?: ContentRunRecommendation[];
}) {
  const translate = useTranslations('pages.contentRuns');

  if (!recommendations?.length) {
    return <EmptyState title={translate('noRecommendedActionsHaveBeen')} />;
  }

  return (
    <div className="grid gap-3">
      {keyListItems(recommendations, (recommendation) =>
        JSON.stringify(recommendation),
      ).map(({ item: recommendation, key }) => (
        <Panel as="article" key={key} className="p-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">{recommendation.type}</Badge>
            {typeof recommendation.confidence === 'number' ? (
              <Badge variant="secondary">
                {formatPercent(recommendation.confidence * 100)}
              </Badge>
            ) : null}
          </div>
          <h3 className="mt-3 text-sm font-medium">
            {recommendation.action ?? translate('reviewRecommendation')}
          </h3>
          {recommendation.rationale ? (
            <p className="mt-2 text-sm text-foreground/70">
              {recommendation.rationale}
            </p>
          ) : null}
        </Panel>
      ))}
    </div>
  );
}

function TimelinePanel({ run }: { run: ContentRunRecord }) {
  const translate = useTranslations('pages.contentRuns');

  const steps = useMemo(
    () => getTimelineSteps(run, translate),
    [run, translate],
  );

  return (
    <aside>
      <Card padding={CardPadding.LG} gap={CardGap.NONE}>
        <h2 className="text-sm font-semibold">{translate('lifecycle')}</h2>
        <div className="mt-4 space-y-3">
          {steps.map((step) => (
            <div
              key={step.key}
              className={`rounded-md px-3 py-3 ${getStepClasses(step.state)}`}
            >
              <div className="flex items-center justify-between gap-3">
                <span className="text-sm font-medium">{step.label}</span>
                {step.state === 'complete' ? (
                  <CircleCheck className="size-4" />
                ) : step.state === 'error' ? (
                  <TriangleAlert className="size-4" />
                ) : (
                  <Clock className="size-4" />
                )}
              </div>
              <p className="mt-1 text-xs opacity-75">{step.description}</p>
            </div>
          ))}
        </div>
      </Card>
    </aside>
  );
}

function NavigationPanel({
  isRemixing,
  onCreateRemixPack,
}: {
  isRemixing: boolean;
  onCreateRemixPack: () => void;
}) {
  const translate = useTranslations('pages.contentRuns');

  const { href } = useOrgUrl();
  const links = [
    {
      href: href(APP_ROUTES.AUTOMATION.CONTENT_RUNS),
      label: translate('allContentRuns'),
      icon: CirclePlay,
    },
    {
      href: href(APP_ROUTES.PUBLISHING.OVERVIEW),
      label: translate('publish'),
      icon: Send,
    },
    {
      href: href('/analytics/posts'),
      label: translate('analytics'),
      icon: ChartColumn,
    },
  ];

  return (
    <aside>
      <Card padding={CardPadding.LG} gap={CardGap.NONE}>
        <h2 className="text-sm font-semibold">
          {translate('actionsAndViews')}
        </h2>
        <div className="mt-4 grid gap-2">
          <Button
            ariaLabel={translate('createRemixPackFromThis')}
            className="w-full justify-between"
            isLoading={isRemixing}
            onClick={onCreateRemixPack}
            variant={ButtonVariant.SECONDARY}
            withWrapper={false}
          >
            <span className="flex items-center gap-2">
              <Sparkles className="size-4" />

              {translate('createRemixPack')}
            </span>
          </Button>
          {links.map((item) => {
            const Icon = item.icon;
            return (
              <Button
                asChild
                key={item.href}
                className="w-full justify-between"
                variant={ButtonVariant.SECONDARY}
                withWrapper={false}
              >
                <Link href={item.href}>
                  <span className="flex items-center gap-2">
                    <Icon className="size-4" />
                    {item.label}
                  </span>
                  <span aria-hidden="true">&gt;</span>
                </Link>
              </Button>
            );
          })}
        </div>
      </Card>
    </aside>
  );
}

export default function ContentRunDetailPage({
  runId,
}: ContentRunDetailPageProps) {
  const translate = useTranslations('pages.contentRuns');

  const [isRemixing, setIsRemixing] = useState(false);
  const [remixError, setRemixError] = useState<string | null>(null);
  const getContentRunsService = useAuthedService((token: string) =>
    ContentRunsService.getInstance(token),
  );
  // Cached per viewer and run: coming back to a run paints it at once and
  // refreshes it in the background.
  const queryClient = useQueryClient();
  const runKey = ['content-run', runId] as const;
  const runQuery = useAuthedQuery({
    enabled: Boolean(runId),
    queryFn: (service, signal) => service.findOne(runId, signal),
    queryKey: runKey,
    service: (token: string) => ContentRunsService.getInstance(token),
  });
  const run = runQuery.data ?? null;

  const handleCreateRemixPack = async () => {
    setIsRemixing(true);
    setRemixError(null);

    try {
      const service = await getContentRunsService();
      const updated = await service.createRemixPack(runId);
      // A read still in flight would land the older run after this write.
      await queryClient.cancelQueries({ queryKey: runKey });
      queryClient.setQueriesData<ContentRunRecord>(
        { queryKey: runKey },
        updated,
      );
    } catch {
      setRemixError(translate('remixPackCouldNotBe'));
    } finally {
      setIsRemixing(false);
    }
  };

  // A failed background refresh keeps the run on screen; the error replaces
  // it only when nothing was loaded.
  if (!run && runQuery.isPending) {
    return (
      <Container>
        <Card padding={CardPadding.XL}>
          <div className="text-sm text-foreground/60">
            {translate('loadingContentRun')}
          </div>
        </Card>
      </Container>
    );
  }

  if (!run) {
    return (
      <Container>
        <Alert variant="destructive">{translate('contentRunCouldNotBe')}</Alert>
      </Container>
    );
  }

  return (
    <Container>
      <div className="flex flex-col gap-6">
        <header>
          <Card padding={CardPadding.LG} gap={CardGap.NONE}>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="secondary">{run.status ?? 'unknown'}</Badge>
              <Badge variant="secondary">
                {run.skillSlug ?? 'content-run'}
              </Badge>
              {run.source ? (
                <Badge variant="secondary">{run.source}</Badge>
              ) : null}
            </div>
            <div className="mt-4 flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
              <div>
                <h2 className="text-2xl font-semibold">
                  {getBriefTitle(run.brief, translate('untitledRun'))}
                </h2>
                <p className="mt-2 text-sm text-foreground/60">
                  {getRunId(run)}
                </p>
              </div>
              <dl className="grid gap-3 text-sm sm:grid-cols-3">
                <div>
                  <dt className="text-xs text-muted-foreground">
                    {translate('created')}
                  </dt>
                  <dd className="mt-1 text-foreground/80">
                    {formatDateTime(run.createdAt, translate('notSet'))}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">
                    {translate('credits')}
                  </dt>
                  <dd className="mt-1 text-foreground/80">
                    {formatMetric(run.creditsUsed)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">
                    {translate('duration')}
                  </dt>
                  <dd className="mt-1 text-foreground/80">
                    {run.duration ? `${run.duration}ms` : '-'}
                  </dd>
                </div>
              </dl>
            </div>
          </Card>
        </header>

        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
          <main className="grid gap-5">
            <Section
              title={translate('sourceBrief')}
              icon={<FileText className="size-4" />}
            >
              <BriefSection brief={run.brief} />
            </Section>

            <Section
              title={translate('remixVariants')}
              icon={<Sparkles className="size-4" />}
            >
              <VariantsSection variants={run.variants} />
            </Section>

            <Section
              title={translate('publishEvents')}
              icon={<Send className="size-4" />}
            >
              <PublishSection publish={run.publish} />
            </Section>

            <Section
              title={translate('analyticsSummary')}
              icon={<ChartColumn className="size-4" />}
            >
              <AnalyticsSection analytics={run.analyticsSummary} />
            </Section>

            <Section
              title={translate('recommendedNextActions')}
              icon={<RefreshCw className="size-4" />}
            >
              <RecommendationsSection recommendations={run.recommendations} />
            </Section>
          </main>

          <div className="grid content-start gap-5">
            <TimelinePanel run={run} />
            {remixError ? (
              <Alert variant="destructive">{remixError}</Alert>
            ) : null}
            <NavigationPanel
              isRemixing={isRemixing}
              onCreateRemixPack={handleCreateRemixPack}
            />
          </div>
        </div>
      </div>
    </Container>
  );
}
