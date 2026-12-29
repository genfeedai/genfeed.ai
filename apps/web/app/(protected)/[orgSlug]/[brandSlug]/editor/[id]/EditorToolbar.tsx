'use client';

import {
  ButtonSize,
  ButtonVariant,
  type IngredientFormat,
} from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import { Slider } from '@ui/primitives/slider';
import {
  ArrowLeft,
  Film,
  Music,
  Pause,
  Play,
  Redo2,
  Scissors,
  SkipBack,
  SkipForward,
  StepBack,
  StepForward,
  Trash2,
  Undo2,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { EDITOR_FORMAT_OPTIONS } from '@/features/studio/editor/editor-formats';
import type { EditorToolbarProps } from '@/features/studio/props/editor-toolbar.props';

import EditorSaveIndicator from './EditorSaveIndicator';
import { formatPlaybackFrameTime } from './editor-time-format.util';

function EditorToolbar({
  projectName,
  format,
  isPlaying,
  currentFrame,
  totalFrames,
  fps,
  zoom,
  isDirty,
  saveStatus,
  canUndo,
  canRedo,
  canSplitClip = false,
  canDeleteClip = false,
  isRendering,
  isReadOnly = false,
  onPlayPause,
  onSeekStart,
  onSeekEnd,
  onStepBack,
  onStepForward,
  onZoomChange,
  onFormatChange,
  onAddVideoTrack,
  onAddAudioTrack,
  onSplitClip,
  onDeleteClip,
  onSave,
  onUndo,
  onRedo,
  onRender,
  onBack,
}: EditorToolbarProps) {
  const translateText = useTranslations('pages.studioEditorPanels.toolbar');

  const t = useTranslations('pages.studioEditorLock');
  const translate = useTranslations('pages.studioEditor.toolbar');

  return (
    <div className="flex flex-wrap items-center justify-between gap-y-2 border-b border-border bg-card px-4 py-2">
      {/* Left section - Navigation & Project info */}
      <div className="flex items-center gap-4">
        <Button
          withWrapper={false}
          variant={ButtonVariant.GHOST}
          size={ButtonSize.SM}
          onClick={onBack}
          icon={<ArrowLeft className="size-4" />}
        >
          {translateText('back')}
        </Button>

        <div className="flex items-center gap-2">
          <span className="font-medium">{projectName}</span>
          {isReadOnly ? (
            <span className="text-xs text-muted-foreground">
              {t('readOnlyBadge')}
            </span>
          ) : (
            <EditorSaveIndicator isDirty={isDirty} saveStatus={saveStatus} />
          )}
        </div>
      </div>

      <div className="flex items-center gap-2">
        <Button
          withWrapper={false}
          variant={ButtonVariant.GHOST}
          size={ButtonSize.ICON}
          onClick={onSeekStart}
          tooltip={translateText('goToStart')}
          icon={<SkipBack className="size-4" />}
        />

        <Button
          withWrapper={false}
          variant={ButtonVariant.GHOST}
          size={ButtonSize.ICON}
          onClick={onStepBack}
          tooltip={translateText('previousFrame')}
          icon={<StepBack className="size-4" />}
        />

        <Button
          withWrapper={false}
          variant={ButtonVariant.DEFAULT}
          size={ButtonSize.ICON}
          onClick={onPlayPause}
          tooltip={isPlaying ? 'Pause' : 'Play'}
          className="size-10"
          icon={
            isPlaying ? (
              <Pause className="size-5" />
            ) : (
              <Play className="size-5" />
            )
          }
        />

        <Button
          withWrapper={false}
          variant={ButtonVariant.GHOST}
          size={ButtonSize.ICON}
          onClick={onStepForward}
          tooltip={translateText('nextFrame')}
          icon={<StepForward className="size-4" />}
        />

        <Button
          withWrapper={false}
          variant={ButtonVariant.GHOST}
          size={ButtonSize.ICON}
          onClick={onSeekEnd}
          tooltip={translateText('goToEnd')}
          icon={<SkipForward className="size-4" />}
        />

        <div className="ml-4 font-mono text-sm text-muted-foreground tabular-nums">
          {formatPlaybackFrameTime(currentFrame, fps)} /{' '}
          {formatPlaybackFrameTime(totalFrames, fps)}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex items-center gap-1 border-r border-border pr-3">
          <Button
            withWrapper={false}
            variant={ButtonVariant.GHOST}
            size={ButtonSize.ICON}
            onClick={onUndo}
            isDisabled={!canUndo}
            ariaLabel={translate('undo')}
            tooltip={translate('undoTooltip')}
            icon={<Undo2 className="size-4" />}
          />
          <Button
            withWrapper={false}
            variant={ButtonVariant.GHOST}
            size={ButtonSize.ICON}
            onClick={onRedo}
            isDisabled={!canRedo}
            ariaLabel={translate('redo')}
            tooltip={translate('redoTooltip')}
            icon={<Redo2 className="size-4" />}
          />
        </div>

        <div className="flex items-center gap-1 border-r border-border pr-3">
          <Button
            withWrapper={false}
            variant={ButtonVariant.GHOST}
            size={ButtonSize.SM}
            onClick={onAddVideoTrack}
            isDisabled={isReadOnly}
            tooltip={translateText('addVideoTrack')}
            icon={<Film className="size-4" />}
          >
            <span className="hidden sm:inline">{translateText('video')}</span>
          </Button>
          <Button
            withWrapper={false}
            variant={ButtonVariant.GHOST}
            size={ButtonSize.SM}
            onClick={onAddAudioTrack}
            isDisabled={isReadOnly}
            tooltip={translateText('addAudioTrack')}
            icon={<Music className="size-4" />}
          >
            <span className="hidden sm:inline">{translateText('audio')}</span>
          </Button>
          {onSplitClip && (
            <Button
              withWrapper={false}
              variant={ButtonVariant.GHOST}
              size={ButtonSize.ICON}
              onClick={onSplitClip}
              isDisabled={!canSplitClip || isReadOnly}
              ariaLabel={translate('splitClip')}
              tooltip={translate('splitClipTooltip')}
              icon={<Scissors className="size-4" />}
            />
          )}
          {onDeleteClip && (
            <Button
              withWrapper={false}
              variant={ButtonVariant.GHOST}
              size={ButtonSize.ICON}
              onClick={onDeleteClip}
              isDisabled={!canDeleteClip || isReadOnly}
              ariaLabel={translate('deleteClip')}
              tooltip={translate('deleteClipTooltip')}
              icon={<Trash2 className="size-4" />}
            />
          )}
        </div>

        <Select
          value={format}
          disabled={isReadOnly}
          onValueChange={(value) => onFormatChange(value as IngredientFormat)}
        >
          <SelectTrigger className="w-24">
            <SelectValue placeholder={translateText('format')} />
          </SelectTrigger>
          <SelectContent>
            {EDITOR_FORMAT_OPTIONS.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">
            {translateText('zoom')}
          </span>
          <Slider
            min={0.5}
            max={5}
            step={0.1}
            value={[zoom]}
            onValueChange={([value]) => onZoomChange(value)}
            className="w-20"
          />
        </div>

        <Button
          withWrapper={false}
          variant={ButtonVariant.SECONDARY}
          size={ButtonSize.SM}
          onClick={onSave}
          isDisabled={!isDirty || isReadOnly}
        >
          {translateText('save')}
        </Button>

        <Button
          withWrapper={false}
          variant={ButtonVariant.DEFAULT}
          size={ButtonSize.SM}
          onClick={onRender}
          isDisabled={isRendering || isReadOnly}
        >
          {isRendering ? 'Rendering...' : 'Render'}
        </Button>
      </div>
    </div>
  );
}

export default EditorToolbar;
