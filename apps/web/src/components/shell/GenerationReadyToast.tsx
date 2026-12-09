'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import { toast } from '@ui/primitives/toaster';
import { Play, X } from 'lucide-react';
import Image from 'next/image';
import { useState } from 'react';

export type GenerationReadyKind = 'image' | 'video';

export interface GenerationReadyToastLabels {
  readonly dismiss: string;
  readonly open: string;
  readonly subtitle: string;
  readonly title: string;
}

const MAX_STACKED_THUMBNAILS = 3;
const STACK_OFFSET_PX = 10;
const THUMBNAIL_PX = 56;
export const GENERATION_READY_TOAST_MS = 7_000;

/** Results folded into the toast that is on screen, per kind. */
const burst: Record<GenerationReadyKind, string[]> = { image: [], video: [] };

function toastId(kind: GenerationReadyKind): string {
  return `generation-ready-${kind}`;
}

function Thumbnail({
  isVideo,
  src,
  style,
}: {
  readonly isVideo: boolean;
  readonly src: string;
  readonly style: { left: number; zIndex: number };
}) {
  const [failed, setFailed] = useState(false);
  return (
    <span
      className="absolute top-0 size-14 overflow-hidden rounded-md border border-background bg-muted shadow-sm"
      style={style}
    >
      {failed ? null : (
        <Image
          alt=""
          className="object-cover"
          fill
          onError={() => setFailed(true)}
          sizes="56px"
          src={src}
          unoptimized
        />
      )}
      {isVideo ? (
        <span
          className="absolute inset-0 flex items-center justify-center bg-black/20" /* design-system-allow-content-color -- media overlay */
        >
          <Play
            aria-hidden="true"
            className="size-4 text-white" /* design-system-allow-content-color -- media overlay */
          />
        </span>
      ) : null}
    </span>
  );
}

/**
 * One finished generation, or a burst of them folded into one card: the
 * newest pictures stacked, what is ready, and one button that opens it.
 */
export function GenerationReadyToast({
  kind,
  labels,
  onDismiss,
  onOpen,
  thumbnails,
}: {
  readonly kind: GenerationReadyKind;
  readonly labels: GenerationReadyToastLabels;
  readonly onDismiss: () => void;
  readonly onOpen: () => void;
  readonly thumbnails: readonly string[];
}) {
  const shown = thumbnails.slice(0, MAX_STACKED_THUMBNAILS);
  return (
    <div
      className="flex w-[356px] max-w-[calc(100vw-2rem)] items-center gap-3 rounded-card border border-border bg-background p-3 text-foreground shadow-lg"
      data-testid="generation-ready-toast"
      role="status"
    >
      <div
        className="relative shrink-0"
        style={{
          height: THUMBNAIL_PX,
          width: THUMBNAIL_PX + (shown.length - 1) * STACK_OFFSET_PX,
        }}
      >
        {shown.map((src, index) => (
          <Thumbnail
            isVideo={kind === 'video'}
            key={src}
            src={src}
            style={{
              left: index * STACK_OFFSET_PX,
              zIndex: shown.length - index,
            }}
          />
        ))}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{labels.title}</p>
        {labels.subtitle ? (
          <p className="truncate text-xs text-muted-foreground">
            {labels.subtitle}
          </p>
        ) : null}
      </div>
      <Button
        onClick={onOpen}
        size={ButtonSize.SM}
        variant={ButtonVariant.SECONDARY}
      >
        {labels.open}
      </Button>
      <Button
        ariaLabel={labels.dismiss}
        onClick={onDismiss}
        size={ButtonSize.ICON}
        variant={ButtonVariant.GHOST}
        withWrapper={false}
      >
        <X aria-hidden="true" className="size-4" />
      </Button>
    </div>
  );
}

/**
 * Show a finished generation. Results of one kind that land while the toast is
 * still up fold into it, so a burst reads as one card instead of a stack.
 * `describe` builds the words for the current count, in the caller's language.
 */
export function showGenerationReadyToast({
  describe,
  kind,
  onOpen,
  thumbnail,
}: {
  readonly describe: (count: number) => GenerationReadyToastLabels;
  readonly kind: GenerationReadyKind;
  readonly onOpen: (count: number) => void;
  readonly thumbnail: string;
}): void {
  const id = toastId(kind);
  const reset = () => {
    burst[kind] = [];
  };
  burst[kind] = [thumbnail, ...burst[kind]];
  const thumbnails = burst[kind];
  const count = thumbnails.length;
  toast.custom(
    (toastKey) => (
      <GenerationReadyToast
        kind={kind}
        labels={describe(count)}
        onDismiss={() => toast.dismiss(toastKey)}
        onOpen={() => {
          toast.dismiss(toastKey);
          onOpen(count);
        }}
        thumbnails={thumbnails}
      />
    ),
    {
      duration: GENERATION_READY_TOAST_MS,
      id,
      onAutoClose: reset,
      onDismiss: reset,
    },
  );
}
