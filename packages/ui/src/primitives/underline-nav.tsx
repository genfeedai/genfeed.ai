'use client';

import { cn } from '@genfeedai/helpers';
import Link from 'next/link';
import type { ReactNode } from 'react';

export interface UnderlineNavItem {
  /** Shown after the label, such as a count. */
  badge?: ReactNode;
  href: string;
  isActive: boolean;
  label: string;
  /**
   * Switches the section in place. A plain click calls it instead of
   * navigating, so the page keeps its scroll position and makes no server
   * round trip; a modified click or a new tab still follows `href`.
   */
  onSelect?: () => void;
  /**
   * `false` keeps the page where it is when the link navigates. Next scrolls a
   * changed page to its top by default, which throws a reader who switched a
   * section back out of the content they were reading.
   */
  scroll?: boolean;
}

export interface UnderlineNavProps {
  ariaLabel: string;
  items: ReadonlyArray<UnderlineNavItem>;
  /**
   * A control that belongs to the sections, such as a Filters menu. It sits on
   * the same row as the sections, right-aligned, instead of on a row of its
   * own under the divider.
   */
  trailing?: ReactNode;
}

/**
 * Page sections as plain links under a divider, the active one underlined.
 * Each section stays its own crawlable URL, so this renders on the server.
 *
 * The underline sits above the divider instead of overlapping it with a
 * negative margin: the overlap made the row one pixel taller than its box,
 * and a scroll container turns that into a vertical scrollbar.
 *
 * The divider belongs to the row, not to the links, so a `trailing` control
 * shares the row with the sections and the divider runs under both.
 */
function UnderlineNav({ ariaLabel, items, trailing }: UnderlineNavProps) {
  return (
    <div className="flex items-stretch border-b border-foreground/10">
      <nav
        aria-label={ariaLabel}
        className="flex min-w-0 flex-1 gap-1 overflow-x-auto"
      >
        {items.map(({ badge, href, isActive, label, onSelect, scroll }) => (
          <Link
            aria-current={isActive ? 'page' : undefined}
            className={cn(
              'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2 text-sm transition-colors',
              isActive
                ? 'border-foreground font-medium text-foreground'
                : 'border-transparent text-foreground/60 hover:text-foreground',
            )}
            href={href}
            key={href}
            scroll={scroll}
            onClick={(event) => {
              const isPlainClick =
                event.button === 0 &&
                !event.metaKey &&
                !event.ctrlKey &&
                !event.shiftKey &&
                !event.altKey;
              if (onSelect && isPlainClick) {
                event.preventDefault();
                onSelect();
              }
            }}
          >
            {label}
            {badge ? <> {badge}</> : null}
          </Link>
        ))}
      </nav>
      {trailing ? (
        <div className="ml-2 flex shrink-0 items-center">{trailing}</div>
      ) : null}
    </div>
  );
}

export { UnderlineNav };
