'use client';

import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import {
  CardEmptySize,
  CredentialPlatform,
  PostCategory,
  PostVisibility,
  parsePlatform,
} from '@genfeedai/contracts';
import {
  resolveChannelTargetSettings,
  resolveXLongPostSupport,
} from '@genfeedai/contracts/api-types/contracts';
import type {
  IIngredient,
  IPostPlatformConfig,
} from '@genfeedai/contracts/interfaces';
import { useAuthedService } from '@genfeedai/hooks/auth/use-authed-service/use-authed-service';
import { usePostingSets } from '@genfeedai/hooks/data/content/use-posting-sets/use-posting-sets';
import { usePostingSignatures } from '@genfeedai/hooks/data/content/use-posting-signatures/use-posting-signatures';
import { useSocketManager } from '@genfeedai/hooks/utils/use-socket-manager/use-socket-manager';
import { Prompt } from '@genfeedai/models/content/prompt.model';
import type { ModalPostPlatformsTabProps } from '@genfeedai/props/modals/modal.props';
import { PromptsService } from '@genfeedai/services/content/prompts.service';
import { logger } from '@genfeedai/services/core/logger.service';
import { createPromptHandler } from '@genfeedai/services/core/socket-manager.service';
import { WebSocketPaths } from '@genfeedai/utils/network/websocket.util';
import PlatformPreview, {
  buildMediaFromIngredients,
  type PlatformPreviewTarget,
} from '@ui/posts/platform-preview/PlatformPreview';
import {
  type PreviewAuthorScope,
  resolvePreviewAuthor,
} from '@ui/posts/platform-preview/preview-author';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@ui/primitives/collapsible';
import { EmptyState } from '@ui/primitives/empty-state';
import PostingSetPicker from '@ui/publisher/PostingSetPicker';
import PostingSignaturePicker from '@ui/publisher/PostingSignaturePicker';
import YouTubeUploadDeclaration from '@ui/publisher/YouTubeUploadDeclaration';
import { resolvePlatformCharLimit } from '@ui-constants/platform-char-limit.constant';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ChannelVideoAlerts from '@/components/channel-video/ChannelVideoAlerts';
import { countCaptionCharacters } from '@/components/posts/character-usage/post-character-usage.util';
import ModalPostChannelList, {
  isChannelSelectable,
} from './ModalPostChannelList';
import ModalPostPlatformCard from './ModalPostPlatformCard';
import {
  PLATFORM_TO_CONTENT_CATEGORY,
  PLATFORM_TO_SYSTEM_PROMPT_KEY,
  PLATFORM_TO_TITLE_CATEGORY,
} from './platform-map.constants';
import { X_STANDARD_POST_LIMIT } from './post-submit.helper';

/**
 * Right column of the schedule modal. Channels: saved posting sets and one row
 * per destination, each with its own Edit. Preview: how the post will look on
 * every channel that is on.
 */
export default function ModalPostPlatformsTab({
  credentials,
  applyEnabledCredentialIds,
  form,
  ingredients,
  platformConfigs,
  isLoading,
  ingredient,
  togglePlatform,
  updatePlatformConfig,
  getMinDateTime,
  scheduleTimezone,
  onConnect,
  isConnecting,
}: ModalPostPlatformsTabProps) {
  const panelLabel = useTranslations('ui.postBatch.panel');
  const translate = useTranslations('ui.postPlatforms');
  const { brandId, organizationId, selectedBrand } = useBrand();
  const globalLabel = form.watch('globalLabel');
  const globalDescription = form.watch('globalDescription');
  const [generatingTitleFor, setGeneratingTitleFor] = useState<string | null>(
    null,
  );
  const [generatingDescFor, setGeneratingDescFor] = useState<string | null>(
    null,
  );
  const [expandedCredentialId, setExpandedCredentialId] = useState<
    string | null
  >(null);
  const [saveLabel, setSaveLabel] = useState('');
  const [selectedSetId, setSelectedSetId] = useState<string | undefined>();
  const {
    createSet,
    expandError,
    expandSet,
    isExpanding,
    isSaving,
    saveError,
    sets,
  } = usePostingSets();
  const { signatures } = usePostingSignatures();
  const media = useMemo(
    () => ingredients ?? (ingredient ? [ingredient] : []),
    [ingredient, ingredients],
  );
  const previewTargets = useMemo(
    () =>
      buildComposerPreviewTargets(
        platformConfigs,
        ingredients ?? (ingredient ? [ingredient] : undefined),
        globalLabel,
        globalDescription,
        { brandId, organizationId, selectedBrand, credentials },
      ),
    [
      brandId,
      organizationId,
      selectedBrand,
      credentials,
      globalDescription,
      globalLabel,
      ingredient,
      ingredients,
      platformConfigs,
    ],
  );

  const getPromptsService = useAuthedService((token) =>
    PromptsService.getInstance(token),
  );

  const { subscribe } = useSocketManager();
  const subscriptionRef = useRef<(() => void) | null>(null);
  const timeoutRef = useRef<NodeJS.Timeout | undefined>(undefined);

  const cleanupSubscription = useCallback(() => {
    if (subscriptionRef.current) {
      subscriptionRef.current();
      subscriptionRef.current = null;
    }
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = undefined;
    }
  }, []);

  // use-effect-audit: ignore releases timers, requests or subscriptions on unmount
  useEffect(() => {
    return () => {
      cleanupSubscription();
    };
  }, [cleanupSubscription]);

  const listenForSocket = useCallback(
    (
      promptId: string,
      credentialId: string,
      field: 'label' | 'description',
    ) => {
      const event = WebSocketPaths.prompt(promptId);
      const setGenerating =
        field === 'label' ? setGeneratingTitleFor : setGeneratingDescFor;

      cleanupSubscription();
      timeoutRef.current = setTimeout(() => {
        logger.error(`Post content generation timed out for ${promptId}`);
        setGenerating(null);
        cleanupSubscription();
      }, 30000);

      const handler = createPromptHandler<string>(
        (result: string) => {
          cleanupSubscription();
          updatePlatformConfig(credentialId, { [field]: result });
          setGenerating(null);
        },
        (error: string) => {
          cleanupSubscription();
          logger.error('Post content generation failed via websocket', error);
          setGenerating(null);
        },
      );

      subscriptionRef.current = subscribe(event, handler);
    },
    [cleanupSubscription, subscribe, updatePlatformConfig],
  );

  const handleGenerateContent = useCallback(
    async (
      credentialId: string,
      platform: string,
      field: 'title' | 'description',
    ) => {
      const channel = platformConfigs.find(
        (config) => config.credentialId === credentialId,
      );
      if (!channel) return;
      const isTitle = field === 'title';
      const original = isTitle
        ? channel.label?.trim() ||
          globalLabel?.trim() ||
          channel.description?.trim() ||
          globalDescription?.trim()
        : channel.description?.trim() || globalDescription?.trim();
      const setGenerating = isTitle
        ? setGeneratingTitleFor
        : setGeneratingDescFor;
      const categoryMap = isTitle
        ? PLATFORM_TO_TITLE_CATEGORY
        : PLATFORM_TO_CONTENT_CATEGORY;

      setGenerating(credentialId);
      const url = 'POST /prompts';

      try {
        const service = await getPromptsService();
        const promptCategory = categoryMap[platform.toLowerCase()];

        if (!promptCategory) {
          throw new Error(`Unsupported platform: ${platform}`);
        }

        // Get the appropriate system prompt key based on field type
        const platformKeys =
          PLATFORM_TO_SYSTEM_PROMPT_KEY[platform.toLowerCase()];
        const systemPromptKey = isTitle
          ? platformKeys?.title
          : platformKeys?.content;

        const prompt = await service.post(
          new Prompt({
            category: promptCategory,
            isSkipEnhancement: false,
            original: original || ingredient?.promptText?.trim() || '',
            systemPromptKey,
            useRAG: true, // Enable RAG if context bases exist
          }),
        );

        logger.info(`${url} success`, { field, platform, promptId: prompt.id });

        listenForSocket(
          prompt.id,
          credentialId,
          isTitle ? 'label' : 'description',
        );
      } catch (error) {
        logger.error(`${url} failed`, error);
        setGenerating(null);
      }
    },
    [
      globalLabel,
      globalDescription,
      getPromptsService,
      listenForSocket,
      platformConfigs,
      ingredient?.promptText,
    ],
  );

  const handleSelectSet = useCallback(
    async (id: string) => {
      const expanded = await expandSet(id);
      setSelectedSetId(id);
      applyEnabledCredentialIds?.(
        expanded.map((target) => target.credentialId),
      );
      for (const target of expanded) {
        if (target.scheduledDate) {
          updatePlatformConfig(target.credentialId, {
            customScheduledDate: target.scheduledDate,
            overrideSchedule: true,
          });
        }
      }
    },
    [applyEnabledCredentialIds, expandSet, updatePlatformConfig],
  );

  const handleSaveCurrent = useCallback(
    async (label: string) => {
      const enabled = platformConfigs.filter((config) => config.enabled);
      if (enabled.length === 0) {
        return;
      }
      const saved = await createSet({
        label,
        targets: enabled.flatMap((config, order) => {
          const platform = parsePlatform(config.platform);
          if (!platform) {
            return [];
          }
          return [
            {
              credentialId: config.credentialId,
              order,
              platform,
              ...(config.signatureIds && config.signatureIds.length > 0
                ? { signatureIds: config.signatureIds }
                : {}),
              targetKey: `${config.platform}:${config.credentialId}`,
            },
          ];
        }),
      });
      setSelectedSetId(saved.id);
      setSaveLabel('');
    },
    [createSet, platformConfigs],
  );

  const handleToggleAll = useCallback(
    (isEnabled: boolean) => {
      applyEnabledCredentialIds?.(
        isEnabled
          ? platformConfigs
              .filter((config) => isChannelSelectable(config, media))
              .map((config) => config.credentialId)
          : [],
      );
    },
    [applyEnabledCredentialIds, media, platformConfigs],
  );

  // Removing the media a channel needs turns that channel off, so it never
  // publishes a post it cannot carry.
  // use-effect-audit: ignore turns off channels whose required media was removed
  useEffect(() => {
    const isBlockedAndOn = (config: IPostPlatformConfig) =>
      config.enabled &&
      Boolean(config.credentialId) &&
      !isChannelSelectable(config, media);
    if (!platformConfigs.some(isBlockedAndOn)) {
      return;
    }
    applyEnabledCredentialIds?.(
      platformConfigs
        .filter((config) => config.enabled && !isBlockedAndOn(config))
        .map((config) => config.credentialId),
    );
  }, [applyEnabledCredentialIds, media, platformConfigs]);

  const handleToggleExpanded = useCallback((credentialId: string) => {
    setExpandedCredentialId((current) =>
      current === credentialId ? null : credentialId,
    );
  }, []);

  // Per-channel overrides, revealed by the channel's Edit button.
  const renderChannelEditor = (config: IPostPlatformConfig) => {
    // Counts the caption this channel will actually publish: its own
    // override when set, the shared caption otherwise.
    const currentLength = countCaptionCharacters(
      config.description || globalDescription,
      config.platform,
    );

    return (
      <div className="space-y-2">
        <ModalPostPlatformCard
          config={config}
          isLoading={
            isLoading || Boolean(generatingTitleFor || generatingDescFor)
          }
          isEnabled={Boolean(config.credentialId) && config.enabled}
          isTwitter={config.platform === CredentialPlatform.TWITTER}
          isYoutube={config.platform === CredentialPlatform.YOUTUBE}
          isInstagram={config.platform === CredentialPlatform.INSTAGRAM}
          currentLength={currentLength}
          charLimit={resolvePlatformCharLimit(config.platform)}
          isLongPostLikelyRefused={
            config.platform === CredentialPlatform.TWITTER &&
            currentLength > X_STANDARD_POST_LIMIT &&
            resolveXLongPostSupport(
              credentials.find((account) => account.id === config.credentialId)
                ?.warmupSignals,
            ) === false
          }
          globalLabel={globalLabel}
          globalDescription={globalDescription}
          generatingTitleFor={generatingTitleFor}
          generatingDescFor={generatingDescFor}
          updatePlatformConfig={updatePlatformConfig}
          getMinDateTime={getMinDateTime}
          scheduleTimezone={scheduleTimezone}
          handleGenerateContent={handleGenerateContent}
        />
        <PostingSignaturePicker
          onChange={(signatureIds) =>
            updatePlatformConfig(config.credentialId, { signatureIds })
          }
          platform={config.platform}
          selectedIds={config.signatureIds ?? []}
          signatures={signatures}
        />
      </div>
    );
  };

  const hasConnectedChannels = platformConfigs.some((config) =>
    Boolean(config.credentialId),
  );
  // Outside the channel editors, so the notice shows beside Schedule.
  const youtubeConfigs = platformConfigs.filter(
    (config) =>
      config.enabled && config.platform === CredentialPlatform.YOUTUBE,
  );

  return (
    <div className="flex flex-col gap-4">
      {hasConnectedChannels || sets.length > 0 ? (
        <PostingSetPicker
          canSave={platformConfigs.some((config) => config.enabled)}
          expandError={expandError ?? undefined}
          isExpanding={isExpanding}
          isSaving={isSaving}
          saveLabel={saveLabel}
          onSaveLabelChange={setSaveLabel}
          onSaveCurrent={(label) => {
            void handleSaveCurrent(label).catch((error) =>
              logger.error('Could not save posting set', error),
            );
          }}
          onSelectSet={(id) => {
            void handleSelectSet(id).catch((error) =>
              logger.error('Could not apply posting set', error),
            );
          }}
          saveError={saveError ?? undefined}
          selectedSetId={selectedSetId}
          sets={sets}
        />
      ) : null}
      <ModalPostChannelList
        platformConfigs={platformConfigs}
        credentials={credentials}
        media={media}
        expandedCredentialId={expandedCredentialId}
        isLoading={isLoading}
        onToggle={togglePlatform}
        onToggleAll={handleToggleAll}
        onToggleExpanded={handleToggleExpanded}
        onConnect={onConnect}
        isConnecting={isConnecting}
        renderEditor={renderChannelEditor}
      />
      <ChannelVideoAlerts
        channels={platformConfigs
          .filter((config) => config.enabled)
          .map((config) => ({
            credentialId: config.credentialId,
            name: config.handle,
            platform: config.platform,
          }))}
        media={media}
      />
      {youtubeConfigs.length > 0 ? (
        <YouTubeUploadDeclaration
          isDisabled={isLoading}
          madeForKids={
            youtubeConfigs.every(
              (config) =>
                config.isMadeForKids === youtubeConfigs[0]?.isMadeForKids,
            )
              ? youtubeConfigs[0]?.isMadeForKids
              : undefined
          }
          onMadeForKidsChange={(isMadeForKids) => {
            for (const config of youtubeConfigs) {
              updatePlatformConfig(config.credentialId, { isMadeForKids });
            }
          }}
        />
      ) : null}
      {platformConfigs.every((config) => !config.enabled) ? (
        <EmptyState description={translate('empty')} size={CardEmptySize.SM} />
      ) : null}
      {/* Collapsed content unmounts, so the preview only renders while open. */}
      <Collapsible>
        <CollapsibleTrigger>{panelLabel('preview')}</CollapsibleTrigger>
        <CollapsibleContent>
          {previewTargets.length > 0 ? (
            <PlatformPreview targets={previewTargets} />
          ) : (
            <EmptyState
              description={translate('previewEmpty')}
              size={CardEmptySize.SM}
            />
          )}
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}

export function buildComposerPreviewTargets(
  platformConfigs: IPostPlatformConfig[],
  ingredients: IIngredient[] | undefined,
  globalLabel = '',
  globalDescription = '',
  authorScope?: PreviewAuthorScope,
): PlatformPreviewTarget[] {
  const media = buildMediaFromIngredients(ingredients);

  return platformConfigs
    .filter(
      (config) =>
        config.enabled &&
        config.isCredentialValid !== false &&
        config.credentialId.trim().length > 0,
    )
    .map((config) => {
      const overrides: Record<string, unknown> = {};

      if (config.platform === CredentialPlatform.INSTAGRAM) {
        const isVideo =
          config.category === PostCategory.VIDEO ||
          media.some((item) => ['short_video', 'video'].includes(item.kind));
        overrides.placement = config.isStory
          ? 'story'
          : isVideo
            ? 'reel'
            : 'feed';
      }

      // YouTube's privacyStatus is an audience choice, so it follows the
      // target's visibility rather than its lifecycle state.
      if (
        config.platform === CredentialPlatform.YOUTUBE &&
        [
          PostVisibility.PRIVATE,
          PostVisibility.PUBLIC,
          PostVisibility.UNLISTED,
        ].includes(config.visibility)
      ) {
        overrides.privacyStatus = config.visibility;
      }

      // The connected account resolves avatar/name/handle. When it cannot be
      // resolved — credentials still loading, or the credential disconnected —
      // the target keeps its own stored handle rather than losing its identity
      // to the brand fallback.
      const resolvedAuthor = authorScope
        ? resolvePreviewAuthor(authorScope, {
            credentialId: config.credentialId,
            platform: config.platform,
          })
        : undefined;
      const fallbackHandle = config.handle?.trim() || undefined;

      return {
        author: resolvedAuthor?.handle
          ? resolvedAuthor
          : { ...resolvedAuthor, handle: fallbackHandle },
        id: config.credentialId,
        caption: config.description || globalDescription,
        media,
        platform: config.platform,
        publishMode: 'scheduled',
        settings: resolveChannelTargetSettings(config.platform, overrides),
        title: config.label || globalLabel,
      };
    });
}
