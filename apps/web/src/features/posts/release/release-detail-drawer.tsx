'use client';

import { ContextSidebarPanel } from '@contexts/ui/context-sidebar-context';
import { ButtonSize, ButtonVariant, ReleaseStatus } from '@genfeedai/contracts';
import type { AccountHealthSummary } from '@genfeedai/contracts/interfaces';
import { resolveAuthToken } from '@helpers/auth/auth.helper';
import { getPublishingPostHref } from '@helpers/content/posts.helper';
import { stripHtmlToPlainText } from '@helpers/security/strip-html.helper';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { useResetOnChange } from '@hooks/utils/use-reset-on-change/use-reset-on-change';
import { logger } from '@services/core/logger.service';
import { CredentialsService } from '@services/organization/credentials.service';
import { CopyButton } from '@ui/buttons/CopyButton';
import { Alert, AlertActions, AlertTitle } from '@ui/primitives/alert';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import {
  DefinitionDetail,
  DefinitionList,
  DefinitionRow,
  DefinitionTerm,
} from '@ui/primitives/definition-list';
import {
  Activity,
  ArrowUpRight,
  BarChart3,
  Eye,
  SlidersHorizontal,
} from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import SidebarViews from '@/components/sidebar-views/SidebarViews';
import type { ReleaseDrawerView } from '@/features/posts/props/release-drawer.props';
import { RELEASE_RESUME_ACTION } from '@/features/posts/release/release-actions';
import ReleaseAnalyticsTable from '@/features/posts/release/release-analytics-table';
import ReleaseDetailsView from '@/features/posts/release/release-details-view';
import ReleaseHistoryView from '@/features/posts/release/release-history-view';
import ReleasePreviewPanel from '@/features/posts/release/release-preview-panel';
import {
  badgeVariantForTone,
  releaseStatusBadge,
  releaseTargets,
  releaseTimeline,
} from '@/features/posts/shared/release-status.helpers';
import type { ReleaseDetailDrawerProps } from '@/props/publisher/release-calendar.props';
import { formatInstant } from './format-instant';

const RELEASE_VIEWS = [
  { icon: Eye, id: 'preview' },
  { icon: SlidersHorizontal, id: 'details' },
  { icon: BarChart3, id: 'analytics' },
  { icon: Activity, id: 'history' },
] as const satisfies readonly { icon: typeof Eye; id: ReleaseDrawerView }[];

export default function ReleaseDetailDrawer({
  brandId,
  error,
  onAddChannel,
  onChangeCampaign,
  onClose,
  onCompleteManualPost,
  onRescheduleRelease,
  onRescheduleTarget,
  onResumeRelease,
  onRetryTarget,
  onSkipManualPost,
  pendingAction,
  reconnectHref,
  release,
  seriesControls,
}: ReleaseDetailDrawerProps): React.JSX.Element {
  const translate = useTranslations('pages.publishing.release');
  const { href } = useOrgUrl();
  const { getToken } = useAuthIdentity();
  const [accountHealth, setAccountHealth] = useState<AccountHealthSummary[]>(
    [],
  );
  const [activeView, setActiveView] = useState<ReleaseDrawerView>('preview');

  // Only reset the open view when the drawer points at a *different* release;
  // a mutation-triggered refetch of the same release should not yank the
  // reader off Details or Analytics back to the preview.
  useResetOnChange([release?.id], () => {
    setActiveView('preview');
  });

  // The drawer owns its own account-health lookup so every caller (calendar,
  // rail) can hand it a brandId without also wiring a credentials fetch.
  // use-effect-audit: ignore abortable request
  useEffect(() => {
    const controller = new AbortController();

    async function loadAccountHealth() {
      if (!brandId) {
        setAccountHealth([]);
        return;
      }
      try {
        const token = (await resolveAuthToken(getToken)) ?? '';
        if (controller.signal.aborted) {
          return;
        }
        const service = CredentialsService.getInstance(token);
        const summaries = await service.listBrandAccountHealth(brandId);
        if (!controller.signal.aborted) {
          setAccountHealth(summaries);
        }
      } catch (fetchError) {
        if (fetchError instanceof Error && fetchError.name === 'AbortError') {
          return;
        }
        if (!controller.signal.aborted) {
          logger.error(
            'Failed to load release drawer account health',
            fetchError,
          );
        }
      }
    }

    void loadAccountHealth();

    return () => controller.abort();
  }, [brandId, getToken]);

  const isPending = pendingAction !== null;
  const targets = releaseTargets(release);
  const statusBadge = release ? releaseStatusBadge(release) : null;
  const timeline = release ? releaseTimeline(release) : null;
  const isPaused = release?.status === ReleaseStatus.PAUSED;
  const previewTitle =
    stripHtmlToPlainText(release?.title) || translate('untitledPost');
  const editorHref = release
    ? href(getPublishingPostHref(targets[0]?.id ?? release.id))
    : null;

  if (!release) {
    return (
      <ContextSidebarPanel onClose={onClose} selection={null}>
        {null}
      </ContextSidebarPanel>
    );
  }

  const channelCount = translate('channelCount', { count: targets.length });

  return (
    <ContextSidebarPanel
      onClose={onClose}
      selection={{
        id: release.id,
        kind: 'post',
        origin: 'user',
        title: previewTitle,
      }}
    >
      <SidebarViews
        activeView={activeView}
        label={translate('views.label')}
        onViewChange={setActiveView}
        testId="release-view-switcher"
        views={RELEASE_VIEWS.map(({ icon, id }) => ({
          icon,
          id,
          label: translate(`views.${id}`),
        }))}
      />

      <div className="flex flex-col" data-testid="release-detail-panel">
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
          {statusBadge ? (
            <Badge shape="text" variant={badgeVariantForTone(statusBadge.tone)}>
              {statusBadge.label}
            </Badge>
          ) : null}
          <div
            className="flex min-w-0 items-center gap-2"
            data-testid="release-summary"
          >
            <Badge variant="outline">{channelCount}</Badge>
            {timeline ? (
              <DefinitionList className="min-w-0" variant="properties">
                <DefinitionRow>
                  <DefinitionTerm variant="muted">
                    {translate(`summary.${timeline.kind}`)}
                  </DefinitionTerm>
                  <DefinitionDetail className="truncate" variant="compact">
                    <time dateTime={timeline.at}>
                      {formatInstant(timeline.at)}
                    </time>
                  </DefinitionDetail>
                </DefinitionRow>
              </DefinitionList>
            ) : null}
          </div>
          <div className="ml-auto flex items-center gap-1">
            <CopyButton
              copiedLabel={translate('views.linkCopied')}
              label={translate('views.copyLink')}
              value={() => window.location.href}
              withWrapper={false}
            />
            {editorHref ? (
              <Button
                asChild
                size={ButtonSize.SM}
                variant={ButtonVariant.SECONDARY}
                withWrapper={false}
              >
                <Link data-testid="release-open-post" href={editorHref}>
                  {translate('openPost')}
                  <ArrowUpRight className="size-3.5" />
                </Link>
              </Button>
            ) : null}
          </div>
        </div>

        {error || isPaused ? (
          <div className="space-y-3 px-4 pt-4">
            {error ? <Alert variant="destructive">{error}</Alert> : null}

            {isPaused ? (
              <Alert role="status" variant="warning">
                <AlertTitle>{translate('pausedHold')}</AlertTitle>
                {onResumeRelease ? (
                  <AlertActions>
                    <Button
                      isDisabled={isPending}
                      isLoading={pendingAction === RELEASE_RESUME_ACTION}
                      label={translate('resume')}
                      onClick={onResumeRelease}
                      size={ButtonSize.SM}
                    />
                  </AlertActions>
                ) : null}
              </Alert>
            ) : null}
          </div>
        ) : null}

        {activeView === 'preview' ? (
          <ReleasePreviewPanel key={release.id} release={release} />
        ) : null}
        {activeView === 'details' ? (
          <ReleaseDetailsView
            accountHealth={accountHealth}
            brandId={brandId}
            editorHref={editorHref}
            onAddChannel={onAddChannel}
            onChangeCampaign={onChangeCampaign}
            onCompleteManualPost={onCompleteManualPost}
            onRescheduleRelease={onRescheduleRelease}
            onRescheduleTarget={onRescheduleTarget}
            onRetryTarget={onRetryTarget}
            onSkipManualPost={onSkipManualPost}
            pendingAction={pendingAction}
            reconnectHref={reconnectHref}
            release={release}
            seriesControls={seriesControls}
          />
        ) : null}
        {activeView === 'history' ? (
          <ReleaseHistoryView release={release} />
        ) : null}
        {activeView === 'analytics' ? (
          <div className="p-4">
            <section className="space-y-3">
              <h3 className="font-medium text-foreground">
                {translate('analytics.title')}
              </h3>
              <ReleaseAnalyticsTable comparison={release.analyticsComparison} />
            </section>
          </div>
        ) : null}
      </div>
    </ContextSidebarPanel>
  );
}
