'use client';
import { useBrand } from '@contexts/user/brand-context/brand-context';
import { AgentMediaArtifactPreview } from '@genfeedai/agent/components/AgentMediaArtifactPreview';
import { ContentLibraryPicker } from '@genfeedai/agent/components/ContentLibraryPicker';
import {
  ButtonSize,
  ButtonVariant,
  IngredientStatus,
} from '@genfeedai/contracts';
import type { BrandRemixStoryboardScene } from '@genfeedai/contracts/api-types/contracts/brand-remix-run.contract';
import type { Video } from '@genfeedai/models/ingredients/video.model';
import { isVoiceOfBrand } from '@helpers/voice/voice-brand.helper';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useResetOnChange } from '@hooks/utils/use-reset-on-change/use-reset-on-change';
import { getJsonApiErrorMessage } from '@services/core/json-api-error-message';
import { VideosService } from '@services/ingredients/videos.service';
import VideoPlayer from '@ui/display/video-player/VideoPlayer';
import UsageCostNote from '@ui/feedback/usage-cost-note/UsageCostNote';
import { Button } from '@ui/primitives/button';
import Field from '@ui/primitives/field';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import { Textarea } from '@ui/primitives/textarea';
import { MetaLine } from '@ui/typography/meta-line';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useVoiceCatalog } from '@/features/library/voices/hooks/use-voice-catalog';
import type { StoryboardRunScenesProps } from '@/features/studio/props/storyboard.props';
import StoryboardAnimatic from '@/features/studio/storyboard/components/StoryboardAnimatic';
import StoryboardSelect from '@/features/studio/storyboard/components/StoryboardSelect';
import { useStoryboardAssets } from '@/features/studio/storyboard/hooks/use-storyboard-assets';
import { getStoryboardAssetLabel } from '@/features/studio/storyboard/utils/storyboard-asset-label';
import { getStoryboardScenePreview } from '@/features/studio/storyboard/utils/storyboard-scene-preview';
import { useTopbarBalances } from '@/hooks/data/billing/use-topbar-balances/use-topbar-balances';
import { useAvatarImages } from '@/hooks/data/ingredients/use-avatar-images/use-avatar-images';

const LIBRARY_VIDEO_STATUSES: string[] = ['UPLOADED', 'GENERATED', 'VALIDATED'];
const EMPTY_VIDEOS: Video[] = [];

export default function StoryboardRunScenes({
  run,
  actions,
  isWorking,
}: StoryboardRunScenesProps) {
  const t = useTranslations('pages.studioStoryboard.scenes');
  const { organizationId } = useBrand();
  const { genfeedBalance } = useTopbarBalances();
  const { avatars, isLoading: avatarsLoading } =
    useAvatarImages(organizationId);
  const { voices, isLoading: voicesLoading } = useVoiceCatalog({
    isActive: true,
    status: [
      IngredientStatus.UPLOADED,
      IngredientStatus.GENERATED,
      IngredientStatus.VALIDATED,
    ],
  });
  const avatarOptions = avatars
    .filter(
      (avatar) =>
        avatar.brandId === run.brandId &&
        ['UPLOADED', 'GENERATED', 'VALIDATED'].includes(avatar.status ?? ''),
    )
    .map((avatar) => ({
      value: avatar.id,
      label: getStoryboardAssetLabel(avatar) ?? t('avatar'),
    }));
  const voiceOptions = voices
    .filter(
      (voice) =>
        isVoiceOfBrand(voice, run.brandId) &&
        (voice.externalVoiceId || voice.sampleAudioUrl),
    )
    .map((voice) => ({
      value: voice.id,
      label: getStoryboardAssetLabel(voice) ?? t('voice'),
    }));
  const [storyboard, setStoryboard] = useState(run.concept?.storyboard ?? []);
  const [isPickerOpen, setPickerOpen] = useState(false);
  // Read while the picker is open; reopening it offers the cached videos at
  // once and refreshes them in the background.
  const libraryQuery = useAuthedQuery<VideosService, Video[]>({
    enabled: isPickerOpen && Boolean(run.brandId),
    queryFn: async (service, signal) => {
      const list = await service.findAll(
        {
          brandId: run.brandId,
          scope: 'USER',
          status: LIBRARY_VIDEO_STATUSES,
          limit: 100,
        },
        signal,
      );
      return list.filter(
        (video) =>
          LIBRARY_VIDEO_STATUSES.includes(video.status ?? '') &&
          video.scope === 'USER' &&
          video.brandId === run.brandId,
      );
    },
    queryKey: ['storyboard-source-videos', run.brandId],
    service: (token: string) => VideosService.getInstance(token),
  });
  const videos = libraryQuery.data ?? EMPTY_VIDEOS;
  const pipeline = run.scenePipeline;
  const sceneAssets = useStoryboardAssets(
    `${run.id}:${run.revision}`,
    run.brandId,
    Object.values(pipeline?.scenes ?? {})
      .flatMap((scene) => [
        ...(scene.video.state === 'ready' && scene.video.assetId
          ? [{ id: scene.video.assetId, kind: 'video' as const }]
          : []),
        ...(scene.image.state === 'ready' && scene.image.assetId
          ? [{ id: scene.image.assetId, kind: 'image' as const }]
          : []),
      ])
      .concat(
        (pipeline?.analysis?.keyframes ?? []).map((frame) => ({
          id: frame.assetId,
          kind: 'image' as const,
        })),
      ),
  );
  const runAssets = useStoryboardAssets(
    `${run.id}:${run.revision}`,
    run.brandId,
    [
      ...(pipeline?.state === 'ready' && pipeline.assembly?.assetId
        ? [{ id: pipeline.assembly.assetId, kind: 'video' as const }]
        : []),
      ...(run.analysisSource?.assetId
        ? [{ id: run.analysisSource.assetId, kind: 'video' as const }]
        : []),
    ],
  );
  const preview =
    pipeline?.state === 'ready'
      ? runAssets[`video:${pipeline.assembly?.assetId}`]?.cdnUrl
      : undefined;
  const source = runAssets[`video:${run.analysisSource?.assetId}`];
  const sourcePreview = source?.cdnUrl;
  const sourceLabel = getStoryboardAssetLabel(source) ?? t('analysisPreview');
  const active =
    pipeline &&
    ['analysing', 'generating', 'assembling'].includes(pipeline.state);
  const immutable = Boolean(
    run.review ||
      run.reviewClaim ||
      [
        'in_review',
        'approved',
        'paid_draft_ready',
        'paid_draft_creating',
      ].includes(run.phase),
  );
  const disabled = isWorking || Boolean(active) || immutable;
  useResetOnChange([run.concept], () => {
    setStoryboard(run.concept?.storyboard ?? []);
  });
  const libraryError =
    isPickerOpen && libraryQuery.error
      ? getJsonApiErrorMessage(libraryQuery.error, t('libraryError'))
      : undefined;
  const patch = (index: number, edit: Partial<BrandRemixStoryboardScene>) =>
    setStoryboard((current) =>
      current.map((scene, position) =>
        position === index ? { ...scene, ...edit } : scene,
      ),
    );
  const move = (index: number, delta: number) =>
    setStoryboard((current) => {
      const copy = [...current];
      const other = index + delta;
      if (other < 0 || other >= copy.length) return current;
      [copy[index], copy[other]] = [copy[other], copy[index]];
      return copy.map((scene, position) => ({
        ...scene,
        ordinal: position + 1,
      }));
    });
  const dirty =
    JSON.stringify(storyboard) !==
    JSON.stringify(run.concept?.storyboard ?? []);
  const hasIncompleteIdentity = storyboard.some(
    (scene) =>
      scene.identity &&
      (!scene.identity.avatarAssetId || !scene.identity.speechVoiceId),
  );
  const canCancel =
    Boolean(pipeline?.operation) &&
    !immutable &&
    (Boolean(active) || pipeline?.state === 'partial_failure');
  const isRecordingAcceptedWork = Object.values(pipeline?.scenes ?? {}).some(
    (scene) =>
      [scene.image.state, scene.video.state].some(
        (state) => state === 'claimed' || state === 'submitted',
      ),
  );
  const canResume =
    Boolean(pipeline?.operation) &&
    !immutable &&
    (pipeline?.state === 'partial_failure' ||
      (pipeline?.state === 'cancelled' && !isRecordingAcceptedWork));
  return (
    <section
      aria-label={t('title')}
      className="space-y-4 border-t border-border pt-4"
    >
      <h3 className="font-semibold">{t('title')}</h3>
      <p className="text-xs text-muted-foreground">{t('limits')}</p>
      <p className="text-xs">{t('provenance')}</p>
      <div className="flex flex-wrap gap-2">
        <Button
          label={t('attach')}
          isDisabled={disabled}
          onClick={() => setPickerOpen(true)}
          size={ButtonSize.SM}
          variant={ButtonVariant.SECONDARY}
        />
        {run.analysisSource ? (
          <Button
            label={t('remove')}
            isDisabled={disabled}
            onClick={() => void actions.attachSceneSource(null)}
            size={ButtonSize.SM}
            variant={ButtonVariant.GHOST}
          />
        ) : null}
      </div>
      {run.analysisSource ? (
        <p className="text-xs">
          {t('selectedSource', { id: sourceLabel ?? t('analysisPreview') })}
        </p>
      ) : null}
      {sourcePreview ? (
        <VideoPlayer
          src={sourcePreview}
          ariaLabel={t('analysisPreview')}
          className="max-w-sm"
        />
      ) : null}
      {libraryError ? (
        <InlineMessage tone="error">{libraryError}</InlineMessage>
      ) : null}
      <ContentLibraryPicker
        isOpen={isPickerOpen}
        onOpenChange={setPickerOpen}
        items={videos.map((video) => ({
          brandId: video.brandId ?? null,
          id: video.id,
          contentType: 'video',
          contentTitle: getStoryboardAssetLabel(video) ?? t('analysisPreview'),
          thumbnailUrl: video.thumbnailUrl,
        }))}
        onSelect={(item) => {
          setPickerOpen(false);
          void actions.attachSceneSource(item.id);
        }}
      />
      <div role="status" aria-live="polite">
        {pipeline
          ? t('status', { state: pipeline.state })
          : t('awaitingAnalysis')}
      </div>
      {pipeline?.error ? (
        <InlineMessage tone="error">{pipeline.error}</InlineMessage>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          label={t('analyze')}
          isDisabled={disabled || dirty}
          onClick={() => void actions.quoteScenes({ operation: 'analysis' })}
          size={ButtonSize.SM}
          variant={ButtonVariant.SECONDARY}
        />
        <Button
          label={t('quote')}
          isDisabled={disabled || dirty || storyboard.length < 2}
          onClick={() => void actions.quoteScenes({ operation: 'generate' })}
          size={ButtonSize.SM}
          variant={ButtonVariant.DEFAULT}
        />
        {canCancel ? (
          <Button
            label={t('cancel')}
            isDisabled={isWorking}
            onClick={() => void actions.cancelScenes()}
            size={ButtonSize.SM}
            variant={ButtonVariant.SECONDARY}
          />
        ) : null}
        {canResume ? (
          <Button
            label={t('resume')}
            isDisabled={isWorking}
            onClick={() => void actions.resumeScenes()}
            size={ButtonSize.SM}
            variant={ButtonVariant.SECONDARY}
          />
        ) : null}
      </div>
      {pipeline?.quote && pipeline.state === 'quoted' ? (
        <div className="space-y-2 rounded-lg border border-border p-3">
          <p className="text-xs">
            {t('expires', { time: pipeline.quote.expiresAt })}
          </p>
          <ul className="space-y-1 text-xs">
            {pipeline.quote.items.map((line) => (
              <li key={line.key}>
                <MetaLine
                  isInline
                  items={[
                    line.sceneId
                      ? t('scene', {
                          ordinal:
                            storyboard.findIndex(
                              (scene) => scene.id === line.sceneId,
                            ) + 1,
                        })
                      : null,
                    line.stage,
                    line.billingMode,
                  ]}
                />
              </li>
            ))}
          </ul>
          <UsageCostNote
            credits={pipeline.quote.total}
            remaining={genfeedBalance}
          />
          <Button
            label={t('accept')}
            isDisabled={
              disabled ||
              dirty ||
              Date.parse(pipeline.quote.expiresAt) <= Date.now()
            }
            onClick={() => void actions.executeScenes()}
            size={ButtonSize.SM}
            variant={ButtonVariant.DEFAULT}
          />
        </div>
      ) : null}
      <StoryboardAnimatic
        scope={`${run.id}:${run.revision}:${JSON.stringify(storyboard)}`}
        shots={storyboard.map((scene) => {
          const image = scene.id
            ? pipeline?.scenes[scene.id]?.image
            : undefined;
          return {
            id: scene.id ?? `shot-${scene.ordinal}`,
            ordinal: scene.ordinal,
            durationSeconds: scene.durationSeconds ?? null,
            dialogue: scene.narration,
            stillUrl:
              image?.state === 'ready' && image.assetId
                ? (sceneAssets[`image:${image.assetId}`]?.cdnUrl ?? undefined)
                : undefined,
          };
        })}
      />
      {storyboard.map((scene, index) => {
        const progress = scene.id ? pipeline?.scenes[scene.id] : undefined;
        const media = getStoryboardScenePreview(scene, pipeline, sceneAssets);
        return (
          <div
            key={scene.id ?? scene.ordinal}
            className="space-y-3 border-t border-border pt-3"
          >
            <h4 className="text-sm font-medium">
              {t('scene', { ordinal: index + 1 })}
            </h4>
            <div className="max-w-sm">
              {media?.url ? (
                <AgentMediaArtifactPreview
                  assets={[
                    {
                      kind: media.kind,
                      url: media.url,
                      title: t('scene', { ordinal: index + 1 }),
                    },
                  ]}
                  displayMode="featured"
                />
              ) : (
                <p className="flex aspect-video items-center justify-center rounded-md border border-border text-xs text-muted-foreground">
                  {t.has?.('previewUnavailable')
                    ? t('previewUnavailable')
                    : 'Preview unavailable'}
                </p>
              )}
              {media?.isSourceFrame ? (
                <p className="mt-1 text-xs text-muted-foreground">
                  {t.has?.('sourceFrame') ? t('sourceFrame') : 'Source frame'}
                </p>
              ) : null}
            </div>
            {scene.sourceObservation ? (
              <p className="text-xs text-muted-foreground">
                {t('observation', {
                  start: scene.sourceObservation.startSeconds,
                  end: scene.sourceObservation.endSeconds,
                  keyframe: scene.sourceObservation.keyframeSeconds,
                })}{' '}
                {scene.sourceObservation.semanticIntent}
              </p>
            ) : null}
            <Field label={t('visual')}>
              {disabled ? (
                <p className="whitespace-pre-wrap break-words text-sm">
                  {scene.visualIntent}
                </p>
              ) : (
                <Textarea
                  value={scene.visualIntent}
                  maxLength={1000}
                  rows={3}
                  onChange={(event) =>
                    patch(index, { visualIntent: event.target.value })
                  }
                />
              )}
            </Field>
            <Field label={t('narration')}>
              {disabled ? (
                <p className="whitespace-pre-wrap break-words text-sm">
                  {scene.narration || '—'}
                </p>
              ) : (
                <Textarea
                  value={scene.narration ?? ''}
                  maxLength={1000}
                  rows={3}
                  onChange={(event) =>
                    patch(index, { narration: event.target.value })
                  }
                />
              )}
            </Field>
            <Input
              label={t('duration')}
              value={String(scene.durationSeconds ?? 5)}
              disabled={disabled}
              type="number"
              min={3}
              max={15}
              onChange={(event) =>
                patch(index, { durationSeconds: Number(event.target.value) })
              }
            />
            <div className="grid gap-2 sm:grid-cols-2">
              <StoryboardSelect
                ariaLabel={t('avatar')}
                placeholder={t('avatar')}
                value={scene.identity?.avatarAssetId ?? ''}
                options={avatarOptions}
                isDisabled={disabled || avatarsLoading}
                onChange={(value) =>
                  patch(index, {
                    identity: {
                      avatarAssetId: value ?? '',
                      speechVoiceId: scene.identity?.speechVoiceId ?? '',
                    },
                  })
                }
              />
              <StoryboardSelect
                ariaLabel={t('voice')}
                placeholder={t('voice')}
                value={scene.identity?.speechVoiceId ?? ''}
                options={voiceOptions}
                isDisabled={disabled || voicesLoading}
                onChange={(value) =>
                  patch(index, {
                    identity: {
                      avatarAssetId: scene.identity?.avatarAssetId ?? '',
                      speechVoiceId: value ?? '',
                    },
                  })
                }
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                label={t('up')}
                isDisabled={disabled || index === 0}
                onClick={() => move(index, -1)}
                size={ButtonSize.XS}
                variant={ButtonVariant.GHOST}
              />
              <Button
                label={t('down')}
                isDisabled={disabled || index === storyboard.length - 1}
                onClick={() => move(index, 1)}
                size={ButtonSize.XS}
                variant={ButtonVariant.GHOST}
              />
              <Button
                label={t('drop')}
                isDisabled={disabled || storyboard.length <= 2}
                onClick={() =>
                  setStoryboard(
                    storyboard
                      .filter((_, position) => position !== index)
                      .map((item, position) => ({
                        ...item,
                        ordinal: position + 1,
                      })),
                  )
                }
                size={ButtonSize.XS}
                variant={ButtonVariant.GHOST}
              />
              <Button
                label={t('defaultIdentity')}
                isDisabled={disabled}
                onClick={() => patch(index, { identity: undefined })}
                size={ButtonSize.XS}
                variant={ButtonVariant.GHOST}
              />
              {progress && scene.id ? (
                <>
                  <Button
                    label={t('repairVideo')}
                    isDisabled={disabled || dirty}
                    onClick={() =>
                      void actions.quoteScenes({
                        operation: 'repair',
                        sceneId: scene.id,
                        repairStage: 'video',
                      })
                    }
                    size={ButtonSize.XS}
                    variant={ButtonVariant.SECONDARY}
                  />
                  <Button
                    label={t('repairImage')}
                    isDisabled={disabled || dirty}
                    onClick={() =>
                      void actions.quoteScenes({
                        operation: 'repair',
                        sceneId: scene.id,
                        repairStage: 'image',
                      })
                    }
                    size={ButtonSize.XS}
                    variant={ButtonVariant.SECONDARY}
                  />
                </>
              ) : null}
            </div>
            {progress ? (
              <InlineMessage role="none" size="xs" tone="muted">
                {t('progress', {
                  image: progress.image.state,
                  video: progress.video.state,
                  planned: scene.durationSeconds ?? 0,
                  actual: progress.actualDurationSeconds ?? 0,
                })}{' '}
                {progress.image.error ?? progress.video.error}
              </InlineMessage>
            ) : null}
          </div>
        );
      })}
      {hasIncompleteIdentity ? (
        <InlineMessage size="xs" tone="error">
          {t('identityPairRequired')}
        </InlineMessage>
      ) : null}
      {dirty ? (
        <InlineMessage size="xs" tone="muted">
          {t.has?.('unsavedChanges') ? t('unsavedChanges') : 'Unsaved changes'}
        </InlineMessage>
      ) : null}
      <Button
        label={t('save')}
        isDisabled={disabled || !dirty || hasIncompleteIdentity}
        onClick={() => void actions.saveScenes({ concept: { storyboard } })}
        size={ButtonSize.SM}
        variant={ButtonVariant.SECONDARY}
      />
      {preview ? (
        <VideoPlayer
          src={preview}
          ariaLabel={t('outputPreview')}
          className="max-w-lg"
        />
      ) : null}
    </section>
  );
}
