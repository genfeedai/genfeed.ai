'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import {
  createPublishingApprovalsRoute,
  createPublishingPostsFilterRoute,
} from '@genfeedai/contracts/constants';
import { ClipboardService } from '@genfeedai/services/core/clipboard.service';
import { formatSnakeCaseLabel } from '@helpers/formatting/format/format.helper';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { Alert } from '@ui/primitives/alert';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { MetaLine } from '@ui/typography/meta-line';
import { Copy, GitBranch, Megaphone, Send } from 'lucide-react';
import NextImage from 'next/image';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { ReactElement } from 'react';
import { useVoiceCatalog } from '@/features/library/voices/hooks/use-voice-catalog';
import type { StoryboardRunPanelProps } from '@/features/studio/props/storyboard.props';
import StoryboardRunScenes from '@/features/studio/storyboard/components/StoryboardRunScenes';
import { useStoryboardAssets } from '@/features/studio/storyboard/hooks/use-storyboard-assets';
import { getStoryboardAssetLabel } from '@/features/studio/storyboard/utils/storyboard-asset-label';
import { resolvePairedRunIdentity } from '@/features/studio/storyboard/utils/storyboard-run';
import { useAvatarImages } from '@/hooks/data/ingredients/use-avatar-images/use-avatar-images';

export default function StoryboardRunPanel({
  error,
  sceneActions,
  isWorking,
  onPreparePaidDraft,
  onReview,
  onVary,
  run,
}: StoryboardRunPanelProps): ReactElement {
  const { organizationId } = useBrand();
  const { avatars } = useAvatarImages(organizationId);
  const { voices } = useVoiceCatalog({ isActive: true });
  const assets = useStoryboardAssets(
    `${run.id}:${run.revision}`,
    run.brandId,
    (run.execution?.variants ?? []).flatMap((variant) =>
      variant.assetIds.map((id) => ({
        id,
        kind:
          run.draft.output.kind === 'image'
            ? ('image' as const)
            : ('video' as const),
      })),
    ),
  );
  const translate = useTranslations('pages.studioStoryboard');
  const { activeHref } = useOrgUrl();
  const readyVariantIds =
    run.execution?.variants
      .filter((variant) => variant.status === 'ready')
      .map((variant) => variant.id) ?? [];
  const patternEntries = Object.entries(run.sourceSnapshot.pattern).filter(
    (entry): entry is [string, string] => Boolean(entry[1]),
  );
  const isPaidMeta =
    run.draft.target.kind === 'paid' && run.draft.target.platform === 'meta';
  const canonicalIdentity = resolvePairedRunIdentity(run.draft.identity);
  const isMetaHandoffEligible =
    isPaidMeta &&
    run.phase === 'approved' &&
    Boolean(run.review?.approvedPostIds.length) &&
    !run.paidDraft;
  const hasConnectedMetaSource =
    run.sourceSnapshot.selector.kind === 'connected_ad' &&
    run.sourceSnapshot.selector.platform === 'meta';
  const canPrepareMetaDraft =
    isMetaHandoffEligible &&
    hasConnectedMetaSource &&
    Boolean(onPreparePaidDraft);
  const isMetaHandoffUnavailable =
    isMetaHandoffEligible && !canPrepareMetaDraft;
  const hasApprovedOrganicDrafts =
    run.draft.target.kind === 'organic' &&
    run.phase === 'approved' &&
    Boolean(run.review?.approvedPostIds.length);
  const outputSummary = [
    formatSnakeCaseLabel(run.draft.target.kind),
    formatSnakeCaseLabel(run.draft.target.platform),
    formatSnakeCaseLabel(run.draft.output.kind),
    'aspectRatio' in run.draft.output
      ? run.draft.output.aspectRatio
      : undefined,
  ];
  const clipboardService = ClipboardService.getInstance();
  const copyVariantGroup = (
    variantId: string,
    content: string | undefined,
    assetIds: string[],
  ): void => {
    const group = [
      content ?? run.draft.intent.objective,
      '',
      ...assetIds.map((assetId) => `• ${assetId}`),
    ].join('\n');
    void clipboardService.copyToClipboard(`${variantId}\n${group}`);
  };

  return (
    <section
      aria-label={translate('run.regionLabel')}
      className="space-y-4 border-y border-border bg-card/40 p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">{formatSnakeCaseLabel(run.phase)}</Badge>
            <Badge variant="secondary">{run.brand.name}</Badge>
            <span className="text-xs text-muted-foreground">
              {translate('run.recipeRevision', {
                recipeVersion: run.recipeVersion,
                revision: run.revision,
              })}
            </span>
          </div>
          <h2 className="mt-2 text-sm font-semibold text-foreground">
            {run.sourceSnapshot.title}
          </h2>
          <MetaLine as="p" className="mt-1" items={outputSummary} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {run.execution ? (
            <Button
              icon={<GitBranch className="size-4" />}
              isDisabled={isWorking}
              label={translate('run.varyRecipe')}
              onClick={onVary}
              size={ButtonSize.SM}
              variant={ButtonVariant.SECONDARY}
            />
          ) : null}
          {readyVariantIds.length > 0 && !run.review ? (
            <Button
              icon={<Send className="size-4" />}
              isDisabled={isWorking}
              label={translate('run.sendToReview', {
                count: readyVariantIds.length,
              })}
              onClick={() => onReview(readyVariantIds)}
              size={ButtonSize.SM}
              variant={ButtonVariant.DEFAULT}
            />
          ) : null}
        </div>
      </div>

      {sceneActions && ['video', 'avatar'].includes(run.draft.output.kind) ? (
        <StoryboardRunScenes
          run={run}
          actions={sceneActions}
          isWorking={isWorking}
        />
      ) : null}

      {error ? <Alert variant="destructive">{error}</Alert> : null}

      {run.readiness.state !== 'ready' ? (
        <Alert
          variant={
            run.readiness.state === 'blocked' ? 'destructive' : 'warning'
          }
        >
          <div className="space-y-1">
            <p className="font-medium">
              {translate('run.readinessTitle', {
                state: formatSnakeCaseLabel(run.readiness.state),
              })}
            </p>
            {run.readiness.issues.map((issue) => (
              <p className="text-xs" key={`${issue.code}:${issue.field}`}>
                {issue.message}
              </p>
            ))}
          </div>
        </Alert>
      ) : null}

      {patternEntries.length ? (
        <dl className="grid gap-2 text-xs sm:grid-cols-2">
          {patternEntries.map(([key, value]) => (
            <div className="flex gap-2" key={key}>
              <dt className="text-muted-foreground">
                {formatSnakeCaseLabel(key)}
              </dt>
              <dd className="text-foreground">{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      {canonicalIdentity ? (
        <div
          aria-label={translate('run.identity.label')}
          className="flex flex-wrap gap-2"
          role="group"
        >
          <Badge variant="secondary">
            {translate('run.identity.avatar', {
              id:
                getStoryboardAssetLabel(
                  avatars.find(
                    (item) =>
                      item.id === canonicalIdentity.avatarAssetId &&
                      item.brandId === run.brandId,
                  ),
                ) ?? '—',
            })}
          </Badge>
          <Badge variant="secondary">
            {translate('run.identity.voice', {
              id:
                getStoryboardAssetLabel(
                  voices.find(
                    (item) =>
                      item.id === canonicalIdentity.speechVoiceId &&
                      item.brandId === run.brandId,
                  ),
                ) ?? '—',
            })}
          </Badge>
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2">
        {run.draft.references.map((reference) => (
          <Badge
            key={`${reference.assetId}:${reference.role}`}
            variant="secondary"
          >
            <MetaLine
              isInline
              items={[
                formatSnakeCaseLabel(reference.role),
                formatSnakeCaseLabel(reference.source),
              ]}
            />
          </Badge>
        ))}
      </div>

      {run.execution?.variants.length ? (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            {translate('run.outputCount', {
              actual: run.execution.actualCount,
              requested: run.execution.requestedCount,
            })}
          </p>
          {run.execution.partialReason ? (
            <Alert variant="warning">{run.execution.partialReason}</Alert>
          ) : null}
          <div className="divide-y divide-border border-y border-border">
            {run.execution.variants.map((variant, index) => (
              <div
                className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs"
                key={variant.id}
              >
                <div className="min-w-0">
                  <p className="font-medium text-foreground">
                    {translate.has?.('run.outputLabel')
                      ? translate('run.outputLabel', { ordinal: index + 1 })
                      : `Output ${index + 1}`}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-3">
                    {variant.assetIds.length ? (
                      variant.assetIds.map((id, assetIndex) => {
                        const asset =
                          assets[
                            `${run.draft.output.kind === 'image' ? 'image' : 'video'}:${id}`
                          ];
                        const thumbnail =
                          asset?.thumbnailUrl ||
                          (run.draft.output.kind === 'image'
                            ? asset?.cdnUrl
                            : undefined);
                        return (
                          <div
                            key={id}
                            className="flex min-w-0 items-center gap-2"
                          >
                            {thumbnail ? (
                              <NextImage
                                width={64}
                                height={64}
                                unoptimized
                                src={thumbnail}
                                alt=""
                                className="size-16 rounded-md object-cover"
                                loading="lazy"
                              />
                            ) : null}
                            <span className="max-w-60 break-words text-muted-foreground">
                              {asset
                                ? getStoryboardAssetLabel(asset)
                                  ? getStoryboardAssetLabel(asset)
                                  : translate.has?.('run.outputAssetLabel')
                                    ? translate('run.outputAssetLabel', {
                                        ordinal: index + 1,
                                        asset: assetIndex + 1,
                                      })
                                    : // ui-guard-allow:meta-line-separator -- plain-string fallback for a missing translation
                                      `Output ${index + 1} · Asset ${assetIndex + 1}`
                                : translate.has?.('run.outputAssetUnavailable')
                                  ? translate('run.outputAssetUnavailable', {
                                      ordinal: index + 1,
                                      asset: assetIndex + 1,
                                    })
                                  : // ui-guard-allow:meta-line-separator -- plain-string fallback for a missing translation
                                    `Output ${index + 1} · Asset ${assetIndex + 1} unavailable`}
                            </span>
                          </div>
                        );
                      })
                    ) : (
                      <p className="text-muted-foreground">
                        {translate('run.waitingForAssetIds')}
                      </p>
                    )}
                  </div>
                  {variant.content ? (
                    <p className="mt-1 whitespace-pre-wrap text-foreground">
                      {variant.content}
                    </p>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Badge variant="secondary">
                    {formatSnakeCaseLabel(variant.status)}
                  </Badge>
                  {variant.status === 'ready' &&
                  (variant.content || variant.assetIds.length > 0) ? (
                    <Button
                      ariaLabel={translate('run.copyGroup')}
                      icon={<Copy className="size-3.5" />}
                      isDisabled={isWorking}
                      label={translate('run.copyGroup')}
                      onClick={() =>
                        copyVariantGroup(
                          variant.id,
                          variant.content,
                          variant.assetIds,
                        )
                      }
                      size={ButtonSize.XS}
                      variant={ButtonVariant.GHOST}
                    />
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {run.review ? (
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
          <span className="text-muted-foreground">
            {translate(
              run.review.postIds.length === 1
                ? 'run.review.summaryOne'
                : 'run.review.summaryMany',
              {
                turboRunId: run.review.turboRunId,
                count: run.review.postIds.length,
              },
            )}
          </span>
          <div className="flex flex-wrap items-center gap-3">
            <Link
              className="font-medium text-primary hover:text-primary/80"
              href={activeHref(
                createPublishingApprovalsRoute({ run: run.review.turboRunId }),
              )}
            >
              {translate('run.review.open')}
            </Link>
            {hasApprovedOrganicDrafts ? (
              <Link
                className="font-medium text-primary hover:text-primary/80"
                href={activeHref(
                  createPublishingPostsFilterRoute({
                    publicationState: 'not-posted',
                  }),
                )}
              >
                {translate('run.review.openPublishingDrafts')}
              </Link>
            ) : null}
          </div>
        </div>
      ) : null}

      {canPrepareMetaDraft ? (
        <Button
          icon={<Megaphone className="size-4" />}
          isDisabled={isWorking}
          label={translate('run.preparePaidDraft')}
          onClick={onPreparePaidDraft}
          size={ButtonSize.SM}
          variant={ButtonVariant.DEFAULT}
        />
      ) : null}

      {isMetaHandoffUnavailable ? (
        <Alert variant="info">{translate('run.metaHandoffUnavailable')}</Alert>
      ) : null}

      {run.paidDraft ? (
        <Alert variant="success">
          {translate('run.paidDraftSummary', {
            adId: run.paidDraft.adId,
            adSetId: run.paidDraft.adSetId,
            campaignId: run.paidDraft.campaignId,
          })}
        </Alert>
      ) : null}
    </section>
  );
}
