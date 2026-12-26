import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { SHELL_ICON_CLASS } from '@ui/constants/shell-chrome.constant';
import CreativeAppPromptBar from '@ui/layout/creative-app-prompt-bar/CreativeAppPromptBar';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import { Label } from '@ui/primitives/label';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@ui/primitives/popover';
import { Progress } from '@ui/primitives/progress';
import { SegmentedControl } from '@ui/primitives/segmented-control';
import PromptBarNotice from '@ui/prompt-bars/components/shell/PromptBarNotice';
import PromptBarCompactSelect from '@ui/prompt-bars/components/toolbar/PromptBarCompactSelect';
import PromptBarIconButton from '@ui/prompt-bars/components/toolbar/PromptBarIconButton';
import PromptBarSendButton from '@ui/prompt-bars/components/toolbar/PromptBarSendButton';
import PromptBarToolbar from '@ui/prompt-bars/components/toolbar/PromptBarToolbar';
import { CirclePlay, Search, SlidersHorizontal, Upload } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { KeyboardEvent } from 'react';
import type {
  ClipperInputFormProps,
  ClipperResultMode,
} from '@/props/studio/clipper.props';

function isClipperResultMode(value: string): value is ClipperResultMode {
  return value === 'raw-cut' || value === 'avatar';
}

/**
 * Where a clip project starts: the source, how to cut it, and the one action
 * that begins. It is a single prompt bar, so the source field, hints, upload
 * progress and errors all live inside the bar rather than around it.
 */
export default function ClipperInputForm({
  draftFilename,
  draftSaveState,
  error,
  generationMode,
  isSubmitting,
  maxClips,
  minViralityScore,
  onAnalyze,
  onCancel,
  onModeChange,
  onStartQuick,
  onSetMaxClips,
  onSetMinViralityScore,
  onSetSourceFile,
  onSetSourceKind,
  onSetYoutubeUrl,
  quickStartHint,
  sourceFile,
  sourceOnly = false,
  sourceKind,
  uploadProgress,
  youtubeUrl,
}: ClipperInputFormProps) {
  const t = useTranslations('pages.studioClipper');
  const hasSource =
    sourceKind === 'youtube'
      ? youtubeUrl.trim().length > 0
      : Boolean(sourceFile);
  const isPrimaryBlocked = isSubmitting || !hasSource;
  const primaryAction = sourceOnly ? onAnalyze : onStartQuick;
  const primaryLabel = sourceOnly
    ? isSubmitting
      ? t('importingSource')
      : t('importAndTranscribe')
    : isSubmitting
      ? t('starting')
      : t('startClipperFactory');
  const hint = sourceOnly ? t('importCreditsNotice') : quickStartHint;
  // A saved draft stays silent; only a failed save is worth interrupting for.
  const isDraftSaveFailed = draftSaveState === 'error';

  const handleSourceKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && !isPrimaryBlocked) {
      event.preventDefault();
      primaryAction();
    }
  };

  return (
    <div className="w-full">
      <CreativeAppPromptBar
        banner={
          error || isDraftSaveFailed ? (
            <>
              {error ? <PromptBarNotice>{error}</PromptBarNotice> : null}
              {isDraftSaveFailed ? (
                <PromptBarNotice
                  data-testid="clipper-draft-save-state"
                  tone="warning"
                >
                  {t('draftSaveFailed')}
                </PromptBarNotice>
              ) : null}
            </>
          ) : undefined
        }
        beforeBody={
          <div className="px-3 pt-3">
            <SegmentedControl
              ariaLabel={t('source')}
              onValueChange={onSetSourceKind}
              options={[
                {
                  icon: <CirclePlay className="size-4 shrink-0" />,
                  label: t('youtubeUrl'),
                  value: 'youtube',
                },
                {
                  icon: <Upload className="size-4 shrink-0" />,
                  label: t('uploadAudioOrVideo'),
                  value: 'upload',
                },
              ]}
              value={sourceKind}
            />
          </div>
        }
        testId="clipper-prompt-bar"
      >
        {sourceKind === 'youtube' ? (
          <div className="grid gap-1.5">
            <Input
              aria-label={t('youtubeUrl')}
              variant="bare"
              className="px-0"
              onChange={(event) => onSetYoutubeUrl(event.target.value)}
              onKeyDown={handleSourceKeyDown}
              placeholder={t('youtubeUrlPlaceholder')}
              type="url"
              value={youtubeUrl}
            />
            <p className="text-xs text-muted-foreground">
              {t('youtubeOwnChannelHint')}
            </p>
          </div>
        ) : (
          <div className="grid gap-1.5">
            <Input
              accept="audio/*,video/*"
              aria-label={t('audioOrVideoFile')}
              variant="bare"
              className="px-0"
              onChange={(event) =>
                onSetSourceFile(event.target.files?.[0] ?? null)
              }
              type="file"
            />
            <p className="text-xs text-muted-foreground">{t('sourceLimits')}</p>
            {sourceFile ? (
              <InlineMessage size="xs">
                {t('fileSizeMegabytes', {
                  name: sourceFile.name,
                  size: (sourceFile.size / 1024 / 1024).toFixed(1),
                })}
              </InlineMessage>
            ) : draftFilename ? (
              <InlineMessage size="xs">
                {t('draftRepickFile', { name: draftFilename })}
              </InlineMessage>
            ) : null}
            {isSubmitting && uploadProgress > 0 ? (
              <div>
                <Progress
                  aria-label={t('uploadProgressAria', {
                    progress: uploadProgress,
                  })}
                  size="sm"
                  value={uploadProgress}
                />
                <p className="mt-1 text-xs text-muted-foreground">
                  {t('uploadingSource', { progress: uploadProgress })}
                </p>
              </div>
            ) : null}
          </div>
        )}
        {hint ? (
          <p className="mt-1.5 text-xs text-muted-foreground">{hint}</p>
        ) : null}
        <PromptBarToolbar
          leading={
            sourceOnly ? null : (
              <>
                <PromptBarCompactSelect
                  ariaLabel={t('generationMode')}
                  icon="source"
                  onChange={(value) => {
                    if (isClipperResultMode(value)) onModeChange(value);
                  }}
                  options={[
                    { label: t('modeRawCut'), value: 'raw-cut' },
                    { label: t('modeAvatar'), value: 'avatar' },
                  ]}
                  value={generationMode}
                />
                <Popover>
                  <PopoverTrigger asChild>
                    <PromptBarIconButton
                      ariaLabel={t('clipSettings')}
                      icon={<SlidersHorizontal className={SHELL_ICON_CLASS} />}
                    />
                  </PopoverTrigger>
                  <PopoverContent
                    align="start"
                    className="w-[min(20rem,calc(100vw-2rem))]"
                    collisionPadding={16}
                    side="top"
                    sideOffset={8}
                  >
                    <div className="grid gap-4">
                      <div className="flex flex-col gap-1.5">
                        <Label
                          htmlFor="max-clips"
                          className="flex items-center justify-between text-xs font-medium text-foreground leading-normal"
                        >
                          <span>{t('maxClips')}</span>
                          <span className="text-muted-foreground">
                            {maxClips}
                          </span>
                        </Label>
                        <Input
                          id="max-clips"
                          type="range"
                          min={1}
                          max={30}
                          value={maxClips}
                          onChange={(event) =>
                            onSetMaxClips(Number(event.target.value))
                          }
                          className="w-full accent-primary"
                        />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <Label
                          htmlFor="min-virality"
                          className="flex items-center justify-between text-xs font-medium text-foreground leading-normal"
                        >
                          <span>{t('minViralityScore')}</span>
                          <span className="text-muted-foreground">
                            {minViralityScore}
                          </span>
                        </Label>
                        <Input
                          id="min-virality"
                          type="range"
                          min={0}
                          max={100}
                          value={minViralityScore}
                          onChange={(event) =>
                            onSetMinViralityScore(Number(event.target.value))
                          }
                          className="w-full accent-primary"
                        />
                      </div>
                    </div>
                  </PopoverContent>
                </Popover>
              </>
            )
          }
          trailing={
            <>
              {onCancel && !sourceOnly ? (
                <Button
                  label={t('cancel')}
                  onClick={onCancel}
                  size={ButtonSize.SM}
                  variant={ButtonVariant.GHOST}
                />
              ) : null}
              {sourceOnly ? null : (
                <Button
                  icon={<Search className="size-3.5" />}
                  isDisabled={isPrimaryBlocked}
                  label={t('reviewHighlightsFirst')}
                  onClick={onAnalyze}
                  size={ButtonSize.SM}
                  variant={ButtonVariant.GHOST}
                />
              )}
              <PromptBarSendButton
                ariaLabel={primaryLabel}
                isDisabled={isPrimaryBlocked}
                isLoading={isSubmitting}
                onClick={primaryAction}
                tooltip={primaryLabel}
              />
            </>
          }
        />
      </CreativeAppPromptBar>
    </div>
  );
}
