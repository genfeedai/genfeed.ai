'use client';

import {
  DEFAULT_HOME_APP_ID,
  resolveHomeAppId,
} from '@genfeedai/contracts/constants';
import { useCallback, useEffect, useState } from 'react';
import { getRailAppRoute } from '@/components/shell/app-rail/app-rail.registry';
import { useRailPreferencesContext } from '@/components/shell/rail-preferences.provider';
import { useAvailableRailApps } from '@/components/shell/use-available-rail-apps';

/**
 * Longest the landing waits for the member's saved choice and what they can
 * open. Past it the home app falls back to the best answer so far, so a slow
 * settings read never strands anyone on a blank page.
 */
const HOME_APP_RESOLUTION_TIMEOUT_MS = 2_000;

/**
 * The app this member lands on: their own choice, else Agent, else Workspace
 * when Agent is off. A choice they cannot open right now is skipped.
 * `isResolved` is false while that answer is still loading, so a redirect can
 * wait for it instead of flashing another app first.
 */
export function useHomeApp() {
  const { homeAppId: userHomeAppId, isLoaded } = useRailPreferencesContext();
  const { apps, isReady } = useAvailableRailApps();
  const [hasTimedOut, setHasTimedOut] = useState(false);

  // use-effect-audit: ignore timer outside React
  useEffect(() => {
    const timeout = window.setTimeout(
      () => setHasTimedOut(true),
      HOME_APP_RESOLUTION_TIMEOUT_MS,
    );
    return () => window.clearTimeout(timeout);
  }, []);

  const appId = resolveHomeAppId({
    availableAppIds: apps.map((app) => app.id),
    userHomeAppId,
  });
  const isResolved = (isReady && isLoaded) || hasTimedOut;

  /** Where the home app opens in a brand, or in the organization without one. */
  const resolveHref = useCallback(
    (orgSlug: string, brandSlug?: string) =>
      getRailAppRoute(appId, orgSlug, brandSlug) ??
      getRailAppRoute(DEFAULT_HOME_APP_ID, orgSlug, brandSlug) ??
      '/',
    [appId],
  );

  return { appId, isResolved, resolveHref };
}
