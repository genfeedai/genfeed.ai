import type { MediaDerivativePreparationService } from '@api/services/media-urls/media-derivative-preparation.service';
import type {
  MediaDeliveryJobData,
  MediaVariantPurpose,
} from '@genfeedai/contracts/interfaces';
import { MediaDeliveryProcessor } from '@workers/processors/api/queues/media-delivery.processor';
import { DelayedError, type Job } from 'bullmq';

/** The processor on a preparation whose work ends only when told to. */
function setup() {
  const running: { end: () => void; fail: () => void; id: string }[] = [];
  const delayed: string[] = [];
  const processor = new MediaDeliveryProcessor({
    process: ({ ingredientId }: MediaDeliveryJobData) =>
      new Promise<void>((resolve, reject) => {
        running.push({
          end: resolve,
          fail: () => reject(new Error('encode failed')),
          id: ingredientId,
        });
      }),
  } as unknown as MediaDerivativePreparationService);
  return {
    delayed,
    run: (ingredientId: string, purpose: MediaVariantPurpose) =>
      processor.process(
        {
          data: { ingredientId, purpose },
          moveToDelayed: async (until: number, token?: string) => {
            expect(until).toBeGreaterThan(Date.now());
            delayed.push(`${ingredientId}:${token}`);
          },
        } as unknown as Job<MediaDeliveryJobData>,
        'lock',
      ),
    running,
  };
}

describe('MediaDeliveryProcessor', () => {
  it('encodes one small copy at a time while full copies go on', async () => {
    const { delayed, run, running } = setup();
    const first = run('first', 'public-tile');

    await expect(run('second', 'public-tile')).rejects.toBeInstanceOf(
      DelayedError,
    );
    const full = run('full', 'public-share');

    expect(delayed).toEqual(['second:lock']);
    expect(running.map(({ id }) => id)).toEqual(['first', 'full']);

    for (const { end } of running) end();
    await Promise.all([first, full]);
    const second = run('second', 'public-tile');
    running[2].end();
    await second;
    expect(running[2].id).toBe('second');
  });

  it('takes the next small copy after one fails', async () => {
    const { run, running } = setup();
    const first = run('first', 'public-tile');
    running[0].fail();
    await expect(first).rejects.toThrow('encode failed');

    const second = run('second', 'public-tile');
    running[1].end();

    await expect(second).resolves.toBeUndefined();
  });
});
