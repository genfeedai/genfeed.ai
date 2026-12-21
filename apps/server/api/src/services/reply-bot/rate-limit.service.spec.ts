import { RateLimitService } from '@api/services/reply-bot/rate-limit.service';
import { describe, expect, it } from 'vitest';

function createService(maxRepliesPerHour: number) {
  return new RateLimitService(
    { error: () => undefined, log: () => undefined } as never,
    {
      replyBotConfig: {
        findFirst: async () => ({
          config: { rateLimits: { maxRepliesPerHour } },
          isActive: true,
        }),
      },
    } as never,
  );
}

describe('RateLimitService.reserveCapacity', () => {
  it('lets only one of two concurrent callers take the last slot', async () => {
    const service = createService(1);

    const verdicts = await Promise.all([
      service.reserveCapacity('bot-1', 'org-1'),
      service.reserveCapacity('bot-1', 'org-1'),
    ]);

    expect(verdicts.map((verdict) => verdict.allowed).sort()).toEqual([
      false,
      true,
    ]);
  });

  it('gives a released slot back', async () => {
    const service = createService(1);

    await service.reserveCapacity('bot-1', 'org-1');
    service.releaseCapacity('bot-1');

    await expect(
      service.reserveCapacity('bot-1', 'org-1'),
    ).resolves.toMatchObject({ allowed: true });
  });
});
