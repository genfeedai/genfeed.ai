'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { Button } from '@ui/primitives/button';
import { Volume2, VolumeX } from 'lucide-react';
import type { MouseEvent, RefObject } from 'react';
import { useEffect, useState } from 'react';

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
  const [isSoundOn, setIsSoundOn] = useState(false);

  // use-effect-audit: ignore subscribes to media element events
  useEffect(() => {
    const video = videoRef.current;
    if (!video) {
      return;
    }

    const sync = () => setIsSoundOn(!video.muted);
    sync();
    video.addEventListener('volumechange', sync);

    return () => video.removeEventListener('volumechange', sync);
  }, [videoRef]);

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
          'pointer-events-auto relative flex size-12 items-center justify-center rounded-full bg-black/65 text-white backdrop-blur' /* design-system-allow-content-color -- media overlay */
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
