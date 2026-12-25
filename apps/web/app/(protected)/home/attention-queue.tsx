'use client';

import {
  ButtonSize,
  ButtonVariant,
  ComponentSize,
  formatPlatformLabel,
  normalizeReviewDecision,
  ReviewDecision,
} from '@genfeedai/contracts';
import {
  APP_ROUTES,
  createBrandAppRoute,
  createOrganizationAppRoute,
  createPublishingApprovalsRoute,
} from '@genfeedai/contracts/constants';
import type { IWorkflowExecution } from '@genfeedai/contracts/interfaces';
import { getWorkflowExecutionLabel } from '@genfeedai/helpers/automation/workflow-execution.helper';
import CollectionItemActions from '@ui/collection/CollectionItemActions';
import PlatformBadge from '@ui/display/platform-badge/PlatformBadge';
import { ListRow } from '@ui/lists/list-row/ListRow';
import { credentialToSocialConnection } from '@ui/modals/brands/brand/ModalBrand.types';
import { Button } from '@ui/primitives/button';
import { StatusDot } from '@ui/primitives/status-dot';
import DateText from '@ui/time/DateText';
import { Check } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { WorkspaceSurface } from '@/components/overview/WorkspaceSurface';
import { getConnectionLabel } from '@/features/brands/components/integrations/account-connection-status.util';
import { useConnectorsModalHref } from '@/features/connectors/modal/use-connectors-modal';
import type {
  AttentionQueueProps,
  FailedWorkflowGroup,
  FailedWorkflowRowProps,
  ReviewInboxItem,
} from '@/features/home/props/operational-home-sections.props';
import {
  failureMessageKey,
  getExecutionTimestamp,
} from '@/features/home/workflow-run-presentation';
import {
  EmptyLine,
  ErrorLine,
  SurfaceTitleLink,
} from '@/features/home/workspace-surface-parts';
import OpenRunButton from './open-run-button';
import { needsAttentionCredential } from './operational-home.helpers';

const ROW_LIMIT = 5;
const WORKFLOW_UNAVAILABLE_LABEL = 'Workflow unavailable';
const ROW_TEST_ID = 'operational-home-needs-you-row';

function isAwaitingReview(item: ReviewInboxItem): boolean {
  return normalizeReviewDecision(item.reviewDecision) === ReviewDecision.UNSET;
}

/** One group per workflow. Runs arrive newest first and keep that order. */
function groupFailedRuns(
  executions: IWorkflowExecution[],
): FailedWorkflowGroup[] {
  const groups = new Map<string, FailedWorkflowGroup>();
  for (const execution of executions) {
    const label = getWorkflowExecutionLabel(
      execution,
      WORKFLOW_UNAVAILABLE_LABEL,
    );
    const key = `${execution.workflowId ?? ''}:${label}`;
    const group = groups.get(key);
    if (group) {
      group.runs.push(execution);
    } else {
      groups.set(key, { key, label, latest: execution, runs: [execution] });
    }
  }
  return [...groups.values()];
}

function RowDot({ tone }: { tone: 'destructive' | 'muted' | 'warning' }) {
  return <StatusDot className="self-center" tone={tone} />;
}

function FailedWorkflowRow({
  group,
  onResolve,
  runHref,
}: FailedWorkflowRowProps) {
  const translate = useTranslations('common');
  const runsId = useId();
  const [isExpanded, setIsExpanded] = useState(false);
  const [isResolving, setIsResolving] = useState(false);
  const { label, latest, runs } = group;
  const latestReason = failureMessageKey(latest);

  return (
    <div
      className="border-b border-border last:border-b-0"
      data-testid={ROW_TEST_ID}
    >
      <ListRow
        className="border-b-0"
        density="compact"
        description={translate(latestReason)}
        leading={<RowDot tone="destructive" />}
        meta={
          <>
            <DateText
              emptyLabel={translate('home.timeUnavailable')}
              value={getExecutionTimestamp(latest)}
            />
            {runs.length > 1 ? (
              <Button
                aria-controls={isExpanded ? runsId : undefined}
                aria-expanded={isExpanded}
                onClick={() => setIsExpanded(!isExpanded)}
                size={ButtonSize.INLINE}
                variant={ButtonVariant.LINK}
                withWrapper={false}
              >
                {translate(
                  isExpanded
                    ? 'home.approvals.hideRuns'
                    : 'home.approvals.showRuns',
                )}
              </Button>
            ) : null}
          </>
        }
        title={translate('home.approvals.workflowFailedCount', {
          count: runs.length,
          workflow: label,
        })}
        trailing={
          <CollectionItemActions
            overflow={
              onResolve
                ? [
                    {
                      icon: <Check aria-hidden="true" />,
                      id: 'resolve',
                      isDisabled: isResolving,
                      label: translate('home.approvals.markResolved', {
                        count: runs.length,
                      }),
                      onSelect: async () => {
                        setIsResolving(true);
                        try {
                          await onResolve(runs.map((run) => run.id));
                        } finally {
                          setIsResolving(false);
                        }
                      },
                    },
                  ]
                : []
            }
            primary={
              <OpenRunButton
                href={runHref(latest.id)}
                label={translate('home.approvals.openLatest', {
                  count: runs.length,
                })}
                variant={ButtonVariant.SECONDARY}
              />
            }
          />
        }
      />
      {isExpanded ? (
        <ul className="pb-2 pl-9 pr-4 sm:pl-10 sm:pr-5" id={runsId}>
          {runs.map((run) => {
            const reason = failureMessageKey(run);
            return (
              <li
                className="flex items-center gap-3 text-xs text-muted-foreground"
                key={run.id}
              >
                <DateText
                  className="shrink-0"
                  emptyLabel={translate('home.timeUnavailable')}
                  value={getExecutionTimestamp(run)}
                />
                <span className="min-w-0 flex-1 truncate">
                  {reason === latestReason ? null : translate(reason)}
                </span>
                <OpenRunButton
                  href={runHref(run.id)}
                  label={translate('home.approvals.openItem')}
                />
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * What waits on the user, one row per problem: a workflow with all its failed
 * runs, an account that lost its connection, and every post ready to review.
 */
export default function AttentionQueue({
  brandSlug,
  credentials,
  failedExecutions,
  isError,
  isLoading,
  onResolve,
  onRetry,
  orgSlug,
  reviewInbox,
}: AttentionQueueProps) {
  const translate = useTranslations('common');
  const [isExpanded, setIsExpanded] = useState(false);
  const credentialsHref = useConnectorsModalHref()('socials');

  const brandHref = (route: string) =>
    brandSlug
      ? createBrandAppRoute(orgSlug, brandSlug, route)
      : createOrganizationAppRoute(orgSlug, APP_ROUTES.SETTINGS.BRANDS);
  const reviewHref = brandHref(APP_ROUTES.PUBLISHING.APPROVALS);
  const runHref = (executionId: string) =>
    brandHref(
      `${APP_ROUTES.AUTOMATION.RUNS}/${encodeURIComponent(executionId)}`,
    );

  const failedGroups = groupFailedRuns(failedExecutions);
  const lostCredentials = credentials.filter(needsAttentionCredential);
  const reviewItems = reviewInbox.recentItems.filter(isAwaitingReview);
  // The bootstrap samples reviews. The full inbox can contain more.
  const reviewCount = Math.max(reviewInbox.readyCount, reviewItems.length);
  const onlyReview = reviewCount === 1 ? reviewItems[0] : undefined;
  const reviewPlatforms = [
    ...new Set(reviewItems.flatMap((item) => item.platform ?? [])),
  ];
  const hasBlockingItem = failedGroups.length + lostCredentials.length > 0;

  const rows = [
    ...failedGroups.map((group) => (
      <FailedWorkflowRow
        group={group}
        key={`failed-${group.key}`}
        onResolve={onResolve}
        runHref={runHref}
      />
    )),
    ...lostCredentials.map((credential) => (
      <ListRow
        data-testid={ROW_TEST_ID}
        density="compact"
        description={
          formatPlatformLabel(credential.platform) ?? credential.platform
        }
        key={`credential-${credential.id}`}
        leading={<RowDot tone="warning" />}
        title={translate('home.approvals.accountNeedsReconnect', {
          account: getConnectionLabel(credentialToSocialConnection(credential)),
        })}
        trailing={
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
        }
      />
    )),
    ...(reviewCount > 0
      ? [
          <ListRow
            data-testid={ROW_TEST_ID}
            density="compact"
            description={onlyReview?.summary}
            key="reviews"
            leading={<RowDot tone="muted" />}
            meta={
              reviewPlatforms.length > 0
                ? reviewPlatforms.map((platform) => (
                    <PlatformBadge
                      key={platform}
                      platform={platform}
                      showLabel={false}
                      size={ComponentSize.SM}
                    />
                  ))
                : undefined
            }
            title={translate('home.approvals.readyToReview', {
              count: reviewCount,
            })}
            trailing={
              <Button
                asChild
                size={ButtonSize.SM}
                variant={ButtonVariant.SECONDARY}
                withWrapper={false}
              >
                <Link
                  href={
                    onlyReview
                      ? brandHref(
                          createPublishingApprovalsRoute({
                            item: onlyReview.id,
                            run: onlyReview.turboRunId,
                          }),
                        )
                      : reviewHref
                  }
                >
                  {translate('home.approvals.review')}
                </Link>
              </Button>
            }
          />,
        ]
      : []),
  ];
  const hasAttention =
    !isLoading && !isError && Boolean(brandSlug) && rows.length > 0;

  return (
    <WorkspaceSurface
      data-testid="operational-home-needs-you"
      density="compact"
      flush
      isLoading={isLoading}
      title={
        <span className="flex items-center gap-2">
          {hasBlockingItem ? (
            translate('home.approvals.title')
          ) : (
            <SurfaceTitleLink href={reviewHref}>
              {translate('home.approvals.title')}
            </SurfaceTitleLink>
          )}
          {hasAttention ? (
            <>
              <span
                aria-hidden="true"
                className="font-normal tabular-nums text-muted-foreground"
                data-testid="operational-home-needs-you-count"
              >
                {rows.length}
              </span>
              <span className="sr-only">
                {translate('home.approvals.count', { count: rows.length })}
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
      ) : rows.length === 0 ? (
        isError ? null : (
          <EmptyLine description={translate('home.approvals.empty')} />
        )
      ) : (
        <div>
          {isExpanded ? rows : rows.slice(0, ROW_LIMIT)}
          {rows.length > ROW_LIMIT ? (
            <div className="px-4 py-2">
              <Button
                aria-expanded={isExpanded}
                onClick={() => setIsExpanded(!isExpanded)}
                size={ButtonSize.SM}
                variant={ButtonVariant.GHOST}
                withWrapper={false}
              >
                {isExpanded
                  ? translate('home.approvals.showLess')
                  : translate('home.approvals.showMore', {
                      count: rows.length - ROW_LIMIT,
                    })}
              </Button>
            </div>
          ) : null}
        </div>
      )}
    </WorkspaceSurface>
  );
}
