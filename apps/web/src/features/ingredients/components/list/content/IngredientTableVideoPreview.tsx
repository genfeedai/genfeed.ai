'use client';

import { useIntersectionObserver } from '@genfeedai/hooks/ui/use-intersection-observer/use-intersection-observer';
import VideoPlayer from '@ui/display/video-player/VideoPlayer';
import { Film } from 'lucide-react';
import { useState } from 'react';

interface IngredientTableVideoPreviewProps {
  label: string;
  url: string;
}

/** The first frame of a video that has no poster, loaded as its row nears view. */
export default function IngredientTableVideoPreview({
  url,
  label,
}: IngredientTableVideoPreviewProps) {
  const { ref, isIntersecting } = useIntersectionObserver<HTMLDivElement>({
    rootMargin: '100px',
    triggerOnce: true,
  });
  const [isReady, setIsReady] = useState(false);
  const [hasError, setHasError] = useState(false);

  return (
    <div
      ref={ref}
      role="img"
      aria-label={label}
      className="relative flex size-10 items-center justify-center overflow-hidden rounded-md bg-foreground/5 text-muted-foreground"
    >
      {!isReady || hasError ? (
        <Film className="size-4" data-testid="ingredient-preview-fallback" />
      ) : null}
      {isIntersecting && !hasError ? (
        <div
          data-testid="ingredient-video-preview"
          className={`pointer-events-none absolute inset-0 size-10 ${isReady ? 'opacity-100' : 'opacity-0'}`}
        >
          <VideoPlayer
            src={url}
            mediaClassName="object-cover"
            config={{
              autoPlay: false,
              controls: false,
              muted: true,
              loop: false,
              playsInline: true,
              preload: 'metadata',
            }}
            mediaProps={{
              'aria-hidden': true,
              tabIndex: -1,
              onLoadedMetadata: (event) => {
                const video = event.currentTarget;
                if (Number.isFinite(video.duration) && video.duration > 0) {
                  video.currentTime = Math.min(0.05, video.duration / 2);
                }
              },
              onLoadedData: () => setIsReady(true),
              onSeeked: () => setIsReady(true),
              onError: () => setHasError(true),
            }}
          />
        </div>
      ) : null}
    </div>
  );
}
