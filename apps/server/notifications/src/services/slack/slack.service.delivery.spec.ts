import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { SlackService } from '@notifications/services/slack/slack.service';

// The real Slack client against a stubbed network: what a slow, failing or
// throttling Slack does to one send. The API's delivery worker gives up on this
// service after 10s and replays the message, so the send must end before that.
const API_CALLER_TIMEOUT_MS = 10_000;

type SlackAnswer = (signal?: AbortSignal | null) => Promise<Response>;

describe('SlackService delivery', () => {
  let requestCount: number;

  const connect = (answer: SlackAnswer) => {
    vi.stubGlobal('fetch', (_url: unknown, init?: RequestInit) => {
      requestCount += 1;
      return answer(init?.signal);
    });

    return new SlackService(
      asConfigService({ get: () => 'test-slack-bot-token' }),
      createMockLogger(),
    );
  };

  beforeEach(() => {
    requestCount = 0;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('gives up on a hung request before the API delivery worker does', async () => {
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    const budgets: number[] = [];
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((milliseconds) => {
      budgets.push(milliseconds);
      return timeout(10);
    });
    const service = connect(
      (signal) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(signal.reason));
        }),
    );

    await expect(service.sendMessage('C123', 'hello')).rejects.toThrow(
      /timeout|aborted/i,
    );
    expect(Math.max(...budgets)).toBeLessThan(API_CALLER_TIMEOUT_MS);
  });

  it('leaves a failed send to the API delivery worker instead of replaying it', async () => {
    const service = connect(async () => new Response('', { status: 503 }));

    await expect(service.sendMessage('C123', 'hello')).rejects.toThrow('503');
    expect(requestCount).toBe(1);
  });

  it('reports a rate limit at once instead of waiting it out', async () => {
    const service = connect(
      async () =>
        new Response('', { headers: { 'retry-after': '30' }, status: 429 }),
    );

    await expect(service.sendMessage('C123', 'hello')).rejects.toThrow(
      /rate.?limit/i,
    );
    expect(requestCount).toBe(1);
  });
});
