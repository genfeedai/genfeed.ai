import type { IReleaseGroup } from '@genfeedai/contracts/interfaces';
import { useSearchParams } from 'next/navigation';
import { useEffect, useRef } from 'react';

/** The query parameter that holds the open post, so a link opens the same panel. */
export const CALENDAR_POST_PARAM = 'post';

interface CalendarSelectionUrlOptions {
  isLoading: boolean;
  releases: readonly IReleaseGroup[];
  selectedReleaseId: string | null;
  setSelectedReleaseId: (id: string | null) => void;
}

/**
 * Keeps the post open in the side panel in the URL (`?post=<id>`), both ways.
 *
 * - A link with `?post=<id>` opens that post once the calendar has loaded it.
 *   A post outside the loaded week stays closed and the parameter is left alone
 *   until the viewer picks another post.
 * - Opening or closing a post updates the URL in place (no history entry), and
 *   every other parameter, such as the filters, is kept.
 */
export function useCalendarSelectionUrl({
  isLoading,
  releases,
  selectedReleaseId,
  setSelectedReleaseId,
}: CalendarSelectionUrlOptions): void {
  const urlPostId = useSearchParams().get(CALENDAR_POST_PARAM);
  const hasReadUrlRef = useRef(false);
  const writtenIdRef = useRef(selectedReleaseId);

  // use-effect-audit: ignore opens the post a link names once the data is in
  useEffect(() => {
    if (hasReadUrlRef.current || isLoading) {
      return;
    }
    hasReadUrlRef.current = true;
    if (urlPostId && releases.some((release) => release.id === urlPostId)) {
      setSelectedReleaseId(urlPostId);
    }
  }, [isLoading, releases, setSelectedReleaseId, urlPostId]);

  // use-effect-audit: ignore mirrors the open post into the address bar
  useEffect(() => {
    // Only a change of the open post rewrites the URL: a link to a post that is
    // not in the loaded week keeps its parameter until the viewer picks another.
    if (!hasReadUrlRef.current || writtenIdRef.current === selectedReleaseId) {
      return;
    }
    writtenIdRef.current = selectedReleaseId;
    const params = new URLSearchParams(window.location.search);
    if ((params.get(CALENDAR_POST_PARAM) ?? null) === selectedReleaseId) {
      return;
    }
    if (selectedReleaseId) {
      params.set(CALENDAR_POST_PARAM, selectedReleaseId);
    } else {
      params.delete(CALENDAR_POST_PARAM);
    }
    const query = params.toString();
    window.history.replaceState(
      window.history.state,
      '',
      `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`,
    );
  }, [selectedReleaseId]);
}
