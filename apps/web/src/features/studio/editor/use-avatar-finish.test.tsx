import { queryClientWrapper } from '@app-tests/query-client.harness';
import { IngredientCategory, IngredientStatus } from '@genfeedai/contracts';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAvatarFinish } from './use-avatar-finish';

const mocks = vi.hoisted(() => ({
  findAllPage: vi.fn(),
  fetchSpeech: vi.fn(),
  findByIds: vi.fn(),
  getService: vi.fn(),
  urls: {} as Record<string, string | undefined>,
}));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ brandId: 'brand-a', organizationId: 'org-a' }),
}));
vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => mocks.getService,
}));
vi.mock('@services/content/ingredients.service', () => ({
  IngredientsService: { getInstance: vi.fn() },
}));
vi.mock('@services/ingredients/heygen.service', () => ({
  HeyGenService: { getInstance: vi.fn() },
}));
vi.mock('@/features/studio/hooks/use-authorized-media-urls', () => ({
  useAuthorizedMediaUrls: () => mocks.urls,
}));

const avatar = {
  category: IngredientCategory.AVATAR,
  id: 'avatar-1',
  metadataDuration: 8,
  metadataExtension: 'mp4',
  metadataHeight: 1920,
  metadataWidth: 1080,
};
const words = [
  { endSeconds: 0.4, startSeconds: 0, text: 'Hello' },
  { endSeconds: 9.5, startSeconds: 9, text: 'world' },
];

function renderFinish() {
  return renderHook(() => useAvatarFinish('avatar-1'), {
    wrapper: queryClientWrapper(),
  });
}

describe('useAvatarFinish', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.urls = { 'avatar-1': 'https://media.test/avatar-1' };
    mocks.findAllPage.mockResolvedValue({ items: [] });
    mocks.findByIds.mockResolvedValue([avatar]);
    mocks.fetchSpeech.mockResolvedValue({ words });
    mocks.getService.mockResolvedValue({
      findAllPage: mocks.findAllPage,
      fetchSpeech: mocks.fetchSpeech,
      findByIds: mocks.findByIds,
    });
  });

  it('ranks authorized shots by script and excludes other brands, deleted assets and unplayable footage', async () => {
    const base = {
      brandId: 'brand-a',
      category: IngredientCategory.IMAGE,
      status: IngredientStatus.UPLOADED,
    };
    const items = [
      { ...base, id: 'a' },
      { ...base, id: 'b', metadataLabel: 'World travel' },
      { ...base, id: 'c', brandId: 'brand-b' },
      { ...base, id: 'd', isDeleted: true },
      {
        ...base,
        id: 'e',
        category: IngredientCategory.VIDEO,
        metadataDuration: 0,
      },
      { ...base, id: 'f' },
    ];
    mocks.findAllPage.mockResolvedValueOnce({ items });
    Object.assign(mocks.urls, {
      a: 'a.png',
      b: 'b.png',
      c: 'c.png',
      d: 'd.png',
      e: 'e.mp4',
    });
    const { result } = renderFinish();
    await waitFor(() =>
      expect(result.current.shots.map((shot) => shot.id)).toEqual(['b', 'a']),
    );
  });

  it('gives the video and its words, long enough for the last word', async () => {
    const { result } = renderFinish();

    await waitFor(() => expect(result.current.speech).toBe('ready'));
    expect(result.current.words).toEqual(words);
    expect(result.current.video).toEqual({
      durationSeconds: 9.5,
      height: 1920,
      id: 'avatar-1',
      url: 'https://media.test/avatar-1',
      width: 1080,
    });
  });

  it('keeps the video when the words cannot be read, and reads them on retry', async () => {
    mocks.fetchSpeech.mockRejectedValueOnce(new Error('unavailable'));
    const { result } = renderFinish();

    await waitFor(() => expect(result.current.speech).toBe('failed'));
    expect(result.current.video?.durationSeconds).toBe(8);

    act(() => result.current.retrySpeech());
    await waitFor(() => expect(result.current.speech).toBe('ready'));
  });

  it('tells a silent video from a failure', async () => {
    mocks.fetchSpeech.mockResolvedValue({ words: [] });
    const { result } = renderFinish();

    await waitFor(() => expect(result.current.speech).toBe('empty'));
  });

  it.each([
    ['is missing', []],
    ['is not an avatar', [{ ...avatar, category: IngredientCategory.IMAGE }]],
  ])('reports a load failure when the video %s', async (_, found) => {
    mocks.findByIds.mockResolvedValue(found);
    const { result } = renderFinish();

    await waitFor(() => expect(result.current.hasLoadFailed).toBe(true));
    expect(mocks.fetchSpeech).not.toHaveBeenCalled();
  });

  it('waits for an authorized address before giving the video', async () => {
    mocks.urls = {};
    const { result } = renderFinish();

    await waitFor(() => expect(result.current.speech).toBe('ready'));
    expect(result.current.video).toBeUndefined();
  });
});
