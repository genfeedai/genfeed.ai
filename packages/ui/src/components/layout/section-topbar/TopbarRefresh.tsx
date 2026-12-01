'use client';

import { Badge } from '@ui/primitives/badge';
import { type ReactNode, useEffect, useState } from 'react';

/** A list this old may have newer rows. */
export const TOPBAR_REFRESH_STALE_AFTER_MS = 2 * 60 * 1000;
/** Hide Refresh this long after a click, so its spinner is seen. */
const HIDE_AFTER_CLICK_MS = 1000;

type TopbarRefreshProps = {
  /** The page's Refresh button. */
  children: ReactNode;
};

/**
 * A page's Refresh in the top bar shows only when the list may be out of
 * date: two minutes after it loaded or was refreshed, or when the window comes
 * back after being hidden that long. It carries a dot and hides once clicked.
 */
export default function TopbarRefresh({ children }: TopbarRefreshProps) {
  const [isStale, setIsStale] = useState(false);
  const [freshSince, setFreshSince] = useState(() => Date.now());

  // use-effect-audit: ignore marks the list stale after a timer and on return to a hidden tab
  useEffect(() => {
    setIsStale(false);
    const timer = window.setTimeout(
      () => setIsStale(true),
      TOPBAR_REFRESH_STALE_AFTER_MS,
    );
    const handleVisibility = () => {
      if (
        document.visibilityState === 'visible' &&
        Date.now() - freshSince >= TOPBAR_REFRESH_STALE_AFTER_MS
      ) {
        setIsStale(true);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [freshSince]);

  if (!isStale) {
    return null;
  }

  return (
    <span
      className="relative inline-flex"
      data-testid="section-topbar-refresh"
      onClickCapture={() => {
        window.setTimeout(() => setFreshSince(Date.now()), HIDE_AFTER_CLICK_MS);
      }}
    >
      {children}
      <Badge
        aria-hidden="true"
        className="pointer-events-none absolute right-1 top-1"
        isDot
        variant="info"
      />
    </span>
  );
}
