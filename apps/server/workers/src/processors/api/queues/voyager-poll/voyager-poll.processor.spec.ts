import { IngredientCategory, IngredientStatus } from '@genfeedai/contracts';
import { VOYAGER_POLL_MAX_ATTEMPTS } from '@genfeedai/contracts/queue';
import { VoyagerPollProcessor } from '@workers/processors/api/queues/voyager-poll/voyager-poll.processor';
import type { Job } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';

type JobState =
  | { state: 'pending' }
  | { state: 'completed'; outputUrl: string }
  | { reason: string; state: 'failed' };

/** A stateful stand-in for the ingredient, provider key, provider and queue the poll job touches. */
function harness(
  read: JobState | Error,
  options: {
    key?: { apiKey: string } | undefined | Error;
    status?: IngredientStatus;
  } = {},
) {
  const ingredient = {
    error: '',
    status: options.status ?? IngredientStatus.PROCESSING,
    videoUrl: null as string | null,
  };
  const scheduled: Array<{ attempt: number }> = [];
  const key = 'key' in options ? options.key : { apiKey: 'org-key' };
  const readJob = vi.fn(async () => {
    if (read instanceof Error) throw read;
    return read;
  });
  const processor = new VoyagerPollProcessor(
    {
      lookupApiKey: vi.fn(async () => {
        if (key instanceof Error) throw key;
        return key;
      }),
    } as never,
    { findOneSelect: vi.fn().mockResolvedValue(ingredient) } as never,
    { error: vi.fn(), log: vi.fn(), warn: vi.fn() } as never,
    {
      schedule: vi.fn(async (data: { attempt: number }) => {
        scheduled.push(data);
        return 'job';
      }),
    } as never,
    { readJob } as never,
    {
      handleFailedGenerationForIngredient: vi.fn(
        async (_id: string, reason: string) => {
          ingredient.status = IngredientStatus.FAILED;
          ingredient.error = reason;
        },
      ),
      processMediaForIngredient: vi.fn(
        async (_id: string, category: string, url: string) => {
          expect(category).toBe(IngredientCategory.VIDEO);
          ingredient.status = IngredientStatus.GENERATED;
          ingredient.videoUrl = url;
        },
      ),
    } as never,
  );
  const run = (attempt: number) =>
    processor.process({
      data: {
        attempt,
        externalId: 'job_1',
        ingredientId: 'ingredient-1',
        organizationId: 'org-1',
      },
    } as Job<never>);
  return { ingredient, readJob, run, scheduled };
}

describe('VoyagerPollProcessor', () => {
  it('stores the video of a job that finished while the submitting process was gone', async () => {
    const { ingredient, readJob, run } = harness({
      outputUrl: 'https://files.test/out.mp4',
      state: 'completed',
    });

    await run(1);

    expect(readJob).toHaveBeenCalledWith('job_1', 'org-key');
    expect(ingredient).toMatchObject({
      status: IngredientStatus.GENERATED,
      videoUrl: 'https://files.test/out.mp4',
    });
  });

  it('polls again with the next attempt while the job is still running', async () => {
    const { ingredient, run, scheduled } = harness({ state: 'pending' });

    await run(3);

    expect(scheduled).toEqual([expect.objectContaining({ attempt: 4 })]);
    expect(ingredient.status).toBe(IngredientStatus.PROCESSING);
  });

  it("fails the generation with Voyager's reason when the job failed", async () => {
    const { ingredient, run } = harness({
      reason: 'declined',
      state: 'failed',
    });

    await run(1);

    expect(ingredient).toMatchObject({
      error: 'declined',
      status: IngredientStatus.FAILED,
    });
  });

  it('does not declare provider failure at the local polling ceiling', async () => {
    const { ingredient, run, scheduled } = harness({ state: 'pending' });

    await run(VOYAGER_POLL_MAX_ATTEMPTS);

    expect(scheduled).toEqual([]);
    expect(ingredient).toMatchObject({
      error: '',
      status: IngredientStatus.PROCESSING,
    });
  });

  it('does not read a job whose ingredient is no longer processing', async () => {
    const { readJob, run } = harness(
      { state: 'pending' },
      { status: IngredientStatus.FAILED },
    );

    await run(1);

    expect(readJob).not.toHaveBeenCalled();
  });

  it('polls again, not fails, when the key lookup errors', async () => {
    const { ingredient, readJob, run, scheduled } = harness(
      { state: 'pending' },
      { key: new Error('settings read failed') },
    );

    await run(1);

    expect(readJob).not.toHaveBeenCalled();
    expect(scheduled).toHaveLength(1);
    expect(ingredient.status).toBe(IngredientStatus.PROCESSING);
  });

  it('retains the generation when its org key is unavailable', async () => {
    const { ingredient, readJob, run } = harness(
      { state: 'pending' },
      { key: undefined },
    );

    await run(1);

    expect(readJob).not.toHaveBeenCalled();
    expect(ingredient.status).toBe(IngredientStatus.PROCESSING);
  });

  it('polls again when the read throws, so a refused read never loses a paid job', async () => {
    const { ingredient, run, scheduled } = harness(new Error('refused'));

    await run(1);

    expect(scheduled).toHaveLength(1);
    expect(ingredient.status).toBe(IngredientStatus.PROCESSING);
  });
});
