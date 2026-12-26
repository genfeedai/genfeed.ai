import { useBrand } from '@contexts/user/brand-context/brand-context';
import {
  ButtonSize,
  ButtonVariant,
  TargetExecutionState,
  WorkflowExecutionStatus,
} from '@genfeedai/contracts';
import {
  APP_ROUTES,
  createBrandAppRoute,
  createOrganizationAppRoute,
} from '@genfeedai/contracts/constants';
import type { ICredential } from '@genfeedai/contracts/interfaces';
import {
  getPublishingPostHref,
  getPublishingReleaseHref,
} from '@helpers/content/posts.helper';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useCollectionScope } from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { WorkflowExecutionsService } from '@services/automation/workflow-executions.service';
import { ReleaseGroupsService } from '@services/content/release-groups.service';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';

import { MetricSummary } from '@ui/card/metric-card/MetricCard';
import { ListRow } from '@ui/lists/list-row/ListRow';
import {
  credentialToSocialConnection,
  isVisibleCredentialRow,
} from '@ui/modals/brands/brand/ModalBrand.types';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import DateText from '@ui/time/DateText';
import { Text } from '@ui/typography/text';
import { ArrowRight, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo } from 'react';
import { WorkspaceSurface } from '@/components/overview/WorkspaceSurface';
import AccountCell from '@/features/brands/components/integrations/AccountCell';
import { useConnectorsModalHref } from '@/features/connectors/modal/use-connectors-modal';
import type {
  OperationalHomeSectionsProps,
  PublishingSurfaceProps,
} from '@/features/home/props/operational-home-sections.props';
import WorkspaceActivitySurface from '@/features/home/workspace-activity-surface';
import {
  EmptyLine,
  ErrorLine,
  SurfaceTitleLink,
} from '@/features/home/workspace-surface-parts';
import PublishingContentChannels from '@/features/posts/library/publishing-content-channels';
import { createPublishingContentAccounts } from '@/features/posts/library/publishing-content-library.helpers';
import {
  badgeVariantForTone,
  releaseStatusBadge,
} from '@/features/posts/shared/release-status.helpers';
import { useIsSuperAdmin } from '@/hooks/auth/use-is-super-admin/use-is-super-admin';
import { useOverviewBootstrap } from '@/hooks/data/overview/use-overview-bootstrap';
import { useWorkflowExecutions } from '@/hooks/data/workflow-executions/use-workflow-executions';
import AttentionQueue from './attention-queue';
import {
  getCredentialBadge,
  needsAttentionCredential,
  summarizeUpcomingSchedule,
  type UpcomingScheduleDay,
} from './operational-home.helpers';
import { useHomePublications } from './use-home-publications';

const CREDENTIAL_ROW_LIMIT = 5;
const UPCOMING_SCHEDULE_DAYS = 7;

function toLocalDayKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

function formatScheduleDayLabel(date: Date, index: number): string {
  if (index === 0) {
    return 'today';
  }

  return date.toLocaleDateString('en-US', { weekday: 'short' });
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
  const isSuperAdmin = useIsSuperAdmin();
  const getExecutionsService = useAuthedService((token: string) =>
    WorkflowExecutionsService.getInstance(token),
  );
  const handleResolve = async (ids: string[]) => {
    try {
      const service = await getExecutionsService();
      const results = await Promise.allSettled(
        ids.map((id) => service.setAdminFailureResolved(id, true)),
      );
      const failed = results.filter((result) => result.status === 'rejected');
      if (failed.length < ids.length) {
        await refreshExecutions();
      }
      if (failed.length > 0) {
        throw new Error('Some runs were not marked as resolved');
      }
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
  // Workspace Activity is the operator surface for this feed.
  const activityHref = brandSlug
    ? createBrandAppRoute(orgSlug, brandSlug, APP_ROUTES.WORKSPACE.ACTIVITY)
    : createOrganizationAppRoute(orgSlug, APP_ROUTES.WORKSPACE.ACTIVITY);

  return (
    <div
      className="flex flex-col gap-4"
      data-testid="operational-home-sections"
    >
      <AttentionQueue
        brandSlug={brandSlug}
        credentials={accountCredentials}
        failedExecutions={failedExecutions}
        isError={
          isError || isWorkflowExecutionsError || Boolean(credentialsError)
        }
        isLoading={isLoading || areExecutionsLoading || credentialsLoading}
        key={brandId}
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
