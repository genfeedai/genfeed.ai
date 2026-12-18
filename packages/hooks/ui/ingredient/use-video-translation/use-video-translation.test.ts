import { IngredientCategory } from '@genfeedai/contracts';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { useIngredientServices } from '@hooks/data/ingredients/use-ingredient-services/use-ingredient-services';
import { useVideoTranslation } from '@hooks/ui/ingredient/use-video-translation/use-video-translation';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const sent: Array<{ id: string; languages: string[] }> = [];
const sentKeys: string[] = [];
const notices: string[] = [];
let accepted: string[] = [];
let refusal: Error | null = null;
let unconfirmed: string[] = [];

vi.mock('next-intl', () => {
  const translate = (key: string, values?: Record<string, unknown>) =>
    values ? `${key} ${Object.values(values).join(' | ')}` : key;
  return { useLocale: () => 'en', useTranslations: () => translate };
});

vi.mock(
  '@hooks/data/ingredients/use-ingredient-services/use-ingredient-services',
  () => ({ useIngredientServices: vi.fn() }),
);

vi.mock('@hooks/utils/use-socket-manager/use-socket-manager', () => ({
  useSocketManager: () => ({ subscribe: () => () => undefined }),
}));

vi.mock('@genfeedai/services/core/logger.service', () => ({
  logger: { debug: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock('@genfeedai/services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({
      error: (message: string) => notices.push(`error: ${message}`),
      success: (message: string) => notices.push(`success: ${message}`),
      warning: (message: string) => notices.push(`warning: ${message}`),
    }),
  },
}));

const video = {
  category: IngredientCategory.VIDEO,
  id: 'video-1',
} as IIngredient;

describe('useVideoTranslation', () => {
  beforeEach(() => {
    sent.length = 0;
    sentKeys.length = 0;
    notices.length = 0;
    accepted = ['de', 'fr'];
    refusal = null;
    unconfirmed = [];
    vi.mocked(useIngredientServices).mockReturnValue({
      getVideosService: async () => ({
        postTranslate: async (
          id: string,
          body: { idempotencyKey: string; languages: string[] },
        ) => {
          sentKeys.push(body.idempotencyKey);
          sent.push({ id, languages: body.languages });
          if (refusal) {
            throw refusal;
          }
          return {
            unconfirmedIds: unconfirmed.map((language) => `video-${language}`),
            versions: accepted.map((language) => ({
              id: `video-${language}`,
              language,
            })),
          };
        },
      }),
    } as unknown as ReturnType<typeof useIngredientServices>);
  });

  it('sends the picked languages, then closes and refreshes once', async () => {
    let refreshes = 0;
    const { result } = renderHook(() =>
      useVideoTranslation({
        onRefresh: () => {
          refreshes += 1;
        },
      }),
    );

    act(() => result.current.handleTranslate(video));
    expect(result.current.translateIngredient?.id).toBe('video-1');

    await act(() => result.current.executeTranslate(['de', 'fr']));

    expect(sent).toEqual([{ id: 'video-1', languages: ['de', 'fr'] }]);
    expect(notices).toEqual(['success: started 2']);
    expect(result.current.translateIngredient).toBeNull();
    expect(refreshes).toBe(1);
  });

  it('names the languages that did not start', async () => {
    accepted = ['de'];
    const { result } = renderHook(() => useVideoTranslation());

    act(() => result.current.handleTranslate(video));
    await act(() => result.current.executeTranslate(['de', 'fr', 'es']));

    expect(notices).toEqual(['warning: partial 1 | French and Spanish']);
    expect(result.current.translateIngredient).toBeNull();
  });

  it('keeps the video open after a refusal, so it can be sent again', async () => {
    refusal = new Error('Not enough credits');
    const { result } = renderHook(() => useVideoTranslation());

    act(() => result.current.handleTranslate(video));
    await act(() => result.current.executeTranslate(['de']));

    expect(notices).toEqual(['error: Not enough credits']);
    expect(result.current.translateIngredient?.id).toBe('video-1');
  });

  it('retries the same picks under one key and sends new picks under another', async () => {
    refusal = new Error('Network error');
    const { result } = renderHook(() => useVideoTranslation());

    act(() => result.current.handleTranslate(video));
    await act(() => result.current.executeTranslate(['de', 'fr']));
    await act(() => result.current.executeTranslate(['fr', 'de']));
    await act(() => result.current.executeTranslate(['de']));
    refusal = null;
    await act(() => result.current.executeTranslate(['de']));
    act(() => result.current.handleTranslate(video));
    await act(() => result.current.executeTranslate(['de']));

    const [first, retry, otherPicks, otherRetry, afterSuccess] = sentKeys;
    expect(first).toBeTruthy();
    expect(retry).toBe(first);
    expect(otherPicks).not.toBe(first);
    expect(otherRetry).toBe(otherPicks);
    expect(afterSuccess).not.toBe(otherPicks);
  });

  it('returns to the first key after other picks were sent in between', async () => {
    refusal = new Error('Network error');
    const { result } = renderHook(() => useVideoTranslation());

    act(() => result.current.handleTranslate(video));
    await act(() => result.current.executeTranslate(['de', 'fr']));
    refusal = null;
    await act(() => result.current.executeTranslate(['de']));
    act(() => result.current.handleTranslate(video));
    await act(() => result.current.executeTranslate(['de', 'fr']));

    const [lost, otherPicks, again] = sentKeys;
    expect(otherPicks).not.toBe(lost);
    expect(again).toBe(lost);
  });

  it('warns not to restart a language the provider never answered for', async () => {
    unconfirmed = ['fr'];
    let refreshes = 0;
    const { result } = renderHook(() =>
      useVideoTranslation({
        onRefresh: () => {
          refreshes += 1;
        },
      }),
    );

    act(() => result.current.handleTranslate(video));
    await act(() => result.current.executeTranslate(['de', 'fr']));

    expect(notices).toEqual([
      'success: started 1',
      'warning: unconfirmed French',
    ]);
    expect(refreshes).toBe(1);
  });

  it('claims no started translation when none was confirmed', async () => {
    accepted = ['fr'];
    unconfirmed = ['fr'];
    const { result } = renderHook(() => useVideoTranslation());

    act(() => result.current.handleTranslate(video));
    await act(() => result.current.executeTranslate(['fr']));

    expect(notices).toEqual(['warning: unconfirmed French']);
    expect(result.current.translateIngredient).toBeNull();
  });

  it('refuses an image', () => {
    const { result } = renderHook(() => useVideoTranslation());

    act(() =>
      result.current.handleTranslate({
        ...video,
        category: IngredientCategory.IMAGE,
      }),
    );

    expect(notices).toEqual(['error: notVideo']);
    expect(result.current.translateIngredient).toBeNull();
  });
});
