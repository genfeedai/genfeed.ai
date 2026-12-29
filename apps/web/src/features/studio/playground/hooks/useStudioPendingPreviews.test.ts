import { IngredientStatus } from '@genfeedai/contracts';
import type { MediaDeliveryGrant } from '@genfeedai/contracts/interfaces';
import { Image } from '@genfeedai/models/ingredients/image.model';
import { Video } from '@genfeedai/models/ingredients/video.model';
import type { IngredientsService } from '@services/content/ingredients.service';
import { MediaPreviewBatchService } from '@services/content/media-preview-batch.service';
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isStudioPreviewPending,
  useStudioPendingPreviews,
} from '@/features/studio/playground/hooks/useStudioPendingPreviews';
import type { StudioPlaygroundJob } from '@/features/studio/playground/types';
import { toStudioPlaygroundJob } from '@/features/studio/playground/utils/studio-playground-asset';

function grant(
  state: MediaDeliveryGrant['state'],
  url: string | null = null,
): MediaDeliveryGrant {
  return { expiresAt: null, id: 'ing-1', purpose: 'preview', state, url };
}

const pendingJob: StudioPlaygroundJob = {
  createdAt: 1,
  id: 'job-1',
  ingredient: new Image({
    id: 'ing-1',
    mediaDelivery: grant('PENDING'),
    status: IngredientStatus.GENERATED,
  }),
  ingredientId: 'ing-1',
  prompt: 'Saved image',
  status: IngredientStatus.GENERATED,
  type: 'image',
};

const ready = (url = 'https://cdn/ready') => grant('READY', url);

type Answer = MediaDeliveryGrant | Promise<MediaDeliveryGrant>;

/**
 * The cards over the real preview batch reader. The API answers each read with
 * the next grant, then keeps answering with the last one. A card shows the URL
 * it recovered.
 */
function renderPreviews(
  answers: Answer[],
  jobs: readonly StudioPlaygroundJob[] = [pendingJob],
) {
  const api = { reads: 0 };
  const batch = new MediaPreviewBatchService(async () => {
    const answer = await answers[Math.min(api.reads++, answers.length - 1)];
    return [new Image({ id: answer.id, mediaDelivery: answer })];
  });
  const service = {
    previewGrant: (id: string, signal: AbortSignal) =>
      batch.request(id, signal),
  } as unknown as IngredientsService;
  const getIngredientsService = async () => service;
  const recovered: Array<[jobId: string, url: string]> = [];
  const recoverPreview = (job: StudioPlaygroundJob, url: string) => {
    recovered.push([job.id, url]);
  };
  const view = renderHook(
    ({ jobs }) =>
      useStudioPendingPreviews({ getIngredientsService, jobs, recoverPreview }),
    { initialProps: { jobs } },
  );
  return { ...view, api, recovered };
}

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

afterEach(() => vi.useRealTimers());

describe('isStudioPreviewPending', () => {
  it('flags a saved asset whose preview is still being prepared', () => {
    expect(isStudioPreviewPending(pendingJob)).toBe(true);
  });

  it('tracks a restored failed preview without treating the saved generation as failed', () => {
    expect(
      isStudioPreviewPending({
        ...pendingJob,
        ingredient: new Image({ id: 'ing-1', mediaDelivery: grant('FAILED') }),
      }),
    ).toBe(true);
  });

  it.each(['PENDING', 'FAILED'] as const)(
    'observes a restored video with a placeholder URL and a %s delivery grant',
    (state) => {
      const job = toStudioPlaygroundJob(
        new Video({
          id: 'ing-1',
          mediaDelivery: grant(state),
          status: IngredientStatus.GENERATED,
        }),
      );

      expect(job?.url).toContain('/placeholders/');
      expect(job && isStudioPreviewPending(job)).toBe(true);
    },
  );

  it('ignores deleted assets and terminal unsupported previews', () => {
    expect(
      isStudioPreviewPending({
        ...pendingJob,
        ingredient: new Image({
          id: 'ing-1',
          isDeleted: true,
          mediaDelivery: grant('PENDING'),
        }),
      }),
    ).toBe(false);
    expect(
      isStudioPreviewPending({
        ...pendingJob,
        ingredient: new Image({
          id: 'ing-1',
          mediaDelivery: grant('UNSUPPORTED'),
        }),
      }),
    ).toBe(false);
  });

  it('ignores ready delivery, legacy URLs, and generations that are still pending or failed', () => {
    expect(
      isStudioPreviewPending({
        ...pendingJob,
        url: 'https://cdn/legacy',
        ingredient: new Image({ id: 'ing-1' }),
      }),
    ).toBe(false);
    expect(
      isStudioPreviewPending({
        ...pendingJob,
        url: 'https://cdn/p.png',
        ingredient: new Image({
          id: 'ing-1',
          mediaDelivery: grant('READY', 'https://cdn/p.png'),
        }),
      }),
    ).toBe(false);
    expect(
      isStudioPreviewPending({
        ...pendingJob,
        status: IngredientStatus.PROCESSING,
      }),
    ).toBe(false);
    expect(
      isStudioPreviewPending({
        ...pendingJob,
        status: IngredientStatus.FAILED,
      }),
    ).toBe(false);
  });
});

describe('useStudioPendingPreviews', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it('shows the preview once the API has it ready', async () => {
    const { recovered } = renderPreviews([grant('PENDING'), ready()]);

    await wait(1_000);
    expect(recovered).toEqual([]);

    await wait(4_000);
    expect(recovered).toEqual([['job-1', 'https://cdn/ready']]);
  });

  it.each(['image', 'image-edit', 'video'] as const)(
    'shows a failed %s preview once the worker recovers, and only once',
    async (type) => {
      const Ingredient = type === 'video' ? Video : Image;
      const ingredient = new Ingredient({
        id: 'ing-1',
        mediaDelivery: grant('FAILED'),
      });
      const { recovered } = renderPreviews(
        [grant('FAILED'), grant('PENDING'), ready()],
        [{ ...pendingJob, ingredient, type, url: ingredient.thumbnailUrl }],
      );

      await wait(1_000);
      expect(recovered).toEqual([]);

      await wait(120_000);
      expect(recovered).toEqual([['job-1', 'https://cdn/ready']]);
    },
  );

  it('gives up on a preview that keeps failing', async () => {
    const { api, recovered } = renderPreviews([grant('FAILED')]);

    await wait(1_300_000);
    expect(api.reads).toBe(40);

    await wait(600_000);
    expect(api.reads).toBe(40);
    expect(recovered).toEqual([]);
  });

  it('stops asking for a preview that is not supported', async () => {
    const { recovered } = renderPreviews([grant('UNSUPPORTED'), ready()]);

    await wait(600_000);

    expect(recovered).toEqual([]);
  });

  it.each([
    { ...ready('https://cdn/foreign'), id: 'another-ingredient' },
    { ...ready('https://cdn/public'), purpose: 'public-share' as const },
  ])('never shows media meant for elsewhere (%j)', async (answer) => {
    // Straight from the API: the batch reader drops foreign answers itself.
    const recovered: string[] = [];
    const service = {
      previewGrant: async () => answer,
    } as unknown as IngredientsService;
    const getIngredientsService = async () => service;
    const recoverPreview = (_job: StudioPlaygroundJob, url: string) => {
      recovered.push(url);
    };
    const jobs = [pendingJob];
    renderHook(() =>
      useStudioPendingPreviews({ getIngredientsService, jobs, recoverPreview }),
    );

    await wait(60_000);

    expect(recovered).toEqual([]);
  });

  it.each([
    [
      'cancelled',
      { phase: 'cancelled' as const, status: IngredientStatus.FAILED },
    ],
    [
      'deleted',
      {
        ingredient: new Image({
          id: 'ing-1',
          isDeleted: true,
          mediaDelivery: grant('FAILED'),
        }),
      },
    ],
  ])('ignores a late answer for a %s generation', async (_name, changes) => {
    let answer: (value: MediaDeliveryGrant) => void = () => undefined;
    const { recovered, rerender } = renderPreviews([
      new Promise<MediaDeliveryGrant>((resolve) => {
        answer = resolve;
      }),
      ready(),
    ]);
    await wait(1_000);

    rerender({ jobs: [{ ...pendingJob, ...changes }] });
    answer(ready('https://cdn/late'));
    await wait(60_000);

    expect(recovered).toEqual([]);
  });

  it('asks for nothing when every preview is ready', async () => {
    const { api } = renderPreviews(
      [ready()],
      [
        {
          ...pendingJob,
          ingredient: new Image({ id: 'ing-1', mediaDelivery: ready() }),
          url: 'https://cdn/ready',
        },
      ],
    );

    await wait(60_000);

    expect(api.reads).toBe(0);
  });

  it('stops when the cards are closed', async () => {
    const { recovered, unmount } = renderPreviews([grant('PENDING'), ready()]);
    await wait(1_000);

    unmount();
    await wait(60_000);

    expect(recovered).toEqual([]);
  });
});
