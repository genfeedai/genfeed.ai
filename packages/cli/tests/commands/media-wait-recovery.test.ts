import { IngredientStatus } from '@genfeedai/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type ApiRequest, reply, resource, serveApi } from '../support/fake-api';
import { runGf, saveProfile } from '../support/run-gf';

// No live update ever arrives: the result has to come from asking the API.
vi.mock('socket.io-client', () => ({
  io: () => ({ disconnect() {}, on() {}, removeAllListeners() {} }),
}));

const URL_OF_RESULT = 'https://cdn.example.test/original';

describe.each(['image', 'video'] as const)('gf gen %s without live updates', (kind) => {
  let requests: ApiRequest[];
  let created: unknown[];
  let finishesAt: number;

  beforeEach(async () => {
    vi.useFakeTimers();
    created = [];
    finishesAt = Date.now() + 1500;
    await saveProfile({ activeBrand: 'brand-1' });
    ({ requests } = serveApi(({ body, method, path }) => {
      const isFinished = Date.now() >= finishesAt;
      const media = {
        id: 'original-media',
        model: 'test-model',
        status: isFinished ? IngredientStatus.GENERATED : IngredientStatus.PROCESSING,
        ...(isFinished ? { url: URL_OF_RESULT } : {}),
      };
      if (method === 'POST' && path === `/${kind}s`) {
        created.push(body);
        return reply({ data: resource(kind, media) });
      }
      if (method === 'GET' && path === `/${kind}s/original-media`) {
        return reply({ data: resource(kind, media) });
      }
      return undefined;
    }));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('prints the finished result of the one generation it started', async () => {
    const running = runGf('gen', kind, 'a landscape', '--json');
    await vi.advanceTimersByTimeAsync(2500);
    const run = await running;

    expect(run.exitCode).toBe(0);
    expect(JSON.parse(run.stdout)).toMatchObject({
      id: 'original-media',
      status: IngredientStatus.GENERATED,
      url: URL_OF_RESULT,
    });
    expect(created).toEqual([expect.objectContaining({ brandId: 'brand-1', text: 'a landscape' })]);
    // Nothing keeps the terminal busy afterwards.
    expect(vi.getTimerCount()).toBe(0);
  });

  it('returns at once with --no-wait', async () => {
    const run = await runGf('gen', kind, 'a landscape', '--no-wait', '--json');

    expect(JSON.parse(run.stdout)).toEqual({
      id: 'original-media',
      status: IngredientStatus.PROCESSING,
    });
    expect(created).toHaveLength(1);
    expect(requests).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
