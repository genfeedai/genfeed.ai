'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers';
import { Button } from '@ui/primitives/button';
import { focusRingInsetClassName } from '@ui/primitives/focus-ring';
import { useId, useState } from 'react';
import { useIsNextCampaign } from './_brief-scene';

/** Sample instructions only. Inspecting a draft never submits a generation. */
export default function DraftPreview({
  label,
  openingPrompt,
  prompt,
  video: clip,
}: {
  label: string;
  /** What the draft was asked with while the board shows its opening campaign. */
  openingPrompt: string;
  prompt: string;
  /** The finished campaign's clip; the opening one has stills only. */
  video?: string;
}) {
  const isNext = useIsNextCampaign();
  const video = isNext ? clip : undefined;
  const id = useId();
  const [preview, setPreview] = useState<'closed' | 'still' | 'video'>(
    'closed',
  );
  const open = preview !== 'closed';
  function show() {
    setPreview(
      video && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
        ? 'video'
        : 'still',
    );
  }
  function hide() {
    setPreview('closed');
  }
  return (
    <Button
      variant={ButtonVariant.UNSTYLED}
      withWrapper={false}
      ariaLabel={`Example prompt for ${label}`}
      aria-expanded={open}
      aria-describedby={open ? id : undefined}
      className={cn(
        'group/draft absolute inset-0 z-20 overflow-hidden text-left normal-case',
        focusRingInsetClassName,
      )}
      onPointerEnter={(event) => {
        if (event.pointerType === 'mouse') show();
      }}
      onPointerLeave={(event) => {
        if (event.pointerType === 'mouse') hide();
      }}
      onFocus={(event) => {
        if (event.currentTarget.matches(':focus-visible')) show();
      }}
      onBlur={hide}
      onClick={(event) => {
        const mouse =
          'pointerType' in event.nativeEvent &&
          event.nativeEvent.pointerType === 'mouse';
        if (open && !mouse) hide();
        else show();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') hide();
      }}
    >
      {preview === 'video' && video && (
        <video
          muted
          autoPlay
          playsInline
          src={video}
          className="pointer-events-none absolute inset-0 size-full object-cover"
        >
          <track kind="captions" />
        </video>
      )}
      <span className="absolute inset-0 border-2 border-foreground/70 opacity-0 transition-opacity duration-300 group-aria-expanded/draft:opacity-100 group-aria-expanded/draft:duration-150 motion-reduce:transition-none" />
      <span
        id={id}
        aria-hidden={!open}
        className="absolute inset-x-0.5 bottom-0.5 flex translate-y-1 flex-col gap-1 border-t border-border bg-card p-3 text-sm leading-5 text-foreground opacity-0 transition-[transform,opacity] duration-150 ease-out group-aria-expanded/draft:translate-y-0 group-aria-expanded/draft:opacity-100 motion-reduce:transition-none"
      >
        <span className="text-xs font-medium text-muted-foreground">
          Example prompt
        </span>
        {isNext ? prompt : openingPrompt}
      </span>
    </Button>
  );
}
