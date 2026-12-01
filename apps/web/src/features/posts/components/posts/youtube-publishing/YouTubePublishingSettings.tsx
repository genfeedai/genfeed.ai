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
import { Button } from '@ui/primitives/button';
import { Checkbox } from '@ui/primitives/checkbox';
import FormControl from '@ui/primitives/field';
import { Input } from '@ui/primitives/input';
import { SelectField } from '@ui/primitives/select';
import Image from 'next/image';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import AiGeneratedLabelField from '@/features/posts/components/posts/ai-generated-label/AiGeneratedLabelField';
import type { YouTubePublishingSettingsProps } from '@/features/posts/props/youtube-publishing.props';

const COVER_WIDTH = 1080;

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
  const savedMadeForKids = post.targetSettings?.madeForKids === true;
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
  const [playlists, setPlaylists] = useState<{
    attempt: number;
    items: YouTubePlaylistOption[];
    status: 'loading' | 'ready' | 'error';
  }>({ attempt: 0, items: [], status: 'loading' });
  const playlistAttempt = playlists.attempt;
  // Plain <option> children only: SelectField does not read fragments.
  const playlistOptions: { label: string; value: string }[] =
    playlists.status === 'loading'
      ? [{ label: translate('playlistLoading'), value: savedPlaylistId }]
      : playlists.status === 'error'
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
            !playlists.items.some((item) => item.id === savedPlaylistId)
              ? [
                  {
                    label: translate('playlistMissing'),
                    value: savedPlaylistId,
                  },
                ]
              : []),
            ...playlists.items.map((item) => ({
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
  const getYouTubeService = useAuthedService(
    (token) => new ServicesService('youtube', token),
  );
  const selectedVisibility = Object.values(PostVisibility).find(
    (value) => value === privacy,
  );
  const brandId = post.brand?.id;
  const credentialId = post.credentialId ?? post.credential?.id;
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

  // use-effect-audit: ignore abortable request; playlistAttempt re-runs it for "Try again"
  useEffect(() => {
    if (!brandId || !credentialId) {
      setPlaylists((current) => ({ ...current, items: [], status: 'error' }));
      return;
    }
    const controller = new AbortController();
    // Each "Try again" bumps the attempt, which starts this load over.
    setPlaylists({ attempt: playlistAttempt, items: [], status: 'loading' });
    void (async () => {
      try {
        const service = await getYouTubeService();
        const items = await service.getYouTubePlaylists(
          brandId,
          credentialId,
          controller.signal,
        );
        if (!controller.signal.aborted)
          setPlaylists((current) => ({ ...current, items, status: 'ready' }));
      } catch {
        if (!controller.signal.aborted)
          setPlaylists((current) => ({
            ...current,
            items: [],
            status: 'error',
          }));
      }
    })();
    return () => controller.abort();
  }, [brandId, credentialId, getYouTubeService, playlistAttempt]);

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
          ...(playlists.status === 'ready'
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
      setError(
        failure instanceof Error ? failure.message : translate('saveFailed'),
      );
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
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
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
          playlists.status === 'ready' && playlists.items.length === 0
            ? translate('playlistEmpty')
            : translate('playlistHelp')
        }
        error={
          playlists.status === 'error'
            ? translate('playlistLoadFailed')
            : undefined
        }
      >
        <SelectField
          name="youtubePlaylist"
          value={playlists.status === 'ready' ? playlistId : savedPlaylistId}
          isDisabled={isSaving || playlists.status !== 'ready'}
          onChange={(event) => setPlaylistId(event.target.value)}
        >
          {playlistOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </SelectField>
      </FormControl>
      {playlists.status === 'error' ? (
        <Button
          label={translate('playlistRetry')}
          variant={ButtonVariant.SECONDARY}
          onClick={() =>
            setPlaylists((current) => ({
              ...current,
              attempt: current.attempt + 1,
            }))
          }
        />
      ) : null}
      <Checkbox
        label={translate('madeForKids')}
        isChecked={madeForKids}
        isDisabled={isSaving}
        onChange={(event) => setMadeForKids(event.target.checked)}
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
        <p role="alert" className="text-sm text-destructive">
          {coverError}
        </p>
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
