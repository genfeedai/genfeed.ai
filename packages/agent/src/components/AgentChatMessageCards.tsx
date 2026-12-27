import { AgentMediaArtifactPreview } from '@genfeedai/agent/components/AgentMediaArtifactPreview';
import { AgentTextArtifactPreview } from '@genfeedai/agent/components/AgentTextArtifactPreview';
import { useOpenAgentResult } from '@genfeedai/agent/hooks/use-open-agent-result';
import type {
  AgentUiActionHandler,
  AgentUiActionOf,
} from '@genfeedai/agent/models/agent-chat.model';
import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import type { AgentGeneratedAsset } from '@genfeedai/agent/services/agent-api.types';
import { resolveGenerationResultText } from '@genfeedai/agent/utils/generation-result-text.util';
import { normalizeAgentAssetHref } from '@genfeedai/agent/utils/normalize-agent-app-href';
import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  CardPadding,
  CardVariant,
} from '@genfeedai/contracts';
import {
  type AgentResultTarget,
  APP_ROUTES,
  buildResultFollowUps,
  CONNECT_ACCOUNT_DIALOG_PARAM,
  parseScopedAppPath,
  withModalParam,
} from '@genfeedai/contracts/constants';
import { collectConnectPlatforms } from '@genfeedai/contracts/interfaces';
import { keyListItems } from '@genfeedai/helpers/ui/list/key-list-items';
import { buildGenerationEtaSnapshot } from '@helpers/generation-eta.helper';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { useSettingsHref } from '@hooks/navigation/use-settings-href';
import Card from '@ui/card/Card';
import GenerationPlaceholder from '@ui/feedback/generation-placeholder/GenerationPlaceholder';
import GenerationStatus from '@ui/feedback/generation-status/GenerationStatus';
import GenerationFeedback from '@ui/generation-receipts/GenerationFeedback';
import KnowledgeReceiptList from '@ui/knowledge/KnowledgeReceiptList';
import { Alert, AlertDescription, AlertTitle } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type ReactElement, useCallback, useEffect, useState } from 'react';
import { readSavedPostId } from './post-result-card.helpers';

const QUERY_OR_HASH_PATTERN = /[?#]/u;

const UNAVAILABLE_ASSET_STATUSES = new Set([
  'archived',
  'cancelled',
  'failed',
  'rejected',
]);
const MAX_ASSET_RECONCILIATION_ATTEMPTS = 150;
const MAX_VIDEO_RECONCILIATION_ATTEMPTS = 900;

function formatPlatformLabel(platform: string): string {
  const normalized = platform.trim().toLowerCase();

  switch (normalized) {
    case 'x':
    case 'twitter':
      return 'X (Twitter)';
    case 'linkedin':
      return 'LinkedIn';
    case 'youtube':
      return 'YouTube';
    case 'tiktok':
      return 'TikTok';
    case 'instagram':
      return 'Instagram';
    case 'facebook':
      return 'Facebook';
    default:
      return normalized.charAt(0).toUpperCase() + normalized.slice(1);
  }
}

function GenericOAuthConnectCard({
  action,
}: {
  action: AgentUiActionOf<'oauth_connect_card'>;
}): ReactElement {
  const translate = useTranslations('agent.messageCards');
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const description =
    action.description ??
    'Connect Instagram, X, LinkedIn, TikTok, YouTube, or another supported platform to continue.';
  // The card asks for one action, so it opens that action's dialog over the
  // conversation and nothing else: no Settings modal, no page change.
  const openConnectAccountDialog = useCallback(() => {
    const params = new URLSearchParams(searchParams?.toString() ?? '');
    params.set(CONNECT_ACCOUNT_DIALOG_PARAM, '1');
    router.push(`${pathname}?${params.toString()}`, { scroll: false });
  }, [pathname, router, searchParams]);

  return (
    <Card
      variant={CardVariant.INSET}
      className="mt-2"
      padding={CardPadding.SM}
      gap={CardGap.NONE}
    >
      <p className="mb-2 text-sm font-medium text-foreground">
        {action.title || 'Choose an integration'}
      </p>
      <p className="mb-3 text-xs leading-5 text-muted-foreground">
        {description}
      </p>
      <Button
        className="w-fit"
        onClick={openConnectAccountDialog}
        size={ButtonSize.SM}
        variant={ButtonVariant.DEFAULT}
      >
        {translate('openIntegrations')}
      </Button>
    </Card>
  );
}

export function OAuthConnectCard({
  action,
  onConnect,
}: {
  action: AgentUiActionOf<'oauth_connect_card'>;
  onConnect?: (platform: string) => void | Promise<void>;
}): ReactElement {
  const [connectingPlatform, setConnectingPlatform] = useState<string | null>(
    null,
  );
  const [connectError, setConnectError] = useState<string | null>(null);

  const platforms = collectConnectPlatforms(action);

  const handleConnect = useCallback(
    async (platform: string) => {
      if (!onConnect || connectingPlatform) {
        return;
      }

      setConnectError(null);
      setConnectingPlatform(platform);
      try {
        await onConnect(platform);
      } catch {
        setConnectError('Could not start the connection. Please try again.');
      } finally {
        setConnectingPlatform(null);
      }
    },
    [connectingPlatform, onConnect],
  );

  if (platforms.length === 0) {
    return <GenericOAuthConnectCard action={action} />;
  }

  const isSinglePlatform = platforms.length === 1;
  // The title already names the platform for a single card, so the button
  // carries the verb only — repeating "Connect X (Twitter)" twice reads as a
  // rendering bug.
  const title = action.title?.trim().length
    ? action.title
    : isSinglePlatform
      ? `Connect ${formatPlatformLabel(platforms[0])}`
      : 'Connect Account';

  return (
    <Card
      variant={CardVariant.INSET}
      className="mt-2"
      padding={CardPadding.SM}
      gap={CardGap.NONE}
    >
      <p className="text-sm font-medium text-foreground">{title}</p>
      {action.description ? (
        <p className="mt-1 text-xs leading-5 text-muted-foreground">
          {action.description}
        </p>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2">
        {platforms.map((platform) => {
          const label = formatPlatformLabel(platform);

          return (
            <Button
              key={platform}
              variant={ButtonVariant.DEFAULT}
              size={ButtonSize.SM}
              onClick={() => {
                void handleConnect(platform);
              }}
              isDisabled={!onConnect || connectingPlatform !== null}
              isLoading={connectingPlatform === platform}
            >
              {isSinglePlatform ? `Connect ${label}` : label}
            </Button>
          );
        })}
      </div>
      {connectError ? (
        <InlineMessage size="xs" tone="error" className="mt-2">
          {connectError}
        </InlineMessage>
      ) : null}
    </Card>
  );
}

interface ContentPreviewCardProps {
  action: AgentUiActionOf<'content_preview_card'>;
  apiService?: Pick<AgentApiService, 'getGeneratedAsset'>;
  onUiAction?: AgentUiActionHandler;
  onCopy?: (content: string) => void | Promise<void>;
}

export function ContentPreviewCard(
  props: ContentPreviewCardProps,
): ReactElement {
  // A retry can replace the asset without replacing the conversation card.
  return (
    <ContentPreview key={props.action.assetId ?? props.action.id} {...props} />
  );
}

function ContentPreview({
  action,
  apiService,
  onCopy,
  onUiAction,
}: ContentPreviewCardProps): ReactElement {
  const translate = useTranslations('agent.messageCards');
  const translateResult = useTranslations('agent.resultModal');
  const openResult = useOpenAgentResult();
  const { href: scopedHref } = useOrgUrl();
  const settingsHref = useSettingsHref();
  const [reconciledUrl, setReconciledUrl] = useState<string>();
  const [assetStatus, setAssetStatus] = useState<string>();
  const [reconciliationError, setReconciliationError] = useState<string>();
  const [pendingAsset, setPendingAsset] = useState<AgentGeneratedAsset>();
  const [mountedAt] = useState(() => Date.now());

  // use-effect-audit: ignore abortable asset reconciliation polling
  useEffect(() => {
    if (!apiService || !action.assetId || reconciledUrl) {
      return;
    }
    const controller = new AbortController();
    const maxAttempts =
      action.assetKind === 'video'
        ? MAX_VIDEO_RECONCILIATION_ATTEMPTS
        : MAX_ASSET_RECONCILIATION_ATTEMPTS;
    let attempts = 0;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const reconcile = async () => {
      // Nobody is watching a hidden tab: wait without spending an attempt.
      if (document.visibilityState === 'hidden') {
        timeout = setTimeout(reconcile, 2_000);
        return;
      }
      attempts += 1;
      try {
        const asset = await apiService.getGeneratedAsset(
          action.assetId as string,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        const status = asset.status.toLowerCase();
        setAssetStatus(status);
        setPendingAsset(asset);
        if (UNAVAILABLE_ASSET_STATUSES.has(status)) return;
        if (asset.url && status !== 'processing') {
          setReconciledUrl(asset.url);
          return;
        }
        if (attempts < maxAttempts) {
          timeout = setTimeout(reconcile, 2_000);
        } else {
          setAssetStatus('failed');
          setReconciliationError(
            'Unable to reconcile generated media. Please refresh and try again.',
          );
        }
      } catch {
        if (!controller.signal.aborted && attempts < maxAttempts) {
          timeout = setTimeout(reconcile, 4_000);
        } else if (!controller.signal.aborted) {
          setAssetStatus('failed');
          setReconciliationError(
            'Unable to reconcile generated media. Please refresh and try again.',
          );
        }
      }
    };
    void reconcile();
    return () => {
      controller.abort();
      if (timeout) clearTimeout(timeout);
    };
  }, [action.assetId, action.assetKind, apiService, reconciledUrl]);

  const resolvedImages =
    action.assetKind === 'image' && reconciledUrl
      ? [reconciledUrl]
      : action.images;
  const resolvedVideos =
    action.assetKind === 'video' && reconciledUrl
      ? [reconciledUrl]
      : action.videos;
  const isAudioAsset =
    action.assetKind === 'voice' || action.assetKind === 'music';
  const resolvedAudio =
    isAudioAsset && reconciledUrl ? [reconciledUrl] : action.audio;
  const hasNoMedia =
    (!resolvedImages || resolvedImages.length === 0) &&
    (!resolvedVideos || resolvedVideos.length === 0) &&
    (!resolvedAudio || resolvedAudio.length === 0) &&
    (!action.tweets || action.tweets.length === 0) &&
    !action.textContent?.trim();
  const status = assetStatus ?? action.status?.toLowerCase() ?? '';
  const isUnavailable = UNAVAILABLE_ASSET_STATUSES.has(status);
  // A generated asset can still be waiting for its preview URL.
  const isProcessing =
    status === 'processing' ||
    (hasNoMedia &&
      !isUnavailable &&
      Boolean(apiService && action.assetId && action.assetKind));
  const isVisualAsset =
    action.assetKind === 'image' || action.assetKind === 'video';
  // Until the asset reports its size, images hold a square and videos 16:9.
  const pendingAspectRatio =
    pendingAsset?.width && pendingAsset.height
      ? `${pendingAsset.width} / ${pendingAsset.height}`
      : action.assetKind === 'video'
        ? '16 / 9'
        : '1 / 1';
  const assetKindLabel =
    action.assetKind === 'video' ? 'Video' : isAudioAsset ? 'Audio' : 'Image';
  const textOutputs = action.tweets?.length
    ? action.tweets
    : action.textContent?.trim()
      ? [action.textContent]
      : [];
  const isThreadPreview =
    action.contentFormat === 'thread' && textOutputs.length > 1;
  const isStillGenerating = hasNoMedia
    ? isProcessing
    : assetStatus === 'processing';
  const { description, title } = resolveGenerationResultText(
    action,
    hasNoMedia && isUnavailable
      ? 'failed'
      : isStillGenerating
        ? 'generating'
        : 'generated',
  );
  const previewTitle = title?.trim() || 'Generated content';
  const resultMedia =
    action.assetKind === 'image'
      ? resolvedImages
      : action.assetKind === 'video'
        ? resolvedVideos
        : isAudioAsset
          ? resolvedAudio
          : undefined;
  const ownLabels = new Set((action.ctas ?? []).map((cta) => cta.label));
  const finishedAssetId =
    resultMedia?.length && !isProcessing && !isUnavailable
      ? action.assetId
      : undefined;
  // A finished picture or video carries the buttons that continue the work.
  const followUps =
    finishedAssetId &&
    (action.assetKind === 'image' || action.assetKind === 'video')
      ? buildResultFollowUps(action.assetKind, finishedAssetId).filter(
          (followUp) => !ownLabels.has(followUp.label),
        )
      : [];
  const savedPostId = readSavedPostId(action);
  const resultTarget: AgentResultTarget | undefined = finishedAssetId
    ? { id: finishedAssetId, kind: 'media' }
    : savedPostId
      ? { id: savedPostId, kind: 'post' }
      : undefined;

  return (
    <div className="mt-2 space-y-2">
      {description ? (
        <p className="text-sm text-muted-foreground">{description}</p>
      ) : null}
      {isThreadPreview ? (
        <AgentTextArtifactPreview
          data={{
            content: textOutputs[0],
            brandId: action.brandId,
            credentialId: action.credentialId,
            contentFormat: action.contentFormat,
            platform: action.platform ?? 'twitter',
            threadSegments: textOutputs,
            title: previewTitle,
          }}
          onCopy={onCopy}
        />
      ) : (
        keyListItems(textOutputs, (text) => text).map(
          ({ item: text, key }, index) => (
            <div key={key} className="space-y-2">
              <AgentTextArtifactPreview
                data={{
                  content: text,
                  brandId: action.brandId,
                  credentialId: action.credentialId,
                  contentFormat: action.contentFormat,
                  platform: action.platform,
                  preheader: action.preheader,
                  subject: action.subject,
                  title:
                    textOutputs.length > 1
                      ? `${previewTitle} ${index + 1}`
                      : previewTitle,
                }}
                onCopy={onCopy}
              />
            </div>
          ),
        )
      )}
      {action.knowledgeReceipts?.length ? (
        <KnowledgeReceiptList receipts={action.knowledgeReceipts} />
      ) : null}
      {action.brandedReceipt ? (
        <p className="text-xs text-muted-foreground">
          {translate(
            action.brandedReceipt.state === 'ready'
              ? 'receiptReady'
              : 'receiptNeedsReview',
          )}{' '}
          <a
            className="font-medium text-foreground underline underline-offset-2"
            href={settingsHref(
              withModalParam(
                APP_ROUTES.SETTINGS.AGENT_RECEIPTS,
                'receiptId',
                action.brandedReceipt.id,
              ),
            )}
            rel="noopener noreferrer"
            target="_blank"
          >
            {translate('viewReceipt')}
          </a>
        </p>
      ) : null}
      {action.brandedReceipt && action.brandId ? (
        <GenerationFeedback
          brandId={action.brandId}
          receiptId={action.brandedReceipt.id}
        />
      ) : null}
      {resolvedImages && resolvedImages.length > 0 && (
        <AgentMediaArtifactPreview
          assets={resolvedImages.map((url, index) => ({
            alt: `Generated content ${index + 1}`,
            kind: 'image',
            title: `${previewTitle} ${index + 1}`,
            url,
          }))}
          title={previewTitle}
        />
      )}
      {/* The media's tile, with an estimated percentage, until the asset is ready */}
      {hasNoMedia && isProcessing && isVisualAsset && (
        <GenerationPlaceholder
          label={`${assetKindLabel} generation in progress`}
          startedAt={pendingAsset?.createdAt ?? mountedAt}
          estimatedDurationMs={
            buildGenerationEtaSnapshot({
              type: action.assetKind === 'video' ? 'video' : 'image',
              model: pendingAsset?.model,
              width: pendingAsset?.width,
              height: pendingAsset?.height,
            })?.estimatedDurationMs
          }
          progress={pendingAsset?.generationProgress}
          aspectRatio={pendingAspectRatio}
        >
          <GenerationStatus
            status="generating"
            assetLabel={assetKindLabel.toLowerCase()}
            compact
            isStacked
          />
        </GenerationPlaceholder>
      )}
      {hasNoMedia && isProcessing && !isVisualAsset && (
        <div
          aria-label={`${assetKindLabel} generation in progress`}
          className="rounded-lg border border-border bg-muted/20"
          role="status"
        >
          <GenerationStatus
            status="generating"
            assetLabel={assetKindLabel.toLowerCase()}
          />
        </div>
      )}
      {hasNoMedia && isUnavailable && (
        <Alert
          aria-label={`${assetKindLabel} generation failed`}
          role="status"
          variant="destructive"
        >
          <AlertTitle>
            {translate('generationFailed', { kind: assetKindLabel })}
          </AlertTitle>
          <AlertDescription>{translate('noPreview')}</AlertDescription>
        </Alert>
      )}
      {reconciliationError && (
        <Alert size="sm" variant="destructive">
          {reconciliationError}
        </Alert>
      )}
      {resolvedVideos && resolvedVideos.length > 0 && (
        <AgentMediaArtifactPreview
          assets={resolvedVideos.map((url, index) => ({
            kind: 'video',
            title: `${previewTitle} ${index + 1}`,
            url,
          }))}
          title={previewTitle}
        />
      )}
      {resolvedAudio && resolvedAudio.length > 0 && (
        <AgentMediaArtifactPreview
          assets={resolvedAudio.map((url, index) => ({
            kind: 'audio',
            title: `${previewTitle} ${index + 1}`,
            url,
          }))}
          title={previewTitle}
        />
      )}
      {resultTarget && (
        <div className="flex flex-wrap gap-2">
          <Button
            variant={ButtonVariant.SECONDARY}
            size={ButtonSize.SM}
            onClick={() => openResult(resultTarget)}
          >
            {translateResult('details')}
          </Button>
          {followUps.map((followUp) => (
            <Button
              key={`${action.id}-follow-up-${followUp.id}`}
              variant={ButtonVariant.SECONDARY}
              size={ButtonSize.SM}
              isDisabled={!onUiAction}
              onClick={() => {
                void onUiAction?.('send_prompt', { prompt: followUp.prompt });
              }}
            >
              {followUp.label}
            </Button>
          ))}
        </div>
      )}
      {action.ctas && action.ctas.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {action.ctas.map((cta) => {
            if (cta.action) {
              return (
                <Button
                  key={`${action.id}-content-preview-cta-${cta.label}`}
                  variant={ButtonVariant.SECONDARY}
                  size={ButtonSize.SM}
                  isDisabled={!onUiAction || isProcessing}
                  onClick={() => {
                    void onUiAction?.(cta.action as string, cta.payload);
                  }}
                >
                  {cta.label}
                </Button>
              );
            }
            if (!cta.href) {
              return null;
            }

            const normalizedHref =
              normalizeAgentAssetHref(cta.href, action.assetId) ?? cta.href;
            const normalizedPath =
              normalizedHref.split(QUERY_OR_HASH_PATTERN)[0] ?? '';
            const isAlreadyScoped = Boolean(
              parseScopedAppPath(normalizedPath).orgSlug,
            );
            const href =
              normalizedHref.startsWith('/') && !isAlreadyScoped
                ? scopedHref(normalizedHref)
                : normalizedHref;
            const label =
              href.includes(`${APP_ROUTES.LIBRARY.ROOT}/`) &&
              cta.label.toLowerCase().includes('gallery')
                ? 'View Library'
                : cta.label;

            return (
              <a
                key={`${action.id}-content-preview-cta-${cta.label}`}
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded border border-border px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-accent"
              >
                {label}
              </a>
            );
          })}
        </div>
      )}
    </div>
  );
}
