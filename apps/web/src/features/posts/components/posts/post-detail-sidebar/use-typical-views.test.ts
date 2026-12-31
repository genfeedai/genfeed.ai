import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import type { IPost } from '@genfeedai/contracts/interfaces';
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useTypicalViews } from './use-typical-views';

const mocks = vi.hoisted(() => ({ listSnapshots: vi.fn() }));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => mocks,
}));

const post = {
  brandId: 'brand-1',
  category: 'REEL',
  credentialId: 'account-1',
  id: 'post-1',
} as unknown as IPost;

const renderTypicalViews = (candidate: IPost = post) =>
  renderHook(() => useTypicalViews(candidate, true), {
    wrapper: queryClientWrapper(createTestQueryClient()),
  });

describe('useTypicalViews', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("reads the baseline of the post's own account and format", async () => {
    mocks.listSnapshots.mockImplementation(async (query) =>
      query.accountId === 'account-1' && query.contentType === 'video'
        ? [{ medianViews: 420, sampleSize: 12, status: 'ready' }]
        : [],
    );
    const { result } = renderTypicalViews();

    await waitFor(() =>
      expect(result.current).toEqual({
        format: 'video',
        medianViews: 420,
        sampleSize: 12,
      }),
    );
  });

  it.each([
    ['the post', { platform: 'youtube' }],
    ['its channel', { credential: { platform: 'YOUTUBE' } }],
  ])(
    'ignores a ready YouTube baseline when %s names YouTube',
    async (_name, names) => {
      mocks.listSnapshots.mockResolvedValue([
        { medianViews: 420, sampleSize: 12, status: 'ready' },
      ]);
      const client = createTestQueryClient();
      const youtube = { ...post, ...names } as unknown as IPost;
      // The baseline an earlier version of the app already loaded and kept.
      client.setQueryData(
        ['outlier-baselines', 'latest', 'brand-1', 'account-1', 'video'],
        { medianViews: 420, sampleSize: 12, status: 'ready' },
      );
      const { result } = renderHook(() => useTypicalViews(youtube, true), {
        wrapper: queryClientWrapper(client),
      });

      await Promise.resolve();
      expect(result.current).toBeNull();
      expect(mocks.listSnapshots).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['no baseline', []],
    [
      'too few posts',
      [{ medianViews: 900, sampleSize: 2, status: 'insufficient_data' }],
    ],
  ])('says nothing with %s', async (_name, snapshots) => {
    mocks.listSnapshots.mockResolvedValue(snapshots);
    const { result } = renderTypicalViews();

    await waitFor(() => expect(mocks.listSnapshots).toHaveBeenCalled());
    await mocks.listSnapshots.mock.results[0]?.value;
    expect(result.current).toBeNull();
  });
});
