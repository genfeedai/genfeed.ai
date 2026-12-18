import { useBrand } from '@contexts/user/brand-context/brand-context';
import {
  ButtonSize,
  ButtonVariant,
  ComponentSize,
  normalizeReviewDecision,
  ReviewDecision,
  TargetExecutionState,
  WorkflowExecutionStatus,
} from '@genfeedai/contracts';
import {
  APP_ROUTES,
  createBrandAppRoute,
  createOrganizationAppRoute,
  createPublishingApprovalsRoute,
} from '@genfeedai/contracts/constants';
import type {
  ICredential,
  IWorkflowExecution,
} from '@genfeedai/contracts/interfaces';
import { getWorkflowExecutionLabel } from '@genfeedai/helpers/automation/workflow-execution.helper';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import {
  getPublishingPostHref,
  getPublishingReleaseHref,
} from '@helpers/content/posts.helper';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useCollectionScope } from '@hooks/navigation/use-collection-scope/use-collection-scope';
import type { OverviewBootstrapPayload } from '@services/auth/auth.service';
import { WorkflowExecutionsService } from '@services/automation/workflow-executions.service';
import { ReleaseGroupsService } from '@services/content/release-groups.service';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { TurboRunsService } from '@services/turbo/turbo-runs.service';
import { MetricSummary } from '@ui/card/metric-card/MetricCard';
import PlatformBadge from '@ui/display/platform-badge/PlatformBadge';
import VideoPlayer from '@ui/display/video-player/VideoPlayer';
import { ListRow } from '@ui/lists/list-row/ListRow';
import {
  credentialToSocialConnection,
  isVisibleCredentialRow,
} from '@ui/modals/brands/brand/ModalBrand.types';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import DateText from '@ui/time/DateText';
import { Text } from '@ui/typography/text';
import { ArrowRight, Check, RefreshCw, TriangleAlert } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import { WorkspaceSurface } from '@/components/overview/WorkspaceSurface';
import AccountCell from '@/features/brands/components/integrations/AccountCell';
import { useConnectorsModalHref } from '@/features/connectors/modal/use-connectors-modal';
import type {
  NeedsYouItem,
  OperationalHomeSectionsProps,
  PublishingSurfaceProps,
  ReviewInboxItem,
} from '@/features/home/props/operational-home-sections.props';
import {
  failureMessageKey,
  getExecutionTimestamp,
} from '@/features/home/workflow-run-presentation';
import WorkspaceActivitySurface from '@/features/home/workspace-activity-surface';
import {
  EmptyLine,
  ErrorLine,
  SurfaceTitleLink,
} from '@/features/home/workspace-surface-parts';
import PublishingContentChannels from '@/features/posts/library/publishing-content-channels';
import { createPublishingContentAccounts } from '@/features/posts/library/publishing-content-library.helpers';
import PublishingPostHoverPreview from '@/features/posts/library/publishing-post-hover-preview';
import {
  badgeVariantForTone,
  releaseStatusBadge,
} from '@/features/posts/shared/release-status.helpers';
import { useIsSuperAdmin } from '@/hooks/auth/use-is-super-admin/use-is-super-admin';
import { useOverviewBootstrap } from '@/hooks/data/overview/use-overview-bootstrap';
import { useWorkflowExecutions } from '@/hooks/data/workflow-executions/use-workflow-executions';
import OpenRunButton from './open-run-button';
import {
  getCredentialBadge,
  needsAttentionCredential,
  summarizeUpcomingSchedule,
  type UpcomingScheduleDay,
} from './operational-home.helpers';
import { useHomePublications } from './use-home-publications';

const CREDENTIAL_ROW_LIMIT = 5;
const NEEDS_YOU_LIMIT = 5;
const WORKFLOW_UNAVAILABLE_LABEL = 'Workflow unavailable';
const UPCOMING_SCHEDULE_DAYS = 7;

function toLocalDayKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

function isAwaitingReview(item: ReviewInboxItem): boolean {
  return normalizeReviewDecision(item.reviewDecision) === ReviewDecision.UNSET;
}

function buildNeedsYouItems({
  credentials,
  failedExecutions,
  reviewInbox,
}: {
  credentials: ICredential[];
  failedExecutions: IWorkflowExecution[];
  reviewInbox: OverviewBootstrapPayload['reviewInbox'];
}): { hasBlockingItem: boolean; items: NeedsYouItem[]; total: number } {
  const reviewItems: NeedsYouItem[] = reviewInbox.recentItems
    .filter(isAwaitingReview)
    .map((item) => ({
      item,
      key: `review-${item.id}`,
      type: 'review',
    }));
  const failedItems: NeedsYouItem[] = failedExecutions.map((execution) => ({
    execution,
    key: `failed-${execution.id}`,
    type: 'failed',
  }));
  const credentialItems: NeedsYouItem[] = credentials
    .filter(needsAttentionCredential)
    .map((credential) => ({
      credential,
      key: `credential-${credential.id}`,
      type: 'credential',
    }));
  const blockingItems = [...failedItems, ...credentialItems];
  // The bootstrap samples reviews. The full inbox can contain more.

  return {
    hasBlockingItem: blockingItems.length > 0,
    items: [...blockingItems, ...reviewItems],
    total:
      blockingItems.length +
      Math.max(reviewInbox.readyCount, reviewItems.length),
  };
}

function formatScheduleDayLabel(date: Date, index: number): string {
  if (index === 0) {
    return 'today';
  }

  return date.toLocaleDateString('en-US', { weekday: 'short' });
}

function NeedsYouSurface({
  brandSlug,
  credentials,
  failedExecutions,
  isError,
  isLoading,
  onApprove,
  onResolve,
  onRetry,
  orgSlug,
  reviewInbox,
}: {
  brandSlug?: string;
  credentials: ICredential[];
  failedExecutions: IWorkflowExecution[];
  isError: boolean;
  isLoading: boolean;
  onApprove: (item: ReviewInboxItem) => Promise<void>;
  onResolve?: (id: string) => Promise<void>;
  onRetry: () => Promise<void>;
  orgSlug: string;
  reviewInbox: OverviewBootstrapPayload['reviewInbox'];
}) {
  const translate = useTranslations('common');
  const [expanded, setExpanded] = useState(false);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [approvingItemId, setApprovingItemId] = useState<string | null>(null);
  const brandSetupHref = createOrganizationAppRoute(
    orgSlug,
    APP_ROUTES.SETTINGS.BRANDS,
  );
  const reviewHref = brandSlug
    ? createBrandAppRoute(orgSlug, brandSlug, APP_ROUTES.PUBLISHING.APPROVALS)
    : brandSetupHref;
  const reviewItemHref = (item: ReviewInboxItem) =>
    brandSlug
      ? createBrandAppRoute(
          orgSlug,
          brandSlug,
          createPublishingApprovalsRoute({
            run: item.turboRunId,
            item: item.id,
          }),
        )
      : brandSetupHref;
  const runHref = (executionId: string) =>
    brandSlug
      ? createBrandAppRoute(
          orgSlug,
          brandSlug,
          `${APP_ROUTES.AUTOMATION.RUNS}/${encodeURIComponent(executionId)}`,
        )
      : brandSetupHref;
  const credentialsHref = useConnectorsModalHref()('socials');
  const {
    hasBlockingItem,
    items: needsYouItems,
    total: needsYouTotal,
  } = buildNeedsYouItems({
    credentials,
    failedExecutions,
    reviewInbox,
  });
  const hasAttention =
    !isLoading && !isError && Boolean(brandSlug) && needsYouTotal > 0;

  const visibleItems = expanded
    ? needsYouItems
    : needsYouItems.slice(0, NEEDS_YOU_LIMIT);
  const handleApprove = async (item: ReviewInboxItem) => {
    setApprovingItemId(item.id);
    try {
      await onApprove(item);
    } finally {
      setApprovingItemId(null);
    }
  };

  return (
    <WorkspaceSurface
      data-testid="operational-home-needs-you"
      isLoading={isLoading}
      density="compact"
      flush
      tone={
        hasAttention ? (hasBlockingItem ? 'critical' : 'attention') : 'default'
      }
      title={
        <span className="flex items-center gap-2">
          {hasAttention ? (
            <TriangleAlert
              aria-hidden="true"
              className={cn(
                'size-4 shrink-0',
                hasBlockingItem ? 'text-destructive' : 'text-warning',
              )}
              data-testid="operational-home-needs-you-alert"
            />
          ) : null}
          <SurfaceTitleLink href={reviewHref}>
            {translate('home.approvals.title')}
          </SurfaceTitleLink>
          {hasAttention ? (
            <>
              <Badge
                aria-hidden="true"
                data-testid="operational-home-needs-you-count"
                isSolid
                shape="pill"
                size="sm"
                value={needsYouTotal}
                variant={hasBlockingItem ? 'destructive' : 'warning'}
              />
              <span className="sr-only">
                {translate('home.approvals.count', { count: needsYouTotal })}
              </span>
            </>
          ) : null}
        </span>
      }
    >
      {isError ? (
        <ErrorLine
          description={translate('home.approvals.unavailable')}
          onRetry={onRetry}
        />
      ) : null}
      {!brandSlug ? (
        <EmptyLine description={translate('home.approvals.addBrand')} />
      ) : needsYouTotal === 0 ? (
        isError ? null : (
          <EmptyLine description={translate('home.approvals.empty')} />
        )
      ) : (
        <div>
          {visibleItems.map((needsYouItem) => {
            if (needsYouItem.type === 'review') {
              const { item } = needsYouItem;
              const isApproving = approvingItemId === item.id;

              return (
                <PublishingPostHoverPreview
                  className="border-b border-border last:border-b-0"
                  key={needsYouItem.key}
                  postId={item.postId}
                  target={{
                    id: item.id,
                    caption: item.summary,
                    platform: item.platform ?? 'social',
                    media: item.mediaUrl
                      ? [
                          {
                            id: item.id,
                            kind:
                              item.format === 'video' ||
                              item.format === 'short_video'
                                ? 'video'
                                : 'image',
                            url: item.mediaUrl,
                          },
                        ]
                      : [],
                  }}
                >
                  <ListRow
                    className="border-b-0"
                    data-testid="operational-home-needs-you-row"
                    density="compact"
                    leading={
                      item.mediaUrl ? (
                        <span className="relative block size-10 overflow-hidden rounded-md bg-card shadow-border">
                          {item.format === 'video' ||
                          item.format === 'short_video' ? (
                            <VideoPlayer
                              className="size-full"
                              src={`${item.mediaUrl.split('#')[0]}#t=0.001`}
                              config={{
                                muted: true,
                                controls: false,
                                loop: false,
                                preload: 'metadata',
                                playsInline: true,
                              }}
                              mediaProps={{ tabIndex: -1 }}
                              mediaClassName="object-cover"
                            />
                          ) : (
                            <Image
                              alt=""
                              className="object-cover"
                              fill
                              sizes="40px"
                              src={item.mediaUrl}
                            />
                          )}
                        </span>
                      ) : null
                    }
                    meta={
                      <span className="flex flex-wrap items-center gap-2">
                        {item.platform ? (
                          <PlatformBadge
                            platform={item.platform}
                            showLabel={false}
                            size={ComponentSize.SM}
                          />
                        ) : null}
                        <span>{item.format}</span>
                      </span>
                    }
                    title={
                      <Link
                        aria-label={`Open ${item.summary}`}
                        className="block truncate hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                        href={reviewItemHref(item)}
                      >
                        {item.summary}
                      </Link>
                    }
                    trailing={
                      <div className="flex items-center gap-2">
                        <Badge casing="normal" variant="secondary">
                          {translate('home.approvals.readyToReview')}
                        </Badge>
                        <Button
                          ariaLabel={translate('home.approvals.approve')}
                          className="size-8"
                          disabled={isApproving}
                          isLoading={isApproving}
                          onClick={() => {
                            void handleApprove(item);
                          }}
                          size={ButtonSize.ICON}
                          tooltip={translate('home.approvals.approvePost')}
                          variant={ButtonVariant.GHOST}
                          withWrapper={false}
                        >
                          <Check aria-hidden="true" className="size-4" />
                        </Button>
                      </div>
                    }
                  />
                </PublishingPostHoverPreview>
              );
            }

            if (needsYouItem.type === 'failed') {
              const { execution } = needsYouItem;

              return (
                <ListRow
                  data-testid="operational-home-needs-you-row"
                  density="compact"
                  description={translate(failureMessageKey(execution))}
                  key={needsYouItem.key}
                  meta={
                    <>
                      <span>{translate('home.approvals.pastRun')}</span>
                      <DateText
                        emptyLabel={translate('home.timeUnavailable')}
                        value={getExecutionTimestamp(execution)}
                      />
                      {onResolve ? (
                        <Button
                          disabled={resolvingId !== null}
                          isLoading={resolvingId === execution.id}
                          onClick={async () => {
                            setResolvingId(execution.id);
                            try {
                              await onResolve(execution.id);
                            } finally {
                              setResolvingId(null);
                            }
                          }}
                          size={ButtonSize.SM}
                          variant={ButtonVariant.GHOST}
                          withWrapper={false}
                        >
                          {translate('home.approvals.markResolved')}
                        </Button>
                      ) : null}
                    </>
                  }
                  title={getWorkflowExecutionLabel(
                    execution,
                    WORKFLOW_UNAVAILABLE_LABEL,
                  )}
                  trailing={
                    <div className="flex items-center gap-2">
                      <Badge status="failed" />
                      <OpenRunButton
                        href={runHref(execution.id)}
                        label={translate('home.approvals.openItem')}
                      />
                    </div>
                  }
                />
              );
            }

            const { credential } = needsYouItem;
            const badge = getCredentialBadge(credential);

            return (
              <ListRow
                data-testid="operational-home-needs-you-row"
                density="compact"
                key={needsYouItem.key}
                title={
                  <AccountCell
                    connection={credentialToSocialConnection(credential)}
                  />
                }
                trailing={
                  <div className="flex items-center gap-2">
                    <Badge status={badge.status} />
                    <Button
                      asChild
                      size={ButtonSize.SM}
                      variant={ButtonVariant.SECONDARY}
                      withWrapper={false}
                    >
                      <Link href={credentialsHref}>
                        {translate('home.credentials.reconnect')}
                      </Link>
                    </Button>
                  </div>
                }
              />
            );
          })}
          {needsYouTotal > needsYouItems.length ||
          needsYouItems.length > NEEDS_YOU_LIMIT ? (
            <div className="flex flex-wrap items-center gap-2 px-4 py-2">
              {needsYouItems.length > NEEDS_YOU_LIMIT ? (
                <Button
                  aria-expanded={expanded}
                  onClick={() => setExpanded(!expanded)}
                  size={ButtonSize.SM}
                  variant={ButtonVariant.GHOST}
                  withWrapper={false}
                >
                  {expanded
                    ? translate('home.approvals.showLess')
                    : translate('home.approvals.showMore', {
                        count: needsYouItems.length - NEEDS_YOU_LIMIT,
                      })}
                </Button>
              ) : null}
              {needsYouTotal > needsYouItems.length ? (
                <Link
                  className="text-sm font-medium hover:underline"
                  href={reviewHref}
                >
                  {translate('home.approvals.allReviews')}
                </Link>
              ) : null}
            </div>
          ) : null}
        </div>
      )}
    </WorkspaceSurface>
  );
}

function UpcomingScheduleBlock({
  brandId,
  brandSlug,
  orgSlug,
}: {
  brandId?: string;
  brandSlug?: string;
  orgSlug: string;
}) {
  const translate = useTranslations('common');
  // The window starts today, so a new day is a new read.
  const windowDay = toLocalDayKey(new Date());
  const scheduleQuery = useAuthedQuery<
    ReleaseGroupsService,
    UpcomingScheduleDay[]
  >({
    enabled: Boolean(brandSlug),
    queryFn: async (service, signal) => {
      const windowStart = new Date();
      windowStart.setHours(0, 0, 0, 0);
      const windowEnd = new Date(windowStart);
      windowEnd.setDate(windowEnd.getDate() + UPCOMING_SCHEDULE_DAYS);

      try {
        // Same scheduler read model the publish calendar queries — the window
        // filter narrows releases, the target filter narrows to live sends.
        const releases = await service.findAllPages(
          {
            ...(brandId ? { brandId } : {}),
            endDate: windowEnd.toISOString(),
            executionState: [TargetExecutionState.SCHEDULED],
            startDate: windowStart.toISOString(),
          },
          signal,
        );
        return summarizeUpcomingSchedule(
          releases,
          windowStart,
          UPCOMING_SCHEDULE_DAYS,
        );
      } catch (error) {
        if (!signal.aborted) {
          logger.error('Failed to load the upcoming schedule', error);
        }
        throw error;
      }
    },
    queryKey: ['home-upcoming-schedule', brandId ?? null, windowDay],
    service: (token: string) => ReleaseGroupsService.getInstance(token),
  });
  const { refetch: refetchSchedule } = scheduleQuery;
  const scheduleDays = scheduleQuery.data ?? null;
  const isError = scheduleQuery.isError;

  const refresh = useCallback(async () => {
    await refetchSchedule();
  }, [refetchSchedule]);

  const brandSetupHref = createOrganizationAppRoute(
    orgSlug,
    APP_ROUTES.SETTINGS.BRANDS,
  );
  const calendarHref = brandSlug
    ? createBrandAppRoute(orgSlug, brandSlug, APP_ROUTES.PUBLISHING.CALENDAR)
    : brandSetupHref;
  const totalScheduled =
    scheduleDays?.reduce((total, day) => total + day.count, 0) ?? 0;

  if (
    !brandSlug ||
    (!isError && scheduleDays !== null && totalScheduled === 0)
  ) {
    return null;
  }

  return (
    <div
      className="flex flex-col gap-3 border-t border-border px-4 py-4 sm:px-5"
      data-testid="operational-home-upcoming"
    >
      <div className="flex items-center justify-between gap-3">
        <Text as="p" variant="eyebrow">
          {translate('home.schedule.title')}
        </Text>
        <Button asChild size={ButtonSize.SM} variant={ButtonVariant.GHOST}>
          <Link href={calendarHref}>
            {translate('home.schedule.open')}
            <ArrowRight aria-hidden="true" className="size-3.5" />
          </Link>
        </Button>
      </div>

      {isError ? (
        <div
          className="flex flex-wrap items-center gap-3 border-l-2 border-destructive py-1 pl-3 text-sm text-foreground/70"
          role="alert"
        >
          <span className="min-w-0 flex-1">
            {translate('home.schedule.unavailable')}
          </span>
          <Button
            aria-label={translate('home.schedule.retry')}
            onClick={() => {
              void refresh();
            }}
            size={ButtonSize.SM}
            variant={ButtonVariant.GHOST}
            withWrapper={false}
          >
            <RefreshCw aria-hidden="true" className="size-3.5" />
          </Button>
        </div>
      ) : scheduleDays === null ? null : (
        <MetricSummary
          data-testid="upcoming-schedule-summary"
          items={[
            {
              label: translate('home.schedule.scheduled'),
              value: String(totalScheduled),
            },
            ...scheduleDays.map((day, index) => ({
              label: formatScheduleDayLabel(day.date, index),
              value: String(day.count),
            })),
          ]}
        />
      )}
    </div>
  );
}

function PublishingSurface({
  brandId,
  brandSlug,
  publications,
  isError,
  isLoading,
  onRetry,
  orgSlug,
}: PublishingSurfaceProps) {
  const translate = useTranslations('common');
  const translatePosts = useTranslations('pages.posts.list');
  const brandSetupHref = createOrganizationAppRoute(
    orgSlug,
    APP_ROUTES.SETTINGS.BRANDS,
  );
  const postsHref = brandSlug
    ? createBrandAppRoute(orgSlug, brandSlug, APP_ROUTES.PUBLISHING.OVERVIEW)
    : brandSetupHref;

  return (
    <WorkspaceSurface
      className="h-full"
      data-testid="operational-home-publishing"
      isLoading={isLoading}
      density="compact"
      flush
      title={
        <SurfaceTitleLink href={postsHref}>
          {translate('home.publishing.title')}
        </SurfaceTitleLink>
      }
    >
      {isError ? (
        <ErrorLine
          description={translate('home.publishing.unavailable')}
          onRetry={onRetry}
        />
      ) : !brandSlug ? (
        <EmptyLine description={translate('home.publishing.addBrand')} />
      ) : (
        <>
          {publications.length === 0 ? (
            <EmptyLine description={translate('home.publishing.empty')} />
          ) : (
            <div>
              {publications.map((publication) => {
                const badge = releaseStatusBadge(publication);
                const targets = Array.isArray(publication.targets)
                  ? publication.targets
                  : [];
                const firstTarget = targets[0];
                const accounts = createPublishingContentAccounts(
                  targets.map((target) => target.credential),
                );
                return (
                  <ListRow
                    density="compact"
                    key={publication.id}
                    href={createBrandAppRoute(
                      orgSlug,
                      brandSlug,
                      firstTarget
                        ? getPublishingPostHref(firstTarget.id)
                        : getPublishingReleaseHref(publication.id),
                    )}
                    leading={
                      <PublishingContentChannels
                        accounts={accounts}
                        channels={targets.map((target) => target.platform)}
                      />
                    }
                    meta={
                      <DateText
                        emptyLabel={translate('home.timeUnavailable')}
                        value={publication.updatedAt ?? publication.createdAt}
                      />
                    }
                    title={publication.title || translatePosts('untitled')}
                    trailing={
                      <Badge variant={badgeVariantForTone(badge.tone)}>
                        {badge.label}
                      </Badge>
                    }
                  />
                );
              })}
            </div>
          )}
          {brandId && (
            <UpcomingScheduleBlock
              brandId={brandId}
              brandSlug={brandSlug}
              orgSlug={orgSlug}
            />
          )}
        </>
      )}
    </WorkspaceSurface>
  );
}

function CredentialHealthSurface({
  brandSlug,
  credentials,
  isError,
  isLoading,
  onRetry,
}: {
  brandSlug?: string;
  credentials: ICredential[];
  isError: boolean;
  isLoading: boolean;
  onRetry: () => Promise<void>;
}) {
  const translate = useTranslations('common');
  const translateSocial = useTranslations('pages.brandSocialMedia');
  const accountsHref = useConnectorsModalHref()('socials');

  return (
    <WorkspaceSurface
      className="h-full"
      data-testid="operational-home-credentials"
      isLoading={isLoading}
      loadingLabel={translate('home.credentials.loading')}
      density="compact"
      flush
      title={
        <SurfaceTitleLink href={accountsHref}>
          {translate('home.credentials.title')}
        </SurfaceTitleLink>
      }
    >
      {isError ? (
        <ErrorLine
          description={translate('home.credentials.unavailable')}
          onRetry={onRetry}
        />
      ) : credentials.length > 0 &&
        credentials.every(needsAttentionCredential) ? (
        <EmptyLine description={translate('home.credentials.attentionAbove')} />
      ) : credentials.length === 0 ? (
        <div className="flex flex-col items-start gap-3 px-4 py-3 sm:px-5">
          <p className="text-sm text-muted-foreground">
            {translate('home.credentials.empty')}
          </p>
          <Button asChild size={ButtonSize.SM} variant={ButtonVariant.DEFAULT}>
            <Link href={accountsHref}>
              {brandSlug
                ? translateSocial('connectAccount')
                : translate('home.credentials.addBrand')}
              <ArrowRight aria-hidden="true" className="size-3.5" />
            </Link>
          </Button>
        </div>
      ) : (
        <div>
          {credentials
            .filter((credential) => !needsAttentionCredential(credential))
            .slice(0, CREDENTIAL_ROW_LIMIT)
            .map((credential) => {
              const badge = getCredentialBadge(credential);

              return (
                <ListRow
                  density="compact"
                  key={credential.id}
                  title={
                    <AccountCell
                      connection={credentialToSocialConnection(credential)}
                    />
                  }
                  trailing={<Badge status={badge.status} />}
                />
              );
            })}
        </div>
      )}
    </WorkspaceSurface>
  );
}

export default function OperationalHomeSections({
  brandSlug: requestedBrandSlug,
  orgSlug,
}: OperationalHomeSectionsProps) {
  const translate = useTranslations('common');
  const {
    organizationId,
    credentials,
    credentialsError,
    credentialsLoading,
    refreshBrands,
  } = useBrand();
  // Undefined on the org-level home, where no brand is selected in the URL.
  const { brandId: collectionBrandId } = useCollectionScope();
  const brandId = requestedBrandSlug ? collectionBrandId : undefined;
  const brandSlug = brandId ? requestedBrandSlug : undefined;
  const { isError, isLoading, refresh, reviewInbox } = useOverviewBootstrap({
    brandId: collectionBrandId,
  });
  const {
    executions,
    isLoading: isWorkflowExecutionsLoading,
    refresh: refreshExecutions,
    isError: isWorkflowExecutionsError,
  } = useWorkflowExecutions(
    { brandId, limit: 20, sort: '-createdAt' },
    { organizationId, enabled: Boolean(brandId) },
  );
  const areExecutionsLoading = Boolean(brandId) && isWorkflowExecutionsLoading;
  const publishing = useHomePublications(organizationId, brandId);
  const notifications = useMemo(() => NotificationsService.getInstance(), []);
  const getTurboRunsService = useAuthedService((token: string) =>
    TurboRunsService.getInstance(token),
  );
  const isSuperAdmin = useIsSuperAdmin();
  const getExecutionsService = useAuthedService((token: string) =>
    WorkflowExecutionsService.getInstance(token),
  );
  const handleResolve = async (id: string) => {
    try {
      const service = await getExecutionsService();
      await service.setAdminFailureResolved(id, true);
      await refreshExecutions();
    } catch {
      notifications.error(translate('home.approvals.resolveError'));
    }
  };
  const failedExecutions = executions.filter(
    (execution) =>
      execution.status === WorkflowExecutionStatus.FAILED &&
      !execution.failureResolvedAt,
  );
  // Abandoned OAuth attempts (no identity, never connected) are not accounts;
  // the integrations page hides them and so must every home surface.
  const accountCredentials = useMemo(
    () =>
      credentials.filter(
        (credential) =>
          credential.brandId === brandId && isVisibleCredentialRow(credential),
      ),
    [brandId, credentials],
  );
  const refreshOperationalState = useCallback(async () => {
    await Promise.all([refresh(), refreshExecutions(), refreshBrands()]);
  }, [refresh, refreshExecutions, refreshBrands]);
  const handleApproveReviewItem = useCallback(
    async (item: ReviewInboxItem) => {
      try {
        const service = await getTurboRunsService();
        await service.itemAction(item.turboRunId, {
          action: 'approve',
          itemIds: [item.id],
        });
        await refresh();
      } catch (error) {
        logger.error('Approve review item failed', error);
        notifications.error(translate('home.approvals.approveError'));
      }
    },
    [getTurboRunsService, notifications, refresh, translate],
  );
  // Workspace Activity is the operator surface for this feed.
  const activityHref = brandSlug
    ? createBrandAppRoute(orgSlug, brandSlug, APP_ROUTES.WORKSPACE.ACTIVITY)
    : createOrganizationAppRoute(orgSlug, APP_ROUTES.WORKSPACE.ACTIVITY);

  return (
    <div
      className="flex flex-col gap-4"
      data-testid="operational-home-sections"
    >
      <NeedsYouSurface
        brandSlug={brandSlug}
        credentials={accountCredentials}
        failedExecutions={failedExecutions}
        isError={
          isError || isWorkflowExecutionsError || Boolean(credentialsError)
        }
        isLoading={isLoading || areExecutionsLoading || credentialsLoading}
        key={brandId}
        onApprove={handleApproveReviewItem}
        onResolve={isSuperAdmin ? handleResolve : undefined}
        onRetry={refreshOperationalState}
        orgSlug={orgSlug}
        reviewInbox={reviewInbox}
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <PublishingSurface
          brandId={brandId}
          brandSlug={brandSlug}
          publications={publishing.publications}
          isError={publishing.isError}
          isLoading={publishing.isLoading}
          onRetry={publishing.refresh}
          orgSlug={orgSlug}
        />
        <CredentialHealthSurface
          brandSlug={brandSlug}
          credentials={accountCredentials}
          isError={Boolean(credentialsError)}
          isLoading={credentialsLoading}
          onRetry={refreshBrands}
        />
      </div>

      <WorkspaceActivitySurface
        activityHref={activityHref}
        orgSlug={orgSlug}
        brandSlug={brandSlug}
      />
    </div>
  );
}
