'use client';

import {
  ButtonSize,
  ButtonVariant,
  CardPadding,
  CardVariant,
} from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import {
  type AdPack,
  AdsChannel,
  AdsPlatform,
  type AdsResearchDetail,
  type AdsResearchItem,
  type AdsResearchPlatform,
  type CampaignLaunchPrep,
} from '@genfeedai/contracts/interfaces';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { useResetOnChange } from '@hooks/utils/use-reset-on-change/use-reset-on-change';
import Card from '@ui/card/Card';
import MetricCard from '@ui/cards/metric-card/MetricCard';
import { Alert } from '@ui/primitives/alert';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { Label } from '@ui/primitives/label';
import { Textarea } from '@ui/primitives/textarea';
import { Bookmark, ExternalLink, Rocket, Sparkles, Wrench } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useIsAppAvailable } from '@/components/shell/use-available-rail-apps';

import { formatMetric } from './ads-metric.helpers';

type SelectedAdRef = {
  adAccountId?: string;
  channel?: AdsChannel;
  credentialId?: string;
  id: string;
  loginCustomerId?: string;
  platform?: AdsResearchPlatform;
  source: 'public' | 'my_accounts';
  savedAdId?: string;
};

type SummaryMetricCardProps = {
  label: string;
  value: string;
};

function SummaryMetricCard({ label, value }: SummaryMetricCardProps) {
  return <MetricCard label={label} size="sm" value={value} />;
}

type AdPackPanelProps = {
  adPack: AdPack;
};

function AdPackPanel({ adPack }: AdPackPanelProps) {
  const translate = useTranslations('pages.adsResearch');

  return (
    // ui-guard-allow:notice-tone-box -- tinted result panel that holds a whole ad pack, not a notice
    <div className="space-y-4 rounded-md bg-success/5 p-4">
      <div className="flex items-center gap-2">
        <Badge variant="success">{translate('adPackReady')}</Badge>
        <span className="text-sm text-muted-foreground">
          {translate('reviewBeforeLaunch')}
        </span>
      </div>

      <div>
        <div className="mb-2 text-2xs uppercase tracking-label text-muted-foreground">
          {translate('headlines')}
        </div>
        <div className="space-y-2">
          {adPack.headlines.map((headline) => (
            <Card
              variant={CardVariant.INSET}
              padding={CardPadding.SM}
              key={headline}
            >
              <div className="text-sm text-foreground">{headline}</div>
            </Card>
          ))}
        </div>
      </div>

      <div>
        <div className="mb-2 text-2xs uppercase tracking-label text-muted-foreground">
          {translate('primaryText')}
        </div>
        <p className="whitespace-pre-wrap text-sm text-foreground/90">
          {adPack.primaryText}
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <div className="mb-2 text-2xs uppercase tracking-label text-muted-foreground">
            {translate('cta')}
          </div>
          <p className="text-sm text-foreground/90">{adPack.cta}</p>
        </div>
        <div>
          <div className="mb-2 text-2xs uppercase tracking-label text-muted-foreground">
            {translate('channel')}
          </div>
          <p className="text-sm text-foreground/90">
            {adPack.campaignRecipe.platform === AdsPlatform.META
              ? 'Meta Ads'
              : adPack.campaignRecipe.platform === AdsPlatform.TIKTOK
                ? 'TikTok Ads'
                : adPack.campaignRecipe.platform === AdsPlatform.X
                  ? 'X Ads'
                  : 'Google Ads'}{' '}
            / {adPack.campaignRecipe.channel}
          </p>
        </div>
      </div>

      <div>
        <div className="mb-2 text-2xs uppercase tracking-label text-muted-foreground">
          {translate('creativeBrief')}
        </div>
        <p className="text-sm text-foreground/90">
          {adPack.assetCreativeBrief}
        </p>
      </div>

      <div>
        <div className="mb-2 text-2xs uppercase tracking-label text-muted-foreground">
          {translate('targetingNotes')}
        </div>
        <p className="text-sm text-foreground/90">{adPack.targetingNotes}</p>
      </div>

      <div>
        <div className="mb-2 text-2xs uppercase tracking-label text-muted-foreground">
          {translate('campaignRecipe')}
        </div>
        <p className="text-sm text-foreground/90">
          {adPack.campaignRecipe.budgetStrategy}
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          {adPack.campaignRecipe.placements.map((placement) => (
            <Badge key={placement} variant="secondary">
              {placement}
            </Badge>
          ))}
        </div>
      </div>
    </div>
  );
}

type LaunchPrepPanelProps = {
  prep: CampaignLaunchPrep;
};

function LaunchPrepPanel({ prep }: LaunchPrepPanelProps) {
  const translate = useTranslations('pages.adsResearch');

  const { href } = useOrgUrl();
  const isAutomationAvailable = useIsAppAvailable('automation');

  return (
    // ui-guard-allow:notice-tone-box -- tinted result panel that holds a whole launch plan, not a notice
    <div className="space-y-4 rounded-md bg-warning/5 p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Badge variant="warning">{translate('launchPlanReady')}</Badge>
          <span className="text-sm text-muted-foreground">
            {translate('noExternalAdObjectsWere')}
          </span>
        </div>
        <Badge variant="secondary">{prep.publishMode}</Badge>
      </div>

      <div className="grid gap-3 md:grid-cols-3">
        <SummaryMetricCard
          label={translate('campaignPlan')}
          value={prep.campaign.name}
        />
        <SummaryMetricCard
          label={translate('adSetPlan')}
          value={prep.adSet.name}
        />
        <SummaryMetricCard label={translate('adPlan')} value={prep.ad.name} />
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <div className="mb-2 text-2xs uppercase tracking-label text-muted-foreground">
            {translate('objective')}
          </div>
          <p className="text-sm text-foreground/90">
            {prep.campaign.objective}
          </p>
        </div>
        <div>
          <div className="mb-2 text-2xs uppercase tracking-label text-muted-foreground">
            {translate('optimizationGoal')}
          </div>
          <p className="text-sm text-foreground/90">
            {prep.adSet.optimizationGoal}
          </p>
        </div>
      </div>

      <div>
        <div className="mb-2 text-2xs uppercase tracking-label text-muted-foreground">
          {translate('planNotes')}
        </div>
        <ul className="space-y-2 text-sm text-foreground/90">
          {prep.notes.map((note) => (
            <Card
              variant={CardVariant.INSET}
              padding={CardPadding.SM}
              as="li"
              key={note}
            >
              {note}
            </Card>
          ))}
        </ul>
      </div>

      {prep.workflowId && isAutomationAvailable && (
        <Link
          href={href(`${APP_ROUTES.AUTOMATION.WORKFLOWS}/${prep.workflowId}`)}
          className="inline-flex items-center gap-2 text-sm font-medium text-primary transition-colors hover:text-primary/80"
        >
          {translate('openLinkedWorkflow')}
          <ExternalLink className="size-4" />
        </Link>
      )}
    </div>
  );
}

type DetailSidebarProps = {
  detail: AdsResearchDetail | null;
  detailLoading: boolean;
  href: (path: string) => string;
  selectedAd: SelectedAdRef;
  onOpenRemix: () => void;
  onRunAction: (action: 'ad_pack' | 'workflow' | 'launch_prep') => void;
  busyAction: 'ad_pack' | 'workflow' | 'launch_prep' | null;
  actionError: string | null;
  adPackResult: AdPack | null;
  launchPrepResult: CampaignLaunchPrep | null;
  workflowResult: {
    description?: string;
    workflowId: string;
    workflowName: string;
  } | null;
  brandLabel: string;
  onToggleSaved: (items: AdsResearchItem[]) => void;
  onUpdateSavedNote: (id: string, note: string) => void;
  savedMutating: boolean;
};

export function DetailSidebar({
  detail,
  detailLoading,
  href,
  onOpenRemix,
  onRunAction,
  busyAction,
  actionError,
  adPackResult,
  launchPrepResult,
  workflowResult,
  onToggleSaved,
  onUpdateSavedNote,
  savedMutating,
}: DetailSidebarProps) {
  const translateText = useTranslations('pages.adsResearch');

  const translate = useTranslations('pages.adsResearch.swipeFile');
  const isAutomationAvailable = useIsAppAvailable('automation');
  const savedNote = detail?.savedAdId ? (detail.savedNote ?? '') : '';
  const [note, setNote] = useState(savedNote);

  useResetOnChange([detail?.savedAdId, detail?.savedNote], () =>
    setNote(savedNote),
  );

  return (
    <div className="space-y-5 p-5" data-testid="ads-research-detail">
      {detailLoading ? (
        <p className="text-sm text-muted-foreground">
          {translateText('loadingAdDetail')}
        </p>
      ) : !detail ? (
        <p className="text-sm text-muted-foreground">
          {translate('unavailable')}
        </p>
      ) : (
        <>
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <Badge variant="secondary">
                {detail.platform === AdsPlatform.META
                  ? 'Meta Ads'
                  : detail.platform === AdsPlatform.TIKTOK
                    ? 'TikTok Ads'
                    : detail.platform === AdsPlatform.X
                      ? 'X Ads'
                      : 'Google Ads'}
              </Badge>
              {detail.channel !== AdsChannel.ALL && (
                <Badge variant="secondary">{detail.channel}</Badge>
              )}
              {detail.status && <Badge status={detail.status} />}
              {detail.isSavedSnapshot && (
                <Badge variant="success">{translate('snapshotBadge')}</Badge>
              )}
            </div>

            <div>
              <h3 className="text-xl font-semibold text-foreground">
                {detail.title}
              </h3>
              <p className="mt-1 text-sm text-muted-foreground">
                {detail.accountName || detail.campaignName || 'Ad detail'}
              </p>
            </div>

            <p className="text-sm leading-6 text-foreground/90">
              {detail.explanation}
            </p>

            {detail.creative.headline && (
              <div>
                <div className="mb-1 text-2xs uppercase tracking-label text-muted-foreground">
                  {translateText('headline')}
                </div>
                <p className="text-sm text-foreground/90">
                  {detail.creative.headline}
                </p>
              </div>
            )}

            {detail.creative.body && (
              <div>
                <div className="mb-1 text-2xs uppercase tracking-label text-muted-foreground">
                  {translateText('primaryText')}
                </div>
                <p className="whitespace-pre-wrap text-sm text-foreground/90">
                  {detail.creative.body}
                </p>
              </div>
            )}

            <div className="grid gap-3 md:grid-cols-2">
              <SummaryMetricCard
                label={translateText('ctr')}
                value={formatMetric(detail.metrics.ctr)}
              />
              <SummaryMetricCard
                label={translateText('roas')}
                value={formatMetric(detail.metrics.roas)}
              />
            </div>

            <div>
              <div className="mb-2 text-2xs uppercase tracking-label text-muted-foreground">
                {translateText('detectedPatterns')}
              </div>
              {detail.patternSummary && detail.patternSummary.length > 0 ? (
                <div className="space-y-2">
                  {detail.patternSummary.map((pattern) => (
                    <Card
                      variant={CardVariant.INSET}
                      padding={CardPadding.SM}
                      key={`${pattern.id}-${pattern.label}`}
                    >
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <span className="text-sm font-medium text-foreground">
                          {pattern.label}
                        </span>
                        {typeof pattern.score === 'number' && (
                          <Badge variant="secondary">
                            {formatMetric(pattern.score)}
                          </Badge>
                        )}
                      </div>
                      <p className="text-xs leading-5 text-muted-foreground">
                        {pattern.summary}
                      </p>
                    </Card>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">
                  {translateText('noReusablePatternSummaryWas')}
                </p>
              )}
            </div>

            {detail.landingPageUrl && (
              <a
                href={detail.landingPageUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-2 text-sm font-medium text-primary transition-colors hover:text-primary/80"
              >
                {translateText('openLandingPage')}
                <ExternalLink className="size-4" />
              </a>
            )}
          </div>

          {actionError && (
            <Alert variant="destructive">
              <div className="text-xs">{actionError}</div>
            </Alert>
          )}

          <div className="grid gap-2">
            <Button
              variant={
                detail.savedAdId ? ButtonVariant.SECONDARY : ButtonVariant.GHOST
              }
              size={ButtonSize.SM}
              disabled={
                savedMutating || detail.usagePolicy === 'disclosure_only'
              }
              onClick={() => onToggleSaved([detail])}
              icon={
                <Bookmark
                  className={
                    detail.savedAdId ? 'size-4 fill-current' : 'size-4'
                  }
                />
              }
            >
              {detail.savedAdId
                ? translate('unsaveAction')
                : translate('saveAction')}
            </Button>
            {detail.savedAdId ? (
              <div className="space-y-2 rounded-md border border-border p-3">
                <Label
                  className="text-xs text-foreground"
                  htmlFor="saved-ad-note"
                >
                  {translate('noteLabel')}
                </Label>
                <Textarea
                  id="saved-ad-note"
                  value={note}
                  maxLength={1000}
                  placeholder={translate('notePlaceholder')}
                  onChange={(event) => setNote(event.target.value)}
                />
                <Button
                  variant={ButtonVariant.GHOST}
                  size={ButtonSize.SM}
                  disabled={savedMutating}
                  onClick={() =>
                    onUpdateSavedNote(detail.savedAdId as string, note)
                  }
                >
                  {translate('saveNote')}
                </Button>
              </div>
            ) : null}
          </div>

          <div className="grid gap-2">
            <Button
              variant={ButtonVariant.SECONDARY}
              size={ButtonSize.SM}
              onClick={onOpenRemix}
              icon={<Sparkles className="size-4" />}
            >
              {translateText('remixForMyBrand')}
            </Button>
            {!detail.isSavedSnapshot && isAutomationAvailable ? (
              <Button
                variant={ButtonVariant.DEFAULT}
                size={ButtonSize.SM}
                isLoading={busyAction === 'workflow'}
                onClick={() => onRunAction('workflow')}
                icon={<Wrench className="size-4" />}
              >
                {translateText('createWorkflow')}
              </Button>
            ) : null}
            {!detail.isSavedSnapshot ? (
              <Button
                variant={ButtonVariant.SECONDARY}
                size={ButtonSize.SM}
                isLoading={busyAction === 'launch_prep'}
                onClick={() => onRunAction('launch_prep')}
                icon={<Rocket className="size-4" />}
              >
                {translateText('buildLaunchPlan')}
              </Button>
            ) : null}
          </div>

          {workflowResult && isAutomationAvailable && (
            <div className="rounded-xl border border-primary/20 bg-primary/5 p-4">
              <div className="mb-2 flex items-center gap-2">
                <Badge variant="default">
                  {translateText('workflowCreated')}
                </Badge>
                <span className="text-sm font-medium text-foreground">
                  {workflowResult.workflowName}
                </span>
              </div>
              {workflowResult.description && (
                <p className="mb-3 text-sm text-foreground/80">
                  {workflowResult.description}
                </p>
              )}
              <Link
                href={href(
                  `${APP_ROUTES.AUTOMATION.WORKFLOWS}/${workflowResult.workflowId}`,
                )}
                className="inline-flex items-center gap-2 text-sm font-medium text-primary transition-colors hover:text-primary/80"
              >
                {translateText('openWorkflowEditor')}
                <ExternalLink className="size-4" />
              </Link>
            </div>
          )}

          {adPackResult && <AdPackPanel adPack={adPackResult} />}
          {launchPrepResult && <LaunchPrepPanel prep={launchPrepResult} />}
        </>
      )}
    </div>
  );
}
