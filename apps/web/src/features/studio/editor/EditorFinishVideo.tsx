'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import {
  ButtonSize,
  ButtonVariant,
  EditorTrackType,
} from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type {
  AvatarFinishProject,
  AvatarFinishStyle,
} from '@genfeedai/contracts/interfaces';
import {
  buildAvatarFinishProject,
  buildAvatarHookOptions,
} from '@genfeedai/utils/media/avatar-finish.util';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { useMountedRef } from '@hooks/utils/use-mounted-ref/use-mounted-ref';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { EditorProjectsService } from '@services/editor/editor-projects.service';
import { Button } from '@ui/primitives/button';
import Field from '@ui/primitives/field';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import { OptionTile, OptionTileGroup } from '@ui/primitives/option-tile';
import { Skeleton } from '@ui/primitives/skeleton';
import { Heading } from '@ui/typography/heading';
import { Pause, Play } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useMemo, useRef, useState } from 'react';
import type { EditorPreviewRef } from './EditorPreview';
import { useAvatarFinish } from './use-avatar-finish';

const EditorPreview = dynamic(() => import('./EditorPreview'), { ssr: false });
const EditorStill = dynamic(
  () => import('./EditorPreview').then((module) => module.EditorStill),
  { ssr: false },
);

const STYLES: readonly AvatarFinishStyle[] = [
  'original',
  'clean',
  'hook',
  'split',
  'punch',
  'showcase',
];
const MAX_HOOK_LENGTH = 80;

/** The middle of the first caption, so a tile shows what its style adds. */
function tileFrame({ totalDurationFrames, tracks }: AvatarFinishProject) {
  const caption = tracks.find((track) => track.type === EditorTrackType.TEXT)
    ?.clips[0];
  return Math.min(
    Math.max(0, totalDurationFrames - 1),
    caption
      ? caption.startFrame + Math.floor(caption.durationFrames / 2)
      : Math.floor(totalDurationFrames / 2),
  );
}

/**
 * The step after an avatar video is generated: pick how it is dressed, see it
 * on the user's own footage, then export it or carry on in the editor. Nothing
 * is generated again, and nothing is saved until one of the two is pressed.
 */
export default function EditorFinishVideo({ avatarId }: { avatarId: string }) {
  const t = useTranslations('pages.studioEditor.finish');
  const { href } = useOrgUrl();
  const router = useRouter();
  const { selectedBrand } = useBrand();
  const { hasLoadFailed, retrySpeech, speech, shots, video, words } =
    useAvatarFinish(avatarId);
  const getEditorService = useAuthedService((token: string) =>
    EditorProjectsService.getInstance(token),
  );
  const previewRef = useRef<EditorPreviewRef>(null);
  const savedRef = useRef<{ content: string; id: string } | null>(null);
  const isSubmitting = useRef(false);
  const isMounted = useMountedRef();
  const [chosenStyle, setChosenStyle] = useState<AvatarFinishStyle>('clean');
  const [editedHook, setEditedHook] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [busy, setBusy] = useState<'export' | 'open' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const hasWords = speech === 'ready';
  const [offset, setOffset] = useState(0);
  const selectedShots = useMemo(
    () => [...shots.slice(offset), ...shots.slice(0, offset)].slice(0, 3),
    [shots, offset],
  );
  const needsShots = (option: AvatarFinishStyle) =>
    option === 'split' || option === 'showcase';
  const style = !hasWords
    ? 'original'
    : needsShots(chosenStyle) && !shots.length
      ? 'clean'
      : chosenStyle;
  const hooks = useMemo(() => buildAvatarHookOptions(words), [words]);
  const hook = editedHook ?? hooks[0] ?? '';

  const projects = useMemo(() => {
    if (!video) return null;
    const build = (option: AvatarFinishStyle) =>
      buildAvatarFinishProject({
        brand: selectedBrand,
        hook,
        shots: selectedShots,
        style: option,
        video,
        words,
      });
    return {
      clean: build('clean'),
      hook: build('hook'),
      original: build('original'),
      punch: build('punch'),
      split: build('split'),
      showcase: build('showcase'),
    };
  }, [hook, selectedBrand, selectedShots, video, words]);
  const project = projects?.[style];

  async function run(action: 'export' | 'open') {
    if (!project || isSubmitting.current) return;
    isSubmitting.current = true;
    setBusy(action);
    setError(null);
    try {
      const service = await getEditorService();
      // Exporting and then opening the same version is one project, not two.
      const content = JSON.stringify(project, (key, value) =>
        key === 'ingredientUrl' ? undefined : value,
      );
      if (savedRef.current?.content !== content) {
        const { id } = await service.create({
          name: t('projectName'),
          settings: project.settings,
          totalDurationFrames: project.totalDurationFrames,
          tracks: project.tracks,
        });
        savedRef.current = { content, id };
      }
      const projectId = savedRef.current.id;
      if (action === 'export') {
        await service.render(projectId);
        NotificationsService.getInstance().success(t('exportStarted'));
      } else if (isMounted.current) {
        router.push(href(`${APP_ROUTES.STUDIO.EDITOR}/${projectId}`));
      }
    } catch (reason) {
      logger.error('Failed to finish avatar video', reason);
      if (isMounted.current) {
        setError(t(action === 'export' ? 'exportFailed' : 'openFailed'));
      }
    } finally {
      isSubmitting.current = false;
      if (isMounted.current) setBusy(null);
    }
  }

  if (hasLoadFailed) {
    return (
      <InlineMessage className="p-6" tone="error">
        {t('loadFailed')}
      </InlineMessage>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-6 overflow-y-auto p-6 lg:flex-row lg:justify-center">
      <section
        aria-label={t('preview')}
        className="flex w-full max-w-sm shrink-0 flex-col gap-3 self-center lg:self-start"
      >
        {project ? (
          <>
            <EditorPreview
              backgroundColor={project.settings.backgroundColor}
              fps={project.settings.fps}
              height={project.settings.height}
              onPlayingChange={setIsPlaying}
              ref={previewRef}
              totalFrames={project.totalDurationFrames}
              tracks={project.tracks}
              width={project.settings.width}
            />
            <Button
              className="self-center"
              icon={
                isPlaying ? (
                  <Pause aria-hidden="true" className="size-4" />
                ) : (
                  <Play aria-hidden="true" className="size-4" />
                )
              }
              label={t(isPlaying ? 'pause' : 'play')}
              onClick={() => previewRef.current?.toggle()}
              size={ButtonSize.SM}
              variant={ButtonVariant.SECONDARY}
              withWrapper={false}
            />
          </>
        ) : (
          <Skeleton className="aspect-[9/16] w-full" />
        )}
      </section>

      <div className="flex w-full max-w-md flex-col gap-5 self-center lg:self-start">
        <header className="flex flex-col gap-1">
          <Heading as="h1" size="lg">
            {t('title')}
          </Heading>
          <p className="text-sm text-muted-foreground">{t('description')}</p>
        </header>

        {speech === 'failed' || speech === 'empty' ? (
          <div className="flex flex-col items-start gap-2">
            <InlineMessage tone={speech === 'failed' ? 'error' : 'muted'}>
              {t(speech === 'failed' ? 'wordsFailed' : 'wordsEmpty')}
            </InlineMessage>
            {speech === 'failed' ? (
              <Button
                label={t('retry')}
                onClick={retrySpeech}
                size={ButtonSize.SM}
                variant={ButtonVariant.SECONDARY}
                withWrapper={false}
              />
            ) : null}
          </div>
        ) : null}

        <OptionTileGroup<AvatarFinishStyle>
          ariaLabel={t('styles')}
          columns={3}
          onValueChange={setChosenStyle}
          value={style}
        >
          {STYLES.map((option) => {
            const missingShots = needsShots(option) && !shots.length;
            const isUnavailable =
              option !== 'original' && (!hasWords || missingShots);
            const still = isUnavailable ? undefined : projects?.[option];
            return (
              <OptionTile
                description={
                  missingShots && hasWords
                    ? t('noShots')
                    : isUnavailable
                      ? t(speech === 'loading' ? 'loadingWords' : 'noWords')
                      : t(`styleOptions.${option}.description`)
                }
                isBusy={isUnavailable && speech === 'loading'}
                isUnavailable={isUnavailable}
                key={option}
                layout="stack"
                size="sm"
                title={t(`styleOptions.${option}.title`)}
                value={option}
              >
                {still ? (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none block w-full overflow-hidden rounded"
                  >
                    <EditorStill
                      backgroundColor={still.settings.backgroundColor}
                      fps={still.settings.fps}
                      frame={tileFrame(still)}
                      height={still.settings.height}
                      totalFrames={still.totalDurationFrames}
                      tracks={still.tracks}
                      width={still.settings.width}
                    />
                  </span>
                ) : null}
              </OptionTile>
            );
          })}
        </OptionTileGroup>

        {needsShots(style) ? (
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm">
              {t('shots', {
                count: new Set(
                  project?.tracks
                    .find((track) => track.id === 'b-roll')
                    ?.clips.map((clip) => clip.ingredientId),
                ).size,
              })}
            </span>
            {shots.length > 1 ? (
              <Button
                label={t('swap')}
                onClick={() => setOffset((offset + 1) % shots.length)}
                size={ButtonSize.SM}
                variant={ButtonVariant.SECONDARY}
                withWrapper={false}
              />
            ) : null}
          </div>
        ) : null}
        {style === 'hook' ? (
          <div className="flex flex-col items-start gap-2">
            <Field
              className="w-full"
              helpText={t('hookHelp')}
              label={t('hookLabel')}
            >
              <Input
                maxLength={MAX_HOOK_LENGTH}
                onChange={(event) => setEditedHook(event.target.value)}
                value={hook}
              />
            </Field>
            {hooks.length > 1 ? (
              <Button
                label={t('tryAnother')}
                onClick={() =>
                  setEditedHook(
                    hooks[(hooks.indexOf(hook) + 1) % hooks.length] ?? null,
                  )
                }
                size={ButtonSize.SM}
                variant={ButtonVariant.SECONDARY}
                withWrapper={false}
              />
            ) : null}
          </div>
        ) : null}

        {error ? <InlineMessage tone="error">{error}</InlineMessage> : null}

        <div className="flex flex-wrap gap-2">
          <Button
            isDisabled={!project || style === 'original' || busy !== null}
            isLoading={busy === 'export'}
            label={t('export')}
            onClick={() => void run('export')}
            withWrapper={false}
          />
          <Button
            isDisabled={!project || busy !== null}
            isLoading={busy === 'open'}
            label={t('open')}
            onClick={() => void run('open')}
            variant={ButtonVariant.SECONDARY}
            withWrapper={false}
          />
        </div>
      </div>
    </div>
  );
}
