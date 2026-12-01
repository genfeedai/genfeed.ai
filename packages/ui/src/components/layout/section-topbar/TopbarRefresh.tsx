'use client';

import { Badge } from '@ui/primitives/badge';
import {
  type ReactNode,
  useCallback,
  useState,
  useSyncExternalStore,
} from 'react';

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
  const [freshSince, setFreshSince] = useState(() => Date.now());
  // The clock is the store: re-read it when the stale time passes and when the
  // window comes back.
  const subscribe = useCallback(
    (onChange: () => void) => {
      const timer = window.setTimeout(
        onChange,
        Math.max(0, freshSince + TOPBAR_REFRESH_STALE_AFTER_MS - Date.now()),
      );
      document.addEventListener('visibilitychange', onChange);
      return () => {
        window.clearTimeout(timer);
        document.removeEventListener('visibilitychange', onChange);
      };
    },
    [freshSince],
  );
  const isStale = useSyncExternalStore(
    subscribe,
    () => Date.now() - freshSince >= TOPBAR_REFRESH_STALE_AFTER_MS,
    () => false,
  );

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
