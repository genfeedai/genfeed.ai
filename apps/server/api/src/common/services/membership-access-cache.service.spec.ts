import { MembershipAccessCacheService } from '@api/common/services/membership-access-cache.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { RedisService } from '@libs/redis/redis.service';

class ExpiringPublisher {
  private readonly store = new Map<
    string,
    { expiresAt: number; value: string }
  >();

  async get(key: string): Promise<string | null> {
    const entry = this.store.get(key);
    return entry && entry.expiresAt > Date.now() ? entry.value : null;
  }

  async setex(key: string, ttl: number, value: string): Promise<void> {
    this.store.set(key, { expiresAt: Date.now() + ttl * 1000, value });
  }

  multi() {
    let counter = '';
    let ttl = 0;
    const chain = {
      exec: async () => {
        const next = Number((await this.get(counter)) ?? '0') + 1;
        await this.setex(counter, ttl, String(next));
        return [];
      },
      expire: (_key: string, seconds: number) => {
        ttl = seconds;
        return chain;
      },
      incr: (key: string) => {
        counter = key;
        return chain;
      },
    };
    return chain;
  }
}

describe('MembershipAccessCacheService', () => {
  const ONE_DAY_MS = 24 * 60 * 60 * 1000;

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('never answers from an entry written before an earlier epoch expired', async () => {
    const publisher = new ExpiringPublisher();
    const cache = new MembershipAccessCacheService(
      { getPublisher: () => publisher } as unknown as RedisService,
      createMockLogger(),
    );
    const isMember = (answer: boolean) =>
      cache.isActiveMember('user-1', 'org-1', async () => answer);

    await cache.invalidateForUser('user-1');
    vi.advanceTimersByTime(ONE_DAY_MS - 1000);
    await isMember(true);
    vi.advanceTimersByTime(2000);
    await cache.invalidateForUser('user-1');

    await expect(isMember(false)).resolves.toBe(false);
  });
});
