'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { Button } from '@ui/primitives/button';
import { MEDIA_PLAYBACK_BUTTON } from '@ui/styles/media-actions';
import { Pause, Play } from 'lucide-react';
import { type RefObject, useCallback, useSyncExternalStore } from 'react';
import VideoSoundToggle from './VideoSoundToggle';

export default function VideoPreviewControls({
  videoRef,
}: {
  videoRef: RefObject<HTMLVideoElement | null>;
}) {
  // Hover playback and browser autoplay policy can change state independently.
  const subscribe = useCallback(
    (onChange: () => void) => {
      const video = videoRef.current;
      video?.addEventListener('play', onChange);
      video?.addEventListener('pause', onChange);
      return () => {
        video?.removeEventListener('play', onChange);
        video?.removeEventListener('pause', onChange);
      };
    },
    [videoRef],
  );
  const isPlaying = useSyncExternalStore(
    subscribe,
    () => videoRef.current?.paused === false,
    () => false,
  );
  const Icon = isPlaying ? Pause : Play;

  return (
    <>
      <Button
        ariaLabel={isPlaying ? 'Pause preview' : 'Play preview'}
        className={cn(
          MEDIA_PLAYBACK_BUTTON,
          'absolute top-1/2 left-1/2 z-30 -translate-x-1/2 -translate-y-1/2',
        )}
        onClick={(event) => {
          event.stopPropagation();
          event.preventDefault();
          const video = videoRef.current;
          if (!video) return;
          if (video.paused) {
            void video.play()?.catch(() => undefined);
          } else {
            video.pause();
          }
        }}
        onMouseDown={(event) => event.stopPropagation()}
        type="button"
        variant={ButtonVariant.UNSTYLED}
        withWrapper={false}
      >
        <Icon aria-hidden="true" className="size-4 fill-current" />
      </Button>
      <VideoSoundToggle
        videoRef={videoRef}
        className="items-end justify-start p-2"
      />
    </>
  );
}
