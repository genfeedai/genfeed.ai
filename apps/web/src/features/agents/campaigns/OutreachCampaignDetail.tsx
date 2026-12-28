'use client';

import { useRegisterBreadcrumbLeaf } from '@genfeedai/contexts/ui/breadcrumb-leaf-context';
import {
  ButtonVariant,
  CampaignPlatform,
  CampaignStatus,
  CampaignType,
} from '@genfeedai/contracts';
import {
  evaluateOutreachCapability,
  isOutreachPairExecutable,
} from '@genfeedai/contracts/api-types/contracts/outreach-capabilities.contract';
import type { CollectionOverflowAction } from '@genfeedai/props/ui/collection/collection.props';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import KPISection from '@ui/kpi/kpi-section/KPISection';
import Container from '@ui/layout/container/Container';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import SubbarOverflowMenu from '@ui/layout/subbar-overflow-menu/SubbarOverflowMenu';
import Loading from '@ui/loading/default/Loading';
import AutoPagination from '@ui/navigation/pagination/auto-pagination/AutoPagination';
import { Alert, AlertDescription, AlertTitle } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { ArrowLeft, Check, Pause, Play, Rocket } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import RecordFactLine from '@/components/record-detail/RecordFactLine';
import CampaignNeedsYou from './CampaignNeedsYou';
import { getCampaignPrimaryActionKind } from './campaign-primary-action.helper';
import OutreachCampaignAddTargets from './OutreachCampaignAddTargets';
import OutreachCampaignTargetsTable from './OutreachCampaignTargetsTable';
import { buildOutreachCampaignFacts } from './outreach-campaign-detail-facts.helper';
import { useOutreachCampaignDetail } from './useOutreachCampaignDetail';

const OUTREACH_PLATFORM_LABELS: Record<CampaignPlatform, string> = {
  [CampaignPlatform.TWITTER]: 'Twitter / X',
  [CampaignPlatform.REDDIT]: 'Reddit',
  [CampaignPlatform.INSTAGRAM]: 'Instagram',
};

const CAMPAIGN_KPI_PLACEHOLDERS = [
  { labelKey: 'total', value: '-' },
  { labelKey: 'pending', value: '-' },
  { labelKey: 'processing', value: '-' },
  { labelKey: 'replied', value: '-' },
  { labelKey: 'skipped', value: '-' },
  { labelKey: 'failed', value: '-' },
];

export default function OutreachCampaignDetail() {
  const translateText = useTranslations('pages.outreachCampaign.detail');

  const translate = useTranslations('pages.outreachCampaign');
  const translateTotal = useTranslations('ui.listTotals');
  const {
    campaign,
    handleAddDmRecipients,
    handleAddUrls,
    handleBack,
    handleCompleteCampaign,
    handlePauseCampaign,
    handleStartCampaign,
    isAddingUrls,
    isLoading,
    isRefreshing,
    isStartingCampaign,
    loadCampaign,
    setUrlInput,
    targetStats,
    pageTotals,
    targets,
    urlInput,
  } = useOutreachCampaignDetail();
  useRegisterBreadcrumbLeaf(campaign?.id ?? '', campaign?.label);

  const pairEvaluation = campaign
    ? evaluateOutreachCapability({
        campaignType: campaign.campaignType,
        platform: campaign.platform,
      })
    : null;
  const isPairExecutable = pairEvaluation
    ? isOutreachPairExecutable(pairEvaluation)
    : false;
  const unavailableReasonId = 'outreach-campaign-unavailable-reason';

  // Resume when paused, Pause when running, Start for a never-run draft.
  // Complete moves into the overflow menu alongside every other action.
  const primaryActionKind = campaign
    ? getCampaignPrimaryActionKind(campaign.status)
    : null;
  const primary = useMemo(() => {
    switch (primaryActionKind) {
      case 'pause':
        return (
          <Button
            icon={<Pause className="size-4" />}
            label={translate('pause')}
            onClick={handlePauseCampaign}
            variant={ButtonVariant.DEFAULT}
          />
        );
      case 'resume':
      case 'start':
        return (
          <Button
            aria-describedby={
              isPairExecutable ? undefined : unavailableReasonId
            }
            aria-disabled={isPairExecutable ? undefined : true}
            icon={<Play className="size-4" />}
            isDisabled={isStartingCampaign}
            label={translate(
              primaryActionKind === 'resume' ? 'resume' : 'start',
            )}
            onClick={() => {
              if (!isPairExecutable) {
                return;
              }
              handleStartCampaign();
            }}
            variant={ButtonVariant.DEFAULT}
          />
        );
      default:
        return undefined;
    }
  }, [
    handlePauseCampaign,
    handleStartCampaign,
    isPairExecutable,
    isStartingCampaign,
    primaryActionKind,
    translate,
  ]);

  const overflow = useMemo<CollectionOverflowAction[]>(() => {
    if (!campaign || campaign.status === CampaignStatus.COMPLETED) {
      return [];
    }
    return [
      {
        icon: <Check className="size-4" />,
        id: 'complete',
        label: translate('complete'),
        onSelect: handleCompleteCampaign,
      },
    ];
  }, [campaign, handleCompleteCampaign, translate]);

  if (!isLoading && !campaign) {
    return (
      <Container label={translate('fallbackTitle')} icon={Rocket}>
        <EmptyState
          surface="card"
          title={translate('notFoundTitle')}
          action={{
            icon: ArrowLeft,
            label: translate('backToSequences'),
            onClick: handleBack,
          }}
        />
      </Container>
    );
  }

  const kpiItems = campaign
    ? [
        {
          label: translateText('total'),
          value: targetStats.total,
        },
        {
          label: translateText('pending'),
          value: targetStats.pending,
        },
        {
          label: translateText('processing'),
          value: targetStats.processing,
          tone: 'warning' as const,
        },
        {
          label: translateText('replied'),
          value: targetStats.replied,
          tone: 'success' as const,
        },
        ...(campaign.campaignType === CampaignType.DM_OUTREACH
          ? [
              {
                label: translateText('dmsSent'),
                value: campaign.totalDmsSent || 0,
                tone: 'success' as const,
              },
            ]
          : []),
        {
          label: translateText('skipped'),
          value: targetStats.skipped,
        },
        {
          label: translateText('failed'),
          value: targetStats.failed,
          tone: 'destructive' as const,
        },
      ]
    : CAMPAIGN_KPI_PLACEHOLDERS.map(({ labelKey, value }) => ({
        label: translateText(labelKey),
        value,
      }));

  return (
    <Container
      label={campaign?.label ?? translate('fallbackTitle')}
      icon={Rocket}
      refresh={
        <ButtonRefresh
          onClick={() => void loadCampaign()}
          isRefreshing={isRefreshing}
        />
      }
      overflow={<SubbarOverflowMenu actions={overflow} />}
      right={primary ? <SubbarControls primaryAction={primary} /> : undefined}
    >
      <div className="space-y-6">
        {campaign && !isPairExecutable && pairEvaluation ? (
          <Alert id={unavailableReasonId} role="status">
            <AlertTitle>{pairEvaluation.ui.headline}</AlertTitle>
            <AlertDescription>{pairEvaluation.ui.body}</AlertDescription>
          </Alert>
        ) : null}

        {campaign ? (
          <>
            <RecordFactLine
              facts={buildOutreachCampaignFacts(
                campaign,
                OUTREACH_PLATFORM_LABELS[campaign.platform],
                translate(`statusOptions.${campaign.status}`),
              )}
            />

            <CampaignNeedsYou
              isExecuting={isStartingCampaign}
              isPaused={campaign.status === CampaignStatus.PAUSED}
              onResume={isPairExecutable ? handleStartCampaign : undefined}
              pausedDescription={translate('needsYou.pausedDescription')}
              resumeLabel={translate('needsYou.resume')}
              title={translate('needsYou.title')}
            />
          </>
        ) : null}

        <KPISection
          title={translateText('targetStatistics')}
          gridCols={{ desktop: 6, mobile: 2 }}
          items={kpiItems}
          isLoading={isLoading}
        />

        {campaign ? (
          <>
            <OutreachCampaignAddTargets
              campaignType={campaign.campaignType}
              isUnavailable={!isPairExecutable}
              urlInput={urlInput}
              isAddingUrls={isAddingUrls}
              unavailableReason={
                isPairExecutable ? undefined : pairEvaluation?.ui.body
              }
              onUrlInputChange={setUrlInput}
              onAddUrls={handleAddUrls}
              onAddDmRecipients={handleAddDmRecipients}
            />

            <OutreachCampaignTargetsTable
              campaignType={campaign.campaignType}
              targets={targets}
              isRefreshing={isRefreshing}
            />

            <AutoPagination
              showTotal
              totalLabel={translateTotal('targets', {
                count: pageTotals.totalDocs,
              })}
              totals={pageTotals}
            />
          </>
        ) : (
          <Loading
            className="py-20"
            data-testid="outreach-campaign-body-skeleton"
            layout="block"
            size="2xl"
            tone="primary"
          />
        )}
      </div>
    </Container>
  );
}
