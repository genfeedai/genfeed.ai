'use client';

import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { hoverRevealClassName } from '@ui/styles/hover-reveal';
import { SELECTED_CARD_CLASS } from '@ui/styles/selected-card';
import type { ReactNode } from 'react';

interface MediaTileProps {
  /**
   * Buttons at the top right, revealed on hover and keyboard focus. A tile
   * that does one thing leaves them out and puts its button over the picture.
   */
  actions?: ReactNode;
  /** The picture. It fills the tile, or gives the tile its height. */
  children: ReactNode;
  /** Fixes the tile's shape, such as `aspect-[4/5]`. */
  className?: string;
  isSelected?: boolean;
  /** Second line under the title. */
  kind?: ReactNode;
  /** Pointer shortcut; one of `actions` must offer the same to the keyboard. */
  onOpen?: () => void;
  testId: string;
  title: string;
}

/** A picture with its title on the bottom gradient and its actions on hover. */
export default function MediaTile({
  actions,
  children,
  className,
  isSelected = false,
  kind,
  onOpen,
  testId,
  title,
}: MediaTileProps) {
  return (
    // ui-guard-allow:clickable-element -- pointer shortcut that opens the tile; the actions hold the keyboard path
    <div
      className={cn(
        'group group/tile relative w-full cursor-pointer overflow-hidden rounded-card bg-card shadow-border',
        // A button that covers the tile shows its focus on the tile's own edge.
        'has-[>button:focus-visible]:ring-2 [&>button]:outline-hidden has-[>button:focus-visible]:ring-ring',
        className,
        isSelected && SELECTED_CARD_CLASS,
      )}
      data-masonry-item="true"
      data-testid={testId}
      onClick={(event) => {
        if (
          event.target instanceof Element &&
          event.currentTarget.contains(event.target) &&
          !event.target.closest('button, a')
        ) {
          onOpen?.();
        }
      }}
    >
      {children}
      <div
        className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/60 to-transparent px-4 pb-4 pt-12 text-white" /* design-system-allow-content-color -- media overlay */
      >
        {/* Blurs what is behind the title, as pictures can hold words there. */}
        <div
          aria-hidden="true"
          className="absolute -inset-x-1 -bottom-1 top-0 mask-t-from-75% backdrop-blur-md"
        />
        <h3 className="relative line-clamp-2 text-sm font-semibold">{title}</h3>
        {kind ? (
          <p
            className="relative mt-1 truncate text-xs text-white/60" /* design-system-allow-content-color -- media overlay */
          >
            {kind}
          </p>
        ) : null}
      </div>
      {actions ? (
        <div
          className={cn(
            'absolute right-2 top-2 z-20 flex gap-1 transition-opacity duration-200',
            hoverRevealClassName({ focus: 'within' }),
          )}
        >
          {actions}
        </div>
      ) : null}
    </div>
  );
}
