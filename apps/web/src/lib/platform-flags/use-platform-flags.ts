'use client';

import { PLATFORM_FLAG_KEYS } from '@genfeedai/contracts/constants';
import type { IPlatformFlags } from '@genfeedai/contracts/interfaces';
import { logger } from '@services/core/logger.service';
import { PublicService } from '@services/external/public.service';
import { useEffect, useState } from 'react';
import {
  FOREGROUND_MIN_AWAY_MS,
  onForeground,
} from '@/hooks/utils/on-foreground/on-foreground';
import {
  PLATFORM_FLAGS_REFRESH_INTERVAL_MS,
  subscribePlatformFlagsChanged,
} from './platform-flags-sync';

const UNRESOLVED_FLAGS: IPlatformFlags = Object.freeze(
  Object.fromEntries(PLATFORM_FLAG_KEYS.map((key) => [key, false])),
) as IPlatformFlags;

interface PlatformFlagsState {
  flags: IPlatformFlags;
  isReady: boolean;
  isUnavailable: boolean;
}

function arePlatformFlagsEqual(
  left: IPlatformFlags,
  right: IPlatformFlags,
): boolean {
  if (left === right) {
    return true;
  }
  const leftKeys = Object.keys(left) as (keyof IPlatformFlags)[];
  const rightKeys = Object.keys(right) as (keyof IPlatformFlags)[];
  if (leftKeys.length !== rightKeys.length) {
    return false;
  }
  return leftKeys.every((key) => left[key] === right[key]);
}

function resolveFlagsState(
  previous: PlatformFlagsState,
  flags: IPlatformFlags,
): PlatformFlagsState {
  if (
    previous.isReady &&
    !previous.isUnavailable &&
    arePlatformFlagsEqual(previous.flags, flags)
  ) {
    return previous;
  }
  return { flags, isReady: true, isUnavailable: false };
}

/**
 * Admin module and feature flags (#5468). Starts from the server-rendered
 * value when the shell has one, otherwise reads `GET /public/platform-flags`.
 * An open tab re-reads the flags every minute, when it becomes visible again,
 * and at once after an operator saves one in Admin, so a switched-off module
 * disappears without a reload.
 *
 * Before a successful answer the state stays unresolved and flags are off.
 * A failed read never presents deployment defaults as confirmed Admin values;
 * a later failed refresh keeps the last confirmed flags. Visibility changes,
 * Admin updates and the refresh interval all retry without a reload. While
 * the unavailable message is showing, only the explicit retry (or Admin
 * update) swaps it for the loading frame; the background retries keep it.
 */
export function usePlatformFlags(
  initialFlags?: IPlatformFlags | null,
): PlatformFlagsState {
  const [state, setState] = useState<PlatformFlagsState>(() => ({
    flags: initialFlags ?? UNRESOLVED_FLAGS,
    isReady: Boolean(initialFlags),
    isUnavailable: false,
  }));

  // use-effect-audit: ignore interval timer outside React
  useEffect(() => {
    let controller: AbortController | undefined;

    // Only a person pressing "Try again" (or an Admin save) clears the
    // unavailable message. A timer or tab-focus retry runs behind it, so a
    // stalled request cannot bring the loading frame back every minute.
    function refresh(isRetryRequested: boolean): void {
      controller?.abort();
      if (isRetryRequested) {
        setState((previous) =>
          previous.isUnavailable
            ? { ...previous, isUnavailable: false }
            : previous,
        );
      }
      const current = new AbortController();
      controller = current;

      PublicService.getInstance()
        .getPlatformFlags(current.signal)
        .then((flags) => {
          if (!current.signal.aborted) {
            setState((previous) => resolveFlagsState(previous, flags));
          }
        })
        .catch((error: unknown) => {
          if (current.signal.aborted) {
            return;
          }
          logger.warn('Platform flags unavailable; keeping the last values', {
            error,
            reportToSentry: false,
          });
          // Keep readiness as well as values: only a successful read resolves
          // an initial outage. Confirmed server/client values remain usable.
          setState((previous) => {
            const nextUnavailable = !previous.isReady;
            return previous.isUnavailable === nextUnavailable
              ? previous
              : {
                  ...previous,
                  isUnavailable: nextUnavailable,
                };
          });
        });
    }

    function refreshWhenVisible(): void {
      if (document.visibilityState === 'visible') {
        refresh(false);
      }
    }

    if (initialFlags) {
      setState((previous) => resolveFlagsState(previous, initialFlags));
    } else {
      refresh(false);
    }
    const interval = window.setInterval(
      refreshWhenVisible,
      PLATFORM_FLAGS_REFRESH_INTERVAL_MS,
    );
    const disposeForeground = onForeground(() => refresh(false), {
      minAwayMs: FOREGROUND_MIN_AWAY_MS,
    });
    const unsubscribe = subscribePlatformFlagsChanged(() => refresh(true));

    return () => {
      controller?.abort();
      window.clearInterval(interval);
      disposeForeground();
      unsubscribe();
    };
  }, [initialFlags]);

  return state;
}
