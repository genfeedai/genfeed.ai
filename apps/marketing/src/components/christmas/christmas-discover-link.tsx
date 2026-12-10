'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import { WEBSITE_ANALYTICS_EVENTS } from '@website-src/analytics/analytics-events';
import type { MouseEvent, ReactNode } from 'react';
import {
  type ChristmasSurface,
  discoverGenfeedUrl,
} from './christmas-attribution';
import { trackChristmas } from './christmas-track';

export interface ChristmasDiscoverLinkProps {
  children: ReactNode;
  className?: string;
  size?: ButtonSize;
  surface: ChristmasSurface;
  textTransform?: 'none' | 'uppercase';
  variant?: ButtonVariant;
}

/**
 * "Discover Genfeed": the one way these pages hand a visitor to genfeed.ai.
 * The link carries the Christmas UTM tags, and the visitor's own `ref` when the
 * page was opened with one, so the ad that paid for the visit stays on the
 * sign-up that follows.
 */
export default function ChristmasDiscoverLink({
  children,
  className,
  size = ButtonSize.PUBLIC,
  surface,
  textTransform,
  variant = ButtonVariant.DEFAULT,
}: ChristmasDiscoverLinkProps): React.ReactElement {
  function handleClick(event: MouseEvent<HTMLAnchorElement>) {
    const ref = new URLSearchParams(window.location.search).get('ref');
    if (ref) {
      event.currentTarget.href = discoverGenfeedUrl(surface, ref);
    }
    trackChristmas(WEBSITE_ANALYTICS_EVENTS.EVENT_DISCOVER_CLICKED, {
      surface,
    });
  }

  return (
    <Button
      asChild
      className={className}
      size={size}
      textTransform={textTransform}
      variant={variant}
    >
      <a href={discoverGenfeedUrl(surface)} onClick={handleClick}>
        {children}
      </a>
    </Button>
  );
}
