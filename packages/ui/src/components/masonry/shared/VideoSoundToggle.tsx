'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { Button } from '@ui/primitives/button';
import { MEDIA_PLAYBACK_BUTTON } from '@ui/styles/media-actions';
import { Volume2, VolumeX } from 'lucide-react';
import type { MouseEvent, RefObject } from 'react';
import { useCallback, useSyncExternalStore } from 'react';

type VideoSoundToggleProps = {
  className?: string;
  videoRef: RefObject<HTMLVideoElement | null>;
};

export default function VideoSoundToggle({
  className,
  videoRef,
}: VideoSoundToggleProps): React.ReactElement {
  // The element's own `muted` flag is the truth; the store re-reads it on
  // each `volumechange`, so a click and the tile's hover reset both show up.
  const subscribe = useCallback(
    (onChange: () => void) => {
      const video = videoRef.current;
      video?.addEventListener('volumechange', onChange);

      return () => video?.removeEventListener('volumechange', onChange);
    },
    [videoRef],
  );
  const isSoundOn = useSyncExternalStore(
    subscribe,
    () => videoRef.current?.muted === false,
    () => false,
  );

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    event.preventDefault();

    const video = videoRef.current;
    if (!video) {
      return;
    }

    if (!video.muted) {
      video.muted = true;
      return;
    }

    const toggle = event.currentTarget;
    video.muted = false;
    video.volume = 1;
    // A click is the user gesture the browser needs. If it still refuses,
    // fall back to the muted clip instead of leaving the tile silent and paused.
    video.play?.()?.catch((error: unknown) => {
      // The clip was paused before it could play: nobody is waiting for it.
      if (error instanceof DOMException && error.name === 'AbortError') {
        return;
      }
      video.muted = true;
      // This button is gone once the preview is hidden, which must stay stopped.
      if (toggle.isConnected) {
        video.play?.()?.catch(() => undefined);
      }
    });
  };

  return (
    <div
      className={cn(
        'pointer-events-none absolute inset-0 z-30 flex items-center justify-center',
        className,
      )}
      data-testid="video-sound-toggle-layer"
    >
      <Button
        ariaLabel={isSoundOn ? 'Turn sound off' : 'Turn sound on'}
        aria-pressed={isSoundOn}
        className={cn(
          MEDIA_PLAYBACK_BUTTON,
          'pointer-events-auto size-8 rounded-lg',
        )}
        data-testid="video-sound-toggle"
        onClick={handleClick}
        onMouseDown={(event) => event.stopPropagation()}
        type="button"
        variant={ButtonVariant.UNSTYLED}
        withWrapper={false}
      >
        {isSoundOn ? (
          <Volume2 className="size-4" />
        ) : (
          <VolumeX className="size-4" />
        )}
      </Button>
    </div>
  );
}
