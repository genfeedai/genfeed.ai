'use client';

import {
  ButtonVariant,
  IngredientCategory,
  PostVisibility,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { displayedYouTubeAudience } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import { YOUTUBE_AI_GENERATED_SETTING_KEY } from '@genfeedai/contracts/api-types/contracts/youtube-publishing.contract';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { saveDownloadBlob } from '@genfeedai/helpers/media/download/download.helper';
import { useAuthedService } from '@genfeedai/hooks/auth/use-authed-service/use-authed-service';
import { ReleaseGroupsService } from '@genfeedai/services/content/release-groups.service';
import { NotificationsService } from '@genfeedai/services/core/notifications.service';
import {
  ServicesService,
  type YouTubePlaylistOption,
} from '@genfeedai/services/external/services.service';
import { VideosService } from '@genfeedai/services/ingredients/videos.service';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { getJsonApiErrorMessage } from '@services/core/json-api-error-message';
import { Button } from '@ui/primitives/button';
import FormControl from '@ui/primitives/field';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import { SelectField } from '@ui/primitives/select';
import YouTubeUploadDeclaration from '@ui/publisher/YouTubeUploadDeclaration';
import Image from 'next/image';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import AiGeneratedLabelField from '@/features/posts/components/posts/ai-generated-label/AiGeneratedLabelField';
import type { YouTubePublishingSettingsProps } from '@/features/posts/props/youtube-publishing.props';

const COVER_WIDTH = 1080;
const EMPTY_PLAYLISTS: YouTubePlaylistOption[] = [];

function createYouTubeService(token: string): ServicesService {
  return new ServicesService('youtube', token);
}

function readSetting(
  settings: Record<string, unknown> | null | undefined,
  key: string,
): string {
  const value = settings?.[key];
  return typeof value === 'string' ? value : '';
}

export default function YouTubePublishingSettings({
  post,
  onSaved,
  isEmbedded = false,
}: YouTubePublishingSettingsProps) {
  const translate = useTranslations('ui.youtubePublishing');
  const savedPrivacy =
    displayedYouTubeAudience(
      post.visibility,
      post.targetSettings?.privacyStatus,
    ) ?? '';
  const savedMadeForKids =
    typeof post.targetSettings?.madeForKids === 'boolean'
      ? post.targetSettings.madeForKids
      : undefined;
  // On unless turned off: a post saved before this setting existed has none.
  const savedAiGenerated =
    post.targetSettings?.[YOUTUBE_AI_GENERATED_SETTING_KEY] !== false;
  const savedCoverText = readSetting(post.targetSettings, 'thumbnailText');
  const savedCoverFrame = readSetting(
    post.targetSettings,
    'thumbnailFrameSeconds',
  );
  const [privacy, setPrivacy] = useState(savedPrivacy);
  const [madeForKids, setMadeForKids] = useState(savedMadeForKids);
  const [isAiGenerated, setIsAiGenerated] = useState(savedAiGenerated);
  const [coverText, setCoverText] = useState(savedCoverText);
  const [coverFrame, setCoverFrame] = useState(savedCoverFrame);
  const [syncedSettings, setSyncedSettings] = useState({
    aiGenerated: savedAiGenerated,
    coverFrame: savedCoverFrame,
    coverText: savedCoverText,
    madeForKids: savedMadeForKids,
    privacy: savedPrivacy,
  });
  // Adopt refreshed settings for the same post (adjusting state during render).
  if (
    syncedSettings.privacy !== savedPrivacy ||
    syncedSettings.madeForKids !== savedMadeForKids ||
    syncedSettings.aiGenerated !== savedAiGenerated ||
    syncedSettings.coverText !== savedCoverText ||
    syncedSettings.coverFrame !== savedCoverFrame
  ) {
    if (privacy === syncedSettings.privacy) setPrivacy(savedPrivacy);
    if (madeForKids === syncedSettings.madeForKids)
      setMadeForKids(savedMadeForKids);
    if (isAiGenerated === syncedSettings.aiGenerated)
      setIsAiGenerated(savedAiGenerated);
    if (coverText === syncedSettings.coverText) setCoverText(savedCoverText);
    if (coverFrame === syncedSettings.coverFrame)
      setCoverFrame(savedCoverFrame);
    setSyncedSettings({
      aiGenerated: savedAiGenerated,
      coverFrame: savedCoverFrame,
      coverText: savedCoverText,
      madeForKids: savedMadeForKids,
      privacy: savedPrivacy,
    });
  }
  const savedPlaylistId = readSetting(post.targetSettings, 'playlistId');
  const [playlistId, setPlaylistId] = useState(savedPlaylistId);
  const [syncedPlaylistId, setSyncedPlaylistId] = useState(savedPlaylistId);
  if (syncedPlaylistId !== savedPlaylistId) {
    if (playlistId === syncedPlaylistId) setPlaylistId(savedPlaylistId);
    setSyncedPlaylistId(savedPlaylistId);
  }
  // The post detail read sends `brandId`; `brand` is only populated on reads
  // that include it, and is otherwise just the id.
  const brandId = post.brandId ?? post.brand?.id;
  const credentialId = post.credentialId ?? post.credential?.id;
  const hasPlaylistChannel = Boolean(brandId && credentialId);
  const playlistQuery = useAuthedQuery({
    enabled: hasPlaylistChannel,
    queryFn: (service, signal) =>
      service.getYouTubePlaylists(brandId ?? '', credentialId ?? '', signal),
    queryKey: ['youtube-playlists', brandId, credentialId],
    retry: false,
    service: createYouTubeService,
  });
  const playlistItems = playlistQuery.data ?? EMPTY_PLAYLISTS;
  const playlistStatus: 'loading' | 'ready' | 'error' = !hasPlaylistChannel
    ? 'error'
    : playlistQuery.isFetching && !playlistQuery.data
      ? 'loading'
      : playlistQuery.isError
        ? 'error'
        : playlistQuery.data
          ? 'ready'
          : 'loading';
  // Plain <option> children only: SelectField does not read fragments.
  const playlistOptions: { label: string; value: string }[] =
    playlistStatus === 'loading'
      ? [{ label: translate('playlistLoading'), value: savedPlaylistId }]
      : playlistStatus === 'error'
        ? [
            {
              label: savedPlaylistId
                ? translate('playlistSavedUnchanged')
                : translate('playlistUnavailable'),
              value: savedPlaylistId,
            },
          ]
        : [
            { label: translate('noPlaylist'), value: '' },
            ...(savedPlaylistId &&
            !playlistItems.some((item) => item.id === savedPlaylistId)
              ? [
                  {
                    label: translate('playlistMissing'),
                    value: savedPlaylistId,
                  },
                ]
              : []),
            ...playlistItems.map((item) => ({
              label: item.title,
              value: item.id,
            })),
          ];
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const getReleasesService = useAuthedService((token) =>
    ReleaseGroupsService.getInstance(token),
  );
  const getVideosService = useAuthedService((token) =>
    VideosService.getInstance(token),
  );
  const selectedVisibility = Object.values(PostVisibility).find(
    (value) => value === privacy,
  );
  const videoId = post.ingredients?.find(
    (ingredient) => ingredient.category === IngredientCategory.VIDEO,
  )?.id;
  // Preview state is tagged with the inputs it was rendered from, so a preview
  // for an earlier video, title or frame is never shown or downloaded.
  const coverKey = JSON.stringify([
    post.id,
    videoId,
    brandId,
    coverText.trim(),
    coverFrame.trim(),
  ]);
  const [renderedCover, setRenderedCover] = useState<{
    blob: Blob;
    key: string;
    url: string;
  } | null>(null);
  const [renderingKey, setRenderingKey] = useState<string | null>(null);
  const [renderedError, setRenderedError] = useState<{
    key: string;
    message: string;
  } | null>(null);
  const renderController = useRef<AbortController | null>(null);
  const cover = renderedCover?.key === coverKey ? renderedCover : null;
  const isRendering = renderingKey === coverKey;
  const coverError =
    renderedError?.key === coverKey ? renderedError.message : null;

  // use-effect-audit: ignore releases timers, requests or subscriptions on unmount
  useEffect(() => {
    return () => renderController.current?.abort();
  }, []);

  // use-effect-audit: ignore releases the object URL when the cover changes or unmounts
  useEffect(() => {
    if (!renderedCover) return;
    return () => URL.revokeObjectURL(renderedCover.url);
  }, [renderedCover]);

  function coverFrameSeconds(): number | undefined {
    const seconds = Number(coverFrame);
    return coverFrame.trim() !== '' && Number.isFinite(seconds) && seconds >= 0
      ? seconds
      : undefined;
  }

  async function previewCover() {
    if (!videoId) return;
    renderController.current?.abort();
    const controller = new AbortController();
    renderController.current = controller;
    const key = coverKey;
    setRenderingKey(key);
    setRenderedError(null);
    try {
      const service = await getVideosService();
      const blob = await service.getCover(
        videoId,
        {
          brandId,
          timeInSeconds: coverFrameSeconds(),
          title: coverText.trim() || undefined,
          width: COVER_WIDTH,
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setRenderedCover({ blob, key, url: URL.createObjectURL(blob) });
    } catch {
      if (!controller.signal.aborted)
        setRenderedError({ key, message: translate('coverFailed') });
    } finally {
      setRenderingKey((current) => (current === key ? null : current));
    }
  }

  async function save() {
    if (!selectedVisibility) return;
    setIsSaving(true);
    setError(null);
    try {
      const service = await getReleasesService();
      const release = await service.ensureFromPost(post.id);
      await service.updateTarget(release.id, post.id, {
        ...(post.targetExecutionState === TargetExecutionState.DRAFT
          ? { executionState: TargetExecutionState.DRAFT }
          : {}),
        settings: {
          ...post.targetSettings,
          [YOUTUBE_AI_GENERATED_SETTING_KEY]: isAiGenerated,
          madeForKids,
          // While the list is unavailable the saved choice is kept as it is.
          ...(playlistStatus === 'ready'
            ? { playlistId: playlistId || undefined }
            : {}),
          privacyStatus: selectedVisibility,
          thumbnailFrameSeconds: coverFrame.trim() || undefined,
          thumbnailText: coverText.trim() || undefined,
        },
        visibility: selectedVisibility,
      });
      NotificationsService.getInstance().success(translate('saved'));
      try {
        await onSaved?.();
      } catch {
        NotificationsService.getInstance().warning(translate('refreshFailed'));
      }
    } catch (failure) {
      setError(getJsonApiErrorMessage(failure, translate('saveFailed')));
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <section
      aria-label={translate('sectionLabel')}
      className={cn(
        'space-y-3',
        !isEmbedded && 'rounded-lg border border-border p-4',
      )}
    >
      {isEmbedded ? null : (
        <h3 className="text-sm font-semibold">{translate('title')}</h3>
      )}
      {error ? <InlineMessage tone="error">{error}</InlineMessage> : null}
      <FormControl label={translate('privacy')}>
        <SelectField
          name="youtubePrivacy"
          value={privacy}
          isDisabled={isSaving}
          onChange={(event) => setPrivacy(event.target.value)}
        >
          <option value="">{translate('choosePrivacy')}</option>
          <option value={PostVisibility.PRIVATE}>{translate('private')}</option>
          <option value={PostVisibility.UNLISTED}>
            {translate('unlisted')}
          </option>
          <option value={PostVisibility.PUBLIC}>{translate('public')}</option>
        </SelectField>
      </FormControl>
      <FormControl
        label={translate('playlist')}
        helpText={
          playlistStatus === 'ready' && playlistItems.length === 0
            ? translate('playlistEmpty')
            : translate('playlistHelp')
        }
        error={
          playlistStatus === 'error'
            ? translate('playlistLoadFailed')
            : undefined
        }
      >
        <SelectField
          name="youtubePlaylist"
          value={playlistStatus === 'ready' ? playlistId : savedPlaylistId}
          isDisabled={isSaving || playlistStatus !== 'ready'}
          onChange={(event) => setPlaylistId(event.target.value)}
        >
          {playlistOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </SelectField>
      </FormControl>
      {playlistStatus === 'error' ? (
        <Button
          label={translate('playlistRetry')}
          variant={ButtonVariant.SECONDARY}
          onClick={() => void playlistQuery.refetch()}
        />
      ) : null}
      <YouTubeUploadDeclaration
        madeForKids={madeForKids}
        isDisabled={isSaving}
        onMadeForKidsChange={setMadeForKids}
      />
      <AiGeneratedLabelField
        isChecked={isAiGenerated}
        isDisabled={isSaving}
        onChange={setIsAiGenerated}
      />
      <Input
        label={translate('coverTitle')}
        name="youtubeCoverTitle"
        value={coverText}
        maxLength={120}
        isDisabled={isSaving}
        onChange={(event) => {
          renderController.current?.abort();
          setCoverText(event.target.value);
        }}
      />
      <Input
        label={translate('coverFrame')}
        name="youtubeCoverFrame"
        type="number"
        min={0}
        step="0.5"
        value={coverFrame}
        isDisabled={isSaving}
        onChange={(event) => {
          renderController.current?.abort();
          setCoverFrame(event.target.value);
        }}
      />
      <p className="text-xs text-muted-foreground">{translate('coverHint')}</p>
      {videoId ? (
        <Button
          label={isRendering ? translate('rendering') : translate('preview')}
          variant={ButtonVariant.SECONDARY}
          isDisabled={isRendering}
          isLoading={isRendering}
          onClick={() => void previewCover()}
        />
      ) : (
        <p className="text-xs text-muted-foreground">
          {translate('coverNeedsVideo')}
        </p>
      )}
      {coverError ? (
        <InlineMessage tone="error">{coverError}</InlineMessage>
      ) : null}
      {cover ? (
        <div className="space-y-2">
          <Image
            src={cover.url}
            alt={translate('coverPreviewAlt')}
            width={COVER_WIDTH / 4}
            height={(COVER_WIDTH / 4) * (16 / 9)}
            unoptimized
            className="h-auto w-40 rounded-lg border border-border"
          />
          <Button
            label={translate('downloadCover')}
            variant={ButtonVariant.SECONDARY}
            onClick={() =>
              saveDownloadBlob(cover.blob, `youtube-cover-${post.id}.jpg`)
            }
          />
        </div>
      ) : null}
      <Button
        label={isSaving ? translate('saving') : translate('save')}
        variant={ButtonVariant.SECONDARY}
        isDisabled={!selectedVisibility || isSaving}
        isLoading={isSaving}
        onClick={() => void save()}
      />
    </section>
  );
}
