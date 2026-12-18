import { IngredientFormat, IngredientStatus } from '@genfeedai/contracts';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { getToken } = vi.hoisted(() => ({
  getToken: vi.fn<() => Promise<string | null>>(),
}));

vi.mock('@/contexts/auth-context', () => ({
  useMobileAuth: () => ({ getToken }),
}));
vi.mock('@/services/api/request-scope', () => ({
  loadRequestScope: vi
    .fn()
    .mockResolvedValue({ brandId: 'brand-1', organizationId: 'org-1' }),
}));
vi.mock('@/services/api/ingredients.service', () => ({
  ingredientsService: { createMedia: vi.fn(), findOne: vi.fn() },
}));

import {
  MEDIA_POLL_ATTEMPTS,
  MEDIA_POLL_INTERVAL_MS,
  useMediaGeneration,
} from '@/hooks/use-media-generation';
import { ApiRequestError } from '@/services/api/base-http.service';
import { ingredientsService } from '@/services/api/ingredients.service';

const createMedia = vi.mocked(ingredientsService.createMedia);
const findOne = vi.mocked(ingredientsService.findOne);
const input = {
  category: 'image' as const,
  format: IngredientFormat.SQUARE,
  text: 'A red bike',
};

function image(status: IngredientStatus) {
  return {
    data: { item: { id: 'img-1', status }, kind: 'media' },
  } as Awaited<ReturnType<typeof ingredientsService.findOne>>;
}

async function startGeneration() {
  const hook = renderHook(() => useMediaGeneration());
  await act(async () => {
    void hook.result.current.generate(input);
    await vi.advanceTimersByTimeAsync(0);
  });
  return hook;
}

async function advancePolls(count: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(MEDIA_POLL_INTERVAL_MS * count);
  });
}

describe('useMediaGeneration', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    getToken.mockReset().mockResolvedValue('test-token');
    createMedia.mockReset().mockResolvedValue('img-1');
    findOne.mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('follows the image until it is ready, through a dropped request', async () => {
    findOne
      .mockResolvedValueOnce(image(IngredientStatus.PROCESSING))
      .mockRejectedValueOnce(new TypeError('Network request failed'))
      .mockResolvedValue(image(IngredientStatus.GENERATED));
    const { result } = await startGeneration();
    expect(result.current.jobs[0].state.phase).toBe('generating');

    await advancePolls(2);
    expect(result.current.jobs[0].state.phase).toBe('generating');
    await advancePolls(1);
    expect(result.current.jobs[0].state).toMatchObject({
      mediaId: 'img-1',
      phase: 'ready',
    });
    expect(result.current.jobs[0].state.phase).not.toBe('generating');
  });

  it('pays for one image when the button is pressed twice', async () => {
    findOne.mockResolvedValue(image(IngredientStatus.PROCESSING));
    const { result } = await startGeneration();
    await act(async () => {
      await result.current.generate(input);
    });

    expect(createMedia).toHaveBeenCalledTimes(1);
  });

  it('tracks a video independently from an image with the same prompt', async () => {
    const { result } = await startGeneration();
    createMedia.mockResolvedValue('vid-1');
    findOne.mockResolvedValue(image(IngredientStatus.GENERATED));
    await act(async () => {
      result.current.generate({ ...input, category: 'video' });
      await vi.advanceTimersByTimeAsync(0);
    });
    await advancePolls(1);
    expect(
      result.current.jobs.map((j) => [j.input.category, j.state.phase]),
    ).toEqual([
      ['video', 'ready'],
      ['image', 'ready'],
    ]);
    expect(findOne).toHaveBeenCalledWith(
      'test-token',
      expect.anything(),
      'vid-1',
      'video',
    );
  });
  it('reports a failed image', async () => {
    findOne.mockResolvedValue(image(IngredientStatus.FAILED));
    const { result } = await startGeneration();
    await advancePolls(1);

    expect(result.current.jobs[0].state.phase).toBe('failed');
  });

  it('shows why the server refused to start', async () => {
    createMedia.mockRejectedValue(
      new ApiRequestError(402, 'Not enough credits'),
    );
    const { result } = await startGeneration();

    expect(result.current.jobs[0].state).toEqual({
      message: 'Not enough credits',
      phase: 'failed',
    });
  });

  it.each([
    new TypeError('Network request failed'),
    new ApiRequestError(502, 'Bad gateway'),
  ])('does not call a lost answer a failure: %s', async (error) => {
    createMedia.mockRejectedValue(error);
    const { result } = await startGeneration();

    expect(result.current.jobs[0].state.phase).toBe('unconfirmed');
  });

  it('stops checking and points to the Library after the limit', async () => {
    findOne.mockResolvedValue(image(IngredientStatus.PROCESSING));
    const { result } = await startGeneration();
    await advancePolls(MEDIA_POLL_ATTEMPTS);
    expect(result.current.jobs[0].state.phase).toBe('delayed');

    const calls = findOne.mock.calls.length;
    await advancePolls(5);
    expect(findOne.mock.calls.length).toBe(calls);
  });

  it('retires the shared session and stops pending work on unmount', async () => {
    const { result, unmount } = await startGeneration();
    const session = result.current.getSession();
    await act(async () => {
      result.current.generate({ ...input, text: 'Blue bike' });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(session.aborted).toBe(false);
    unmount();
    expect(session.aborted).toBe(true);
    await advancePolls(2);
    expect(findOne).not.toHaveBeenCalled();
  });

  it('stops checking once the user signs out', async () => {
    findOne.mockResolvedValue(image(IngredientStatus.PROCESSING));
    const { result } = await startGeneration();
    getToken.mockResolvedValue(null);
    await advancePolls(1);
    expect(result.current.jobs[0].state.phase).not.toBe('generating');

    getToken.mockResolvedValue('another-session');
    await advancePolls(3);
    expect(findOne).not.toHaveBeenCalled();
  });
});

it('keeps distinct jobs when the second image completes first', async () => {
  vi.useFakeTimers();
  try {
    getToken.mockResolvedValue('token');
    createMedia
      .mockReset()
      .mockResolvedValueOnce('a')
      .mockResolvedValueOnce('b');
    findOne
      .mockReset()
      .mockImplementation(async (_t, _s, id) =>
        image(
          id === 'a' ? IngredientStatus.PROCESSING : IngredientStatus.GENERATED,
        ),
      );
    const { result } = await startGeneration();
    await act(async () => {
      result.current.generate({ ...input, text: 'Blue bike' });
      await vi.advanceTimersByTimeAsync(0);
    });
    await advancePolls(1);
    expect(result.current.jobs.map((j) => j.state.phase)).toEqual([
      'ready',
      'generating',
    ]);
  } finally {
    vi.useRealTimers();
  }
});
