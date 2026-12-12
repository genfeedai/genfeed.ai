import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useScheduledReleaseBatchReview } from './use-scheduled-release-batch-review';

const { decide, messages } = vi.hoisted(() => ({
  decide: vi.fn(),
  messages: [] as string[],
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});
vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({
      info: (message: string) => messages.push(message),
      success: (message: string) => messages.push(message),
      error: (message: string) => messages.push(message),
    }),
  },
}));
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({ decide }),
}));
vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  useCollectionScope: () => ({ organizationId: 'org', brandId: 'brand' }),
  isCollectionFetchReady: () => true,
}));
vi.mock('@hooks/data/use-scoped-query/use-scoped-query', () => ({
  useScopedQuery: () => ({ refetch: async () => {} }),
}));
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: async () => {} }),
}));

describe('scheduled batch feedback', () => {
  it.each([
    [undefined, 'Scheduling'],
    [{ created: 1, failed: 0 }, 'Scheduled 1 post'],
    [{ created: 1, failed: 2 }, 'Scheduled 1, 2 could not be scheduled'],
  ] as const)(
    'reports only what the server confirmed for %j',
    async (scheduled, expected) => {
      messages.length = 0;
      decide.mockResolvedValueOnce({ status: 'approved', scheduled });
      const { result } = renderHook(() =>
        useScheduledReleaseBatchReview('approval'),
      );
      await act(async () => {
        await result.current.approve([1]);
      });
      expect(messages).toEqual([expected]);
    },
  );
});
