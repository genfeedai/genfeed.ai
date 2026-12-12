import { IngredientStatus } from '@genfeedai/contracts';
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { getDefaultStudioPlaygroundSettings } from '@/features/studio/playground/utils/studio-playground-settings';
import {
  type UseStudioGalleryViewParams,
  useStudioGalleryView,
} from './useStudioGalleryView';

vi.mock('./useStudioAudioLibrary', () => ({
  useStudioAudioLibrary: () => ({ items: [] }),
}));
vi.mock(
  '@/hooks/data/ingredients/use-ingredients-list/use-failed-ingredient-recovery',
  () => ({ useFailedIngredientRecovery: () => ({}) }),
);

const params: UseStudioGalleryViewParams = {
  brandId: 'brand-a',
  organizationId: 'org-a',
  type: 'image',
  settings: getDefaultStudioPlaygroundSettings('image'),
  contentLibraryRole: 'reference',
  galleryError: null,
  isContentLibraryOpen: false,
  isLoadingGallery: false,
  jobs: [],
  mentions: [],
  refresh: vi.fn(),
  rehydratePending: vi.fn(),
  getIngredientsService: vi.fn(),
  storedJobs: [
    {
      id: 'image',
      type: 'image',
      createdAt: 2,
      status: IngredientStatus.GENERATED,
      prompt: 'Red portrait',
    },
    {
      id: 'video',
      type: 'video',
      createdAt: 1,
      status: IngredientStatus.GENERATED,
      prompt: 'Blue clip',
    },
  ],
};

describe('public Playground gallery state', () => {
  it('offers only type/order filters and restores all results without stale prompt search state', () => {
    const { result } = renderHook(() => useStudioGalleryView(params));
    expect(result.current).not.toHaveProperty('search');
    expect(result.current).not.toHaveProperty('setSearch');
    expect(result.current.visibleJobs.map((job) => job.id)).toEqual([
      'image',
      'video',
    ]);
    act(() => result.current.setResultType('video'));
    expect(result.current.visibleJobs.map((job) => job.id)).toEqual(['video']);
    expect(result.current.showEmptyState).toBe(false);
    act(() => result.current.setResultType('avatar'));
    expect(result.current.visibleJobs).toEqual([]);
    expect(result.current.showEmptyState).toBe(false);
    act(() => result.current.clearFilters());
    expect(result.current.resultType).toBe('all');
    expect(result.current.visibleJobs.map((job) => job.id)).toEqual([
      'image',
      'video',
    ]);
  });
});
