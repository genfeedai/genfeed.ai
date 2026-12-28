import { createQueryWrapper } from '@hooks/tests/query-wrapper';
import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useLibraryFolders } from './use-library-folders';

const viewer = vi.hoisted(() => ({ canReadBrandData: false }));
const service = vi.hoisted(() => ({ findAll: vi.fn() }));

vi.mock(
  '@/hooks/navigation/use-has-no-assigned-brand/use-has-no-assigned-brand',
  () => ({ useCanReadBrandData: () => viewer.canReadBrandData }),
);
vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  useCollectionScope: () => ({ brandId: '', organizationId: 'org-1' }),
}));
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => service,
}));

describe('useLibraryFolders', () => {
  it('asks for folders only once the viewer may read them', async () => {
    const folder = { id: 'folder-1', label: 'Campaign' };
    service.findAll.mockResolvedValue([folder]);
    const { rerender, result } = renderHook(() => useLibraryFolders(), {
      wrapper: createQueryWrapper(),
    });
    expect(service.findAll).not.toHaveBeenCalled();

    viewer.canReadBrandData = true;
    rerender();
    await waitFor(() => expect(result.current.folders).toEqual([folder]));
  });
});
