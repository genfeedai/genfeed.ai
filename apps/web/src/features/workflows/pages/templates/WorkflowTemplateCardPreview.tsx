'use client';

import { MediaType } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { getMediaMasonrySpan } from '@genfeedai/hooks/ui/use-masonry-grid/masonry-windowing.util';
import { canOptimizeImageSource } from '@genfeedai/utils/media/image-optimization.util';
import { useIntersectionObserver } from '@hooks/ui/use-intersection-observer/use-intersection-observer';
import VideoPlayer from '@ui/display/video-player/VideoPlayer';
import { Badge } from '@ui/primitives/badge';
import Image from 'next/image';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { usePrefersReducedMotion } from '@/features/workflows/hooks/use-prefers-reduced-motion/use-prefers-reduced-motion';
import type {
  WorkflowTemplateCardPreviewProps,
  WorkflowTemplateExampleVideoProps,
} from '@/features/workflows/props/workflow-template-card-preview.props';
import WorkflowCardPreview from '../library/WorkflowCardPreview';
import { templateIllustration } from './workflow-template-preview';

const EXAMPLE_IMAGE_SIZES = '(min-width: 768px) 26rem, 85vw';

/** Held until the media reports its own size. */
const UNKNOWN_ASPECT = '4 / 5';

/** Share of the card that must be on screen before the video plays. */
const VIDEO_PLAY_THRESHOLD = 0.5;

/**
 * Muted, looping example video. It plays only while on screen and the viewer
 * allows motion; otherwise it rests on its poster (or first frame).
 */
function WorkflowTemplateExampleVideo({
  exampleOutput,
  label,
  onAspect,
  onError,
  shouldLoadMetadata,
}: WorkflowTemplateExampleVideoProps) {
  const isReducedMotion = usePrefersReducedMotion();
  const videoRef = useRef<HTMLVideoElement>(null);
  const { isIntersecting, ref } = useIntersectionObserver<HTMLDivElement>({
    threshold: VIDEO_PLAY_THRESHOLD,
  });
  const isPlaybackAllowed = isIntersecting && !isReducedMotion;

  // use-effect-audit: ignore drives a DOM element or browser API
  useEffect(() => {
    const video = videoRef.current;
    if (!video) {
      return;
    }
    if (!isPlaybackAllowed) {
      video.pause();
      return;
    }
    // Autoplay policies may still refuse; the poster stays up when they do.
    video.play().catch(() => undefined);
  }, [isPlaybackAllowed]);

  return (
    <div ref={ref} className="size-full">
      <VideoPlayer
        ariaLabel={label}
        src={exampleOutput.url}
        thumbnail={exampleOutput.posterUrl}
        videoRef={videoRef}
        className="h-full w-full"
        mediaClassName="object-cover"
        config={{
          autoPlay: false,
          controls: false,
          loop: true,
          muted: true,
          playsInline: true,
          // A card cover with a poster downloads nothing until it may play.
          preload:
            exampleOutput.posterUrl && !shouldLoadMetadata
              ? 'none'
              : 'metadata',
        }}
        mediaProps={{
          onError,
          onLoadedMetadata: (event) =>
            onAspect(
              event.currentTarget.videoWidth,
              event.currentTarget.videoHeight,
            ),
        }}
      />
    </div>
  );
}

/**
 * Template card preview: the template's example output when it has one,
 * otherwise its workflow graph. Media that fails to load falls back to the
 * graph as well.
 */
export default function WorkflowTemplateCardPreview({
  edges,
  exampleOutput: verifiedOutput,
  previewId,
  inDetails,
  isNaturalAspect = false,
  name,
  nodes,
}: WorkflowTemplateCardPreviewProps) {
  const translate = useTranslations('pages.workflows.templates');
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const [naturalAspect, setNaturalAspect] = useState<string | null>(null);

  const illustration = verifiedOutput
    ? undefined
    : templateIllustration(previewId);
  const tile = illustration?.tile;
  const exampleOutput = verifiedOutput ?? illustration;
  if (!exampleOutput || exampleOutput.url === failedUrl) {
    return <WorkflowCardPreview name={name} nodes={nodes} edges={edges} />;
  }
  const imageUrl = exampleOutput.url;
  const label = !verifiedOutput
    ? translate('exampleOutput.previewAlt', { name })
    : translate(
        exampleOutput.mediaType === MediaType.VIDEO
          ? 'exampleOutput.videoLabel'
          : 'exampleOutput.imageAlt',
        { name },
      );
  const markFailed = () => setFailedUrl(exampleOutput.url);

  const isVideo = exampleOutput.mediaType === MediaType.VIDEO;
  const readAspect = (width: number, height: number) => {
    if (width > 0 && height > 0) {
      setNaturalAspect(`${width} / ${height}`);
    }
  };
  // An atlas tile is always a square crop; its image size says nothing.
  const outputAspect = tile ? '1 / 1' : (naturalAspect ?? UNKNOWN_ASPECT);

  return (
    <div
      className={cn(
        'relative overflow-hidden bg-muted',
        // A masonry tile clips the picture to its own corners.
        (inDetails || !isNaturalAspect) && 'rounded-xl',
        !isNaturalAspect && 'aspect-video',
      )}
      data-masonry-span={
        isNaturalAspect
          ? getMediaMasonrySpan(isVideo, naturalAspect)
          : undefined
      }
      style={isNaturalAspect ? { aspectRatio: outputAspect } : undefined}
      data-testid={
        verifiedOutput
          ? 'workflow-template-example-output'
          : 'workflow-template-illustration'
      }
    >
      {isVideo ? (
        <WorkflowTemplateExampleVideo
          // A new video remounts, so playback restarts on the new source.
          key={exampleOutput.url}
          exampleOutput={exampleOutput}
          label={label}
          onAspect={readAspect}
          onError={markFailed}
          shouldLoadMetadata={isNaturalAspect}
        />
      ) : tile ? (
        <div
          data-rows={tile.rows}
          className={cn(
            'absolute aspect-square w-full overflow-hidden motion-safe:transition-transform motion-safe:duration-300 motion-safe:group-hover:scale-105',
            isNaturalAspect
              ? 'top-0'
              : 'top-1/2 -translate-y-[36%] data-[rows=8]:-translate-y-1/2',
          )}
        >
          <Image
            unoptimized
            src={tile.atlasUrl}
            alt={label}
            loading="lazy"
            width={tile.columns * 256}
            height={tile.rows * 256}
            className="absolute max-w-none"
            style={{
              height: `${tile.rows * 100}%`,
              left: `${-tile.column * 100}%`,
              top: `${-tile.row * 100}%`,
              width: `${tile.columns * 100}%`,
            }}
            onError={markFailed}
          />
        </div>
      ) : (
        <Image
          unoptimized={
            imageUrl.startsWith('/') || !canOptimizeImageSource(imageUrl)
          }
          src={imageUrl}
          alt={label}
          className="object-cover object-center motion-safe:transition-transform motion-safe:duration-300 motion-safe:group-hover:scale-105"
          fill
          loading="lazy"
          sizes={EXAMPLE_IMAGE_SIZES}
          onError={markFailed}
          onLoad={(event) =>
            readAspect(
              event.currentTarget.naturalWidth,
              event.currentTarget.naturalHeight,
            )
          }
        />
      )}
      {!verifiedOutput && inDetails ? (
        <Badge
          casing="normal"
          variant="secondary"
          className="absolute bottom-2 left-2"
        >
          {translate('exampleOutput.illustration')}
        </Badge>
      ) : null}
    </div>
  );
}
