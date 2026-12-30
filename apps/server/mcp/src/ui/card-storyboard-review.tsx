import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type {
  StoryboardFramePictureProps,
  StoryboardReviewProps,
} from '@mcp/shared/interfaces/mcp-preview.interface';
import { useStoryboardMedia } from '@mcp/ui/use-storyboard-media';
import { Button } from '@ui/primitives/button';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import { ChevronLeft, ChevronRight, LayoutGrid } from 'lucide-react';
import Image from 'next/image';
import { type KeyboardEvent, useEffect, useRef, useState } from 'react';

function FramePicture({
  frame,
  label,
  url,
  onError,
}: StoryboardFramePictureProps) {
  if (!frame.media || url === null)
    return (
      <span className="flex size-full items-center justify-center rounded-md border border-border border-dashed p-1 text-center text-muted-foreground text-xs">
        {frame.media ? 'Preview unavailable' : 'No frame yet'}
      </span>
    );
  if (!url) return <span className="block size-full animate-pulse bg-muted" />;
  return frame.media.kind === 'image' ? (
    <Image
      src={url}
      alt={label}
      width={0}
      height={0}
      className="size-full object-cover"
      onError={onError}
    />
  ) : (
    // A paused clip parked at the frame's moment stands in for a still.
    <video
      src={`${url}#t=${Math.max(frame.media.atSeconds ?? 0, 0.1)}`}
      aria-label={label}
      muted
      playsInline
      preload="metadata"
      className="size-full object-cover"
      onError={onError}
    />
  );
}

/**
 * A video's frames as an ordered grid; a frame opens large with its shot
 * direction. Looking is free: nothing here generates, uploads or publishes.
 */
export function StoryboardReview({
  bridge,
  organization,
  storyboard,
}: StoryboardReviewProps) {
  const { frames, isPortrait, totalSeconds } = storyboard;
  const { urls, onError } = useStoryboardMedia(
    bridge,
    storyboard,
    organization,
  );
  const [selected, setSelected] = useState(0);
  const [isOpen, setIsOpen] = useState(false);
  const detail = useRef<HTMLElement>(null);
  const tiles = useRef<(HTMLButtonElement | null)[]>([]);
  const wasOpen = useRef(false);
  const index = Math.min(selected, frames.length - 1);
  const frame = frames[index];
  const shape = isPortrait ? 'aspect-[9/16]' : 'aspect-video';

  // use-effect-audit: ignore moves focus between the grid and the open frame
  useEffect(() => {
    if (isOpen) detail.current?.focus();
    else if (wasOpen.current) tiles.current[index]?.focus();
    wasOpen.current = isOpen;
    bridge.resize();
  }, [isOpen, index, bridge]);

  function picture(at: number) {
    const item = frames[at];
    const { media } = item;
    return (
      <FramePicture
        frame={item}
        label={`Frame ${at + 1}: ${item.label}`}
        url={media ? urls.get(media.assetId) : undefined}
        onError={() => media && onError(media.assetId, media.kind)}
      />
    );
  }

  function step(by: number) {
    setSelected(Math.min(frames.length - 1, Math.max(0, index + by)));
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'ArrowLeft') step(-1);
    else if (event.key === 'ArrowRight') step(1);
    else if (event.key === 'Escape') setIsOpen(false);
    else return;
    event.preventDefault();
  }

  if (isOpen)
    return (
      <section
        ref={detail}
        tabIndex={-1}
        aria-label={`Frame ${index + 1} of ${frames.length}`}
        className="flex min-w-0 flex-col gap-3"
        onKeyDown={onKeyDown}
      >
        <div className="flex items-center justify-between gap-3">
          <Button
            variant={ButtonVariant.GHOST}
            size={ButtonSize.SM}
            withWrapper={false}
            onClick={() => setIsOpen(false)}
          >
            <LayoutGrid aria-hidden="true" />
            All frames
          </Button>
          <Text size="xs" color="muted" aria-live="polite">
            {[`${index + 1} / ${frames.length}`, frame.time]
              .filter(Boolean)
              .join(' · ')}
          </Text>
        </div>
        <div
          className={`mx-auto w-full overflow-hidden rounded-lg bg-muted/40 ${shape} ${isPortrait ? 'max-w-64' : ''}`}
        >
          {picture(index)}
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <Heading as="h3" size="sm">
            {frame.label}
          </Heading>
          {frame.direction.map((line) => (
            <Text
              as="p"
              size="sm"
              color="muted"
              key={line}
              className="whitespace-pre-line break-words"
            >
              {line}
            </Text>
          ))}
        </div>
        <div className="flex justify-between gap-2">
          <Button
            variant={ButtonVariant.SECONDARY}
            size={ButtonSize.SM}
            withWrapper={false}
            isDisabled={index === 0}
            onClick={() => {
              // A button that turns disabled drops focus, and the arrows with it.
              if (index === 1) detail.current?.focus();
              step(-1);
            }}
          >
            <ChevronLeft aria-hidden="true" />
            Previous
          </Button>
          <Button
            variant={ButtonVariant.SECONDARY}
            size={ButtonSize.SM}
            withWrapper={false}
            isDisabled={index === frames.length - 1}
            onClick={() => {
              if (index === frames.length - 2) detail.current?.focus();
              step(1);
            }}
          >
            Next
            <ChevronRight aria-hidden="true" />
          </Button>
        </div>
      </section>
    );

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Text size="xs" color="muted">
        {[
          totalSeconds ? `${totalSeconds}s` : '',
          `${frames.length} ${frames.length === 1 ? 'frame' : 'frames'}`,
          'Select a frame to enlarge',
        ]
          .filter(Boolean)
          .join(' · ')}
      </Text>
      <ol
        className={`grid gap-x-2 gap-y-3 ${isPortrait ? 'grid-cols-[repeat(auto-fill,minmax(min(30%,7rem),1fr))]' : 'grid-cols-[repeat(auto-fill,minmax(min(30%,11rem),1fr))]'}`}
      >
        {frames.map((item, at) => (
          <li key={item.id} className="min-w-0">
            <Button
              ref={(node: HTMLButtonElement | null) => {
                tiles.current[at] = node;
              }}
              variant={ButtonVariant.UNSTYLED}
              withWrapper={false}
              ariaLabel={[`Frame ${at + 1}`, item.time, item.label]
                .filter(Boolean)
                .join(', ')}
              aria-current={at === index ? 'true' : undefined}
              className="group flex w-full min-w-0 flex-col items-stretch gap-1 text-left"
              onClick={() => {
                setSelected(at);
                setIsOpen(true);
              }}
            >
              <span
                className={`block w-full overflow-hidden rounded-md bg-muted/40 ${shape} group-aria-[current=true]:ring-2 group-aria-[current=true]:ring-ring`}
              >
                {picture(at)}
              </span>
              <span className="text-muted-foreground text-xs tabular-nums">
                {item.time || `Frame ${at + 1}`}
              </span>
              <span className="line-clamp-2 text-xs">{item.label}</span>
            </Button>
          </li>
        ))}
      </ol>
    </div>
  );
}
