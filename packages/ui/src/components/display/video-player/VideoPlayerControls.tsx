'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { VideoPlayerControlsProps } from '@genfeedai/props/studio/video-player.props';
import { Button } from '@genfeedai/ui/primitives/button';
import { Slider } from '@genfeedai/ui/primitives/slider';
import {
  Maximize,
  Minimize,
  Pause,
  Play,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  clampPlaybackTime,
  formatPlaybackTime,
} from '../../media-player/playback-utils';

export default function VideoPlayerControls({
  currentTime,
  duration,
  isDisabled = false,
  isFullscreen,
  isMuted,
  isPlaying,
  onSeek,
  onToggleFullscreen,
  onToggleMute,
  onTogglePlay,
}: VideoPlayerControlsProps) {
  const playLabel = isPlaying ? 'Pause video' : 'Play video';
  const fullscreenLabel = isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen';
  const clampedTime = clampPlaybackTime(currentTime, duration);

  return (
    <div
      data-theme="dark"
      className="nodrag nopan @container relative z-20 flex h-12 w-full shrink-0 items-center gap-1 bg-card px-1 text-foreground"
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      role="group"
      aria-label="Video controls"
    >
      <Button
        ariaLabel={playLabel}
        className="size-8 shrink-0 @[18rem]:size-9"
        isDisabled={isDisabled}
        size={ButtonSize.ICON}
        variant={ButtonVariant.GHOST}
        withWrapper={false}
        onClick={onTogglePlay}
      >
        {isPlaying ? (
          <Pause aria-hidden="true" className="size-4 fill-current" />
        ) : (
          <Play aria-hidden="true" className="size-4 fill-current" />
        )}
      </Button>
      <span className="hidden whitespace-nowrap text-xs tabular-nums @[16rem]:inline">
        {formatPlaybackTime(clampedTime, duration, { alwaysShowTotal: true })}
      </span>
      <Slider
        aria-label="Seek video"
        min={0}
        max={duration || 1}
        step={0.1}
        value={[duration > 0 ? clampedTime : 0]}
        disabled={isDisabled || !duration}
        className="mx-1 min-w-0 flex-1 @[18rem]:mx-2"
        controlClassName="h-9"
        trackClassName="h-1 bg-foreground/20"
        indicatorClassName="bg-foreground"
        thumbClassName="size-3 border-0 bg-foreground"
        onValueChange={([time]) => {
          if (time !== undefined) onSeek(time);
        }}
      />
      <Button
        aria-pressed={isMuted}
        ariaLabel={isMuted ? 'Unmute video' : 'Mute video'}
        isDisabled={isDisabled}
        className="size-8 shrink-0 @[18rem]:size-9"
        size={ButtonSize.ICON}
        variant={ButtonVariant.GHOST}
        withWrapper={false}
        onClick={onToggleMute}
      >
        {isMuted ? (
          <VolumeX aria-hidden="true" className="size-4" />
        ) : (
          <Volume2 aria-hidden="true" className="size-4" />
        )}
      </Button>
      <Button
        aria-pressed={isFullscreen}
        ariaLabel={fullscreenLabel}
        isDisabled={isDisabled}
        className="size-8 shrink-0 @[18rem]:size-9"
        size={ButtonSize.ICON}
        variant={ButtonVariant.GHOST}
        withWrapper={false}
        onClick={onToggleFullscreen}
      >
        {isFullscreen ? (
          <Minimize aria-hidden="true" className="size-4" />
        ) : (
          <Maximize aria-hidden="true" className="size-4" />
        )}
      </Button>
    </div>
  );
}
