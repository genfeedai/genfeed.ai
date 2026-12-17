import { useCallback } from 'react';
import { useAsyncList } from '@/hooks/use-async-data';
import { postsService, type SchedulePost } from '@/services/api/posts.service';
import { loadRequestScope } from '@/services/api/request-scope';

const DAY_MS = 86_400_000;
export const UPCOMING_DAYS = 30;
export const RECENT_DAYS = 7;

async function fetchUpcoming(token: string): Promise<{ data: SchedulePost[] }> {
  const scope = await loadRequestScope(token);
  const now = Date.now();
  return postsService.findScheduled(token, scope, {
    endDate: new Date(now + UPCOMING_DAYS * DAY_MS).toISOString(),
    startDate: new Date(now).toISOString(),
  });
}

async function fetchRecent(token: string): Promise<{ data: SchedulePost[] }> {
  const scope = await loadRequestScope(token);
  const now = Date.now();
  return postsService.findScheduled(token, scope, {
    endDate: new Date(now).toISOString(),
    isNewestFirst: true,
    startDate: new Date(now - RECENT_DAYS * DAY_MS).toISOString(),
  });
}

/** What goes out over the next month, and what happened in the last week. */
export function useSchedule() {
  const upcoming = useAsyncList<SchedulePost>(fetchUpcoming, 'upcoming posts');
  const recent = useAsyncList<SchedulePost>(fetchRecent, 'recent posts');
  const { refresh: refreshUpcoming } = upcoming;
  const { refresh: refreshRecent } = recent;

  const refresh = useCallback(() => {
    void refreshUpcoming();
    void refreshRecent();
  }, [refreshRecent, refreshUpcoming]);

  return {
    error: upcoming.error ?? recent.error,
    isLoading: upcoming.isLoading || recent.isLoading,
    isRefreshing: upcoming.isRefreshing || recent.isRefreshing,
    recent: recent.data,
    refresh,
    upcoming: upcoming.data,
  };
}
