import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import { ActivityKey } from '@genfeedai/contracts';
import type { INotificationInboxItem } from '@genfeedai/contracts/interfaces';
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useInboxGenerationPreviews } from './use-inbox-generation-previews';

const { previewGrant, getService } = vi.hoisted(() => {
  const previewGrant = vi.fn();
  return {
    getService: vi.fn(async () => ({ previewGrant })),
    previewGrant,
  };
});

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => getService,
}));

function inboxItem(key: ActivityKey, entityId: string | null) {
  return {
    activity: { entityId, key },
    id: `item-${entityId}`,
  } as unknown as INotificationInboxItem;
}

describe('useInboxGenerationPreviews', () => {
  beforeEach(() => vi.clearAllMocks());

  it('reads the signed picture of a finished image and the signed frame of a finished video', async () => {
    previewGrant.mockImplementation(async (id: string) => ({
      id,
      purpose: 'preview',
      state: 'READY',
      thumbnailUrl: `https://signed.test/${id}-frame`,
      url: `https://signed.test/${id}`,
    }));
    const { result } = renderHook(
      () =>
        useInboxGenerationPreviews([
          inboxItem(ActivityKey.IMAGE_GENERATED, 'img-1'),
          inboxItem(ActivityKey.VIDEO_GENERATED, 'vid-1'),
          inboxItem(ActivityKey.IMAGE_FAILED, 'img-2'),
        ]),
      { wrapper: queryClientWrapper(createTestQueryClient()) },
    );

    await waitFor(() =>
      expect(result.current).toEqual({
        'img-1': 'https://signed.test/img-1',
        'vid-1': 'https://signed.test/vid-1-frame',
      }),
    );
    expect(previewGrant).toHaveBeenCalledTimes(2);
  });

  it('shows nothing for a grant that is not ready, never a URL built from the id', async () => {
    previewGrant.mockResolvedValue({
      id: 'img-1',
      purpose: 'preview',
      state: 'PENDING',
      url: null,
    });
    const { result } = renderHook(
      () =>
        useInboxGenerationPreviews([
          inboxItem(ActivityKey.IMAGE_GENERATED, 'img-1'),
        ]),
      { wrapper: queryClientWrapper(createTestQueryClient()) },
    );

    await waitFor(() => expect(previewGrant).toHaveBeenCalledTimes(1));
    expect(result.current['img-1']).toBeUndefined();
  });
});
