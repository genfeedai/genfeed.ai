import { asConfigService } from '@libs/config/config.mock';
import {
  HiggsfieldEstimateClient,
  HiggsfieldEstimateCredentialsError,
} from '@workers/services/higgsfield-estimate.client';
import { describe, expect, it, vi } from 'vitest';

const KEYS = { HIGGSFIELD_API_KEY: 'id', HIGGSFIELD_API_SECRET: 'secret' };

function createClient(
  answers: Array<Response | Error>,
  config: Record<string, string> = KEYS,
) {
  const fetcher = vi.fn(async (_url: string, _init: RequestInit) => {
    const answer = answers.shift();
    if (!answer || answer instanceof Error) throw answer ?? new Error('empty');
    return answer;
  });
  const client = new HiggsfieldEstimateClient(
    asConfigService({ get: (key: string) => config[key] }),
    { fetcher: fetcher as unknown as typeof fetch, sleep: async () => {} },
  );
  return { client, fetcher };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

describe('HiggsfieldEstimateClient', () => {
  it('asks the estimate endpoint, never the generation endpoint', async () => {
    const { client, fetcher } = createClient([json({ usd: '0.158' })]);

    await expect(client.estimate('kling/v2', { duration: 5 })).resolves.toBe(
      0.158,
    );

    const [url, init] = fetcher.mock.calls[0] ?? [];
    expect(url).toBe('https://api.higgsfield.ai/estimate/kling/v2');
    expect(init?.body).toBe('{"duration":5}');
    expect(init?.headers).toMatchObject({ Authorization: 'Key id:secret' });
  });

  it('sends nothing without a complete key pair', async () => {
    const { client, fetcher } = createClient([], { HIGGSFIELD_API_KEY: 'id' });

    expect(client.isConfigured()).toBe(false);
    await expect(client.estimate('kling/v2', {})).rejects.toBeInstanceOf(
      HiggsfieldEstimateCredentialsError,
    );
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('retries a server error and a dropped connection', async () => {
    const { client } = createClient([
      json({}, 503),
      new TypeError('fetch failed'),
      json({ usd: 0.2 }),
    ]);
    await expect(client.estimate('kling/v2', {})).resolves.toBe(0.2);
  });

  it.each([
    [[json({}, 500), json({}, 500), json({}, 500)], 'estimate_request_failed'],
    [[json({}, 422)], 'estimate_request_rejected'],
    [[json({}, 404)], 'estimate_not_available'],
    [[json({ usd: '0' })], 'estimate_total_unreadable'],
    [[json({ credits: 4 })], 'estimate_total_unreadable'],
    [[new Response('<html>')], 'estimate_total_unreadable'],
  ])('says why there is no total (%#)', async (answers, reason) => {
    await expect(
      createClient(answers).client.estimate('kling/v2', {}),
    ).rejects.toMatchObject({ reason });
  });

  it('tells a refused key apart from a refused request', async () => {
    await expect(
      createClient([json({}, 401)]).client.estimate('kling/v2', {}),
    ).rejects.toBeInstanceOf(HiggsfieldEstimateCredentialsError);
  });
});
