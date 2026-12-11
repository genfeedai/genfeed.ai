'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { Button } from '@ui/primitives/button';
import { Volume2, VolumeX } from 'lucide-react';
import type { MouseEvent, RefObject } from 'react';
import { useCallback, useSyncExternalStore } from 'react';

type VideoSoundToggleProps = {
  className?: string;
  videoRef: RefObject<HTMLVideoElement | null>;
};

/**
 * A round, icon-only button centred on a video that already plays muted on
 * hover. Browsers refuse sound that starts from a hover alone, so this is the
 * click that turns it on: it shows a crossed speaker while the video is muted
 * and a plain one once sound is on. Mount it only while the pointer is over
 * the video; leaving unmounts it and the host stops the clip.
 *
 * It lives inside the tile, not beside it, so reaching the button never counts
 * as leaving the tile and the clip keeps playing.
 */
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

    video.muted = false;
    video.volume = 1;
    // A click is the user gesture the browser needs. If it still refuses,
    // fall back to the muted clip instead of leaving the tile silent and paused.
    video.play?.()?.catch(() => {
      video.muted = true;
      video.play?.()?.catch(() => undefined);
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
        className={
          'pointer-events-auto relative flex size-12 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur' /* design-system-allow-content-color -- media overlay */
        }
        data-testid="video-sound-toggle"
        onClick={handleClick}
        onMouseDown={(event) => event.stopPropagation()}
        type="button"
        variant={ButtonVariant.UNSTYLED}
        withWrapper={false}
      >
        {isSoundOn ? null : (
          <span
            aria-hidden="true"
            className={
              'absolute inset-0 animate-ping rounded-full bg-white/40 motion-reduce:animate-none' /* design-system-allow-content-color -- media overlay */
            }
          />
        )}
        {isSoundOn ? (
          <Volume2 className="relative size-5" />
        ) : (
          <VolumeX className="relative size-5" />
        )}
      </Button>
    </div>
  );
}
