'use client';

import { MediaType } from '@genfeedai/contracts';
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

/** Share of the card that must be on screen before the video plays. */
const VIDEO_PLAY_THRESHOLD = 0.5;

/**
 * Muted, looping example video. It plays only while on screen and the viewer
 * allows motion; otherwise it rests on its poster (or first frame).
 */
function WorkflowTemplateExampleVideo({
  exampleOutput,
  label,
  onError,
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
          // With a poster nothing downloads until the video is allowed to play.
          preload: exampleOutput.posterUrl ? 'none' : 'metadata',
        }}
        mediaProps={{ onError }}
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
  name,
  nodes,
}: WorkflowTemplateCardPreviewProps) {
  const translate = useTranslations('pages.workflows.templates');
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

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

  return (
    <div
      className="relative aspect-video overflow-hidden rounded-xl bg-muted"
      data-testid={
        verifiedOutput
          ? 'workflow-template-example-output'
          : 'workflow-template-illustration'
      }
    >
      {exampleOutput.mediaType === MediaType.VIDEO ? (
        <WorkflowTemplateExampleVideo
          // A new video remounts, so playback restarts on the new source.
          key={exampleOutput.url}
          exampleOutput={exampleOutput}
          label={label}
          onError={markFailed}
        />
      ) : tile ? (
        <div
          data-rows={tile.rows}
          className="absolute top-1/2 aspect-square w-full -translate-y-[36%] data-[rows=8]:-translate-y-1/2 overflow-hidden motion-safe:transition-transform motion-safe:duration-300 motion-safe:group-hover:scale-105"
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
