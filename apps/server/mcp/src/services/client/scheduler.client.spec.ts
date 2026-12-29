import axios, { type AxiosInstance } from 'axios';
import { SchedulerClient } from './scheduler.client';

function clientAnswering(body: unknown) {
  const sent: { body: unknown; url?: string }[] = [];
  const http = axios.create({
    adapter: async (config) => {
      sent.push({ body: JSON.parse(config.data), url: config.url });
      return { config, data: body, headers: {}, status: 201, statusText: '' };
    },
  });
  const base = {
    failWithDetail: () => () => {
      throw new Error('unused');
    },
    request: <T>(
      _operation: string,
      call: (instance: AxiosInstance) => Promise<T>,
    ) => call(http),
  };
  return {
    client: new SchedulerClient(
      base as unknown as ConstructorParameters<typeof SchedulerClient>[0],
    ),
    sent,
  };
}

describe('SchedulerClient.validateScheduledRelease', () => {
  const release = { title: 'Launch' };

  it.each([
    [{ error: 'instagram requires at least 1 media item' }],
    [{ data: { error: 'instagram requires at least 1 media item' } }],
  ])('says why the API refuses a release: %j', async (body) => {
    const { client, sent } = clientAnswering(body);

    expect(await client.validateScheduledRelease(release)).toBe(
      'instagram requires at least 1 media item',
    );
    expect(sent).toEqual([{ body: { release }, url: '/post-groups/validate' }]);
  });

  it('is null for a release the API would create', async () => {
    const { client } = clientAnswering({ error: null });

    expect(await client.validateScheduledRelease(release)).toBeNull();
  });
});
