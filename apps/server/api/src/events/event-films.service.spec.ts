import { EventFilmsService } from '@api/events/event-films.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

interface StoredOrder {
  createdAt: Date;
  email: string;
  film: boolean;
  paidAt: Date | null;
  sourceKey: string;
  tokenHash: string;
}

interface CountWhere {
  createdAt: { gt: Date };
  email?: string;
  paidAt?: null;
}

// The database spec covers the lock; this covers which orders count and who is refused.
describe('free film preview cap', () => {
  let orders: StoredOrder[];
  const start = vi.fn();
  const order = (over: Partial<StoredOrder> = {}): StoredOrder => ({
    createdAt: new Date(),
    email: 'seed@test.invalid',
    film: true,
    paidAt: null,
    sourceKey: '',
    tokenHash: '',
    ...over,
  });
  const eventOrder = {
    count: async ({ where }: { where: CountWhere }) =>
      orders.filter(
        (row) =>
          row.film &&
          row.createdAt > where.createdAt.gt &&
          (where.email === undefined || row.email === where.email) &&
          (where.paidAt === undefined || row.paidAt === null),
      ).length,
    create: async ({ data }: { data: { email: string; tokenHash: string } }) =>
      orders.push(order({ email: data.email, tokenHash: data.tokenHash })),
    findFirst: async ({ where }: { where: { tokenHash: string } }) =>
      orders.find(
        (row) => row.tokenHash === where.tokenHash && row.paidAt && !row.film,
      ) ?? null,
  };
  const tx = {
    $queryRaw: async () => [],
    eventFilm: { findFirst: async () => null },
    eventOrder,
  };
  const service = new EventFilmsService(
    {
      $transaction: (run: (client: typeof tx) => Promise<void>) => run(tx),
      eventOrder,
    } as never,
    {} as never,
    {
      hashToken: (token: string) => token,
      tokenFor: (id: string) => id,
      tokenHashFor: (id: string) => id,
    } as never,
    {} as never,
    { start } as never,
    { error: vi.fn() } as never,
  );
  const preview = (over: object) =>
    service.preview({
      answers: ['Lou learned to ride a bike this summer.'],
      descriptions: ['A child with curly brown hair'],
      filmType: 'kids',
      locale: 'en',
      names: ['Lou'],
      pets: [],
      recipient: 'kids',
      slug: 'christmas',
      tier: 'classic',
      ...over,
    } as never);
  /** New visitors ask, one address each, until one is refused. */
  const acceptedUntilRefused = async () => {
    for (let accepted = 0; accepted < 300; accepted += 1) {
      try {
        await preview({ email: `visitor${accepted}@test.invalid` });
      } catch (error) {
        expect(error).toMatchObject({ status: 429 });
        return accepted;
      }
    }
    return Number.POSITIVE_INFINITY;
  };

  beforeEach(() => {
    orders = [];
    start.mockClear();
  });

  it('refuses the 101st free preview of the day and generates nothing for it', async () => {
    expect(await acceptedUntilRefused()).toBe(100);
    expect(orders).toHaveLength(100);
    expect(start).toHaveBeenCalledTimes(100);
  });

  it('does not count paid orders or previews older than a day', async () => {
    orders = [
      ...Array.from({ length: 50 }, () => order({ paidAt: new Date() })),
      ...Array.from({ length: 50 }, () =>
        order({ createdAt: new Date(Date.now() - 90_000_000) }),
      ),
    ];
    expect(await acceptedUntilRefused()).toBe(100);
  });

  it('still serves a paid photo buyer once the cap is reached', async () => {
    await acceptedUntilRefused();
    orders.push(
      order({
        email: 'buyer@test.invalid',
        film: false,
        paidAt: new Date(),
        sourceKey: 'images/paid',
        tokenHash: 'photo-order',
      }),
    );
    await expect(
      preview({ descriptions: undefined, photoOrderToken: 'photo-order' }),
    ).resolves.toHaveProperty('token');
  });
});
