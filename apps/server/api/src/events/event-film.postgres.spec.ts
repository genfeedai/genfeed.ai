import { randomUUID } from 'node:crypto';
import { EventCheckoutService } from '@api/events/event-checkout.service';
import { EventFilmCheckpointService } from '@api/events/event-film-checkpoint.service';
import { EventFilmFulfilmentService } from '@api/events/event-film-fulfilment.service';
import type { FilmOrder } from '@api/events/event-film-media.service';
import { EventFilmsService } from '@api/events/event-films.service';
import { EventFulfilmentService } from '@api/events/event-fulfilment.service';
import { EventOrderLinkService } from '@api/events/event-order-link.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { PrismaClient } from '@genfeedai/prisma';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;
if (connectionString) {
  const url = new URL(connectionString);
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    !/test/i.test(url.pathname)
  )
    throw new Error('Film proof needs a disposable local database');
}

describe.skipIf(!connectionString)('anonymous film orders', () => {
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
  });
  const db = prisma as unknown as PrismaService;
  const email = `film-${randomUUID()}@example.com`;
  const links = new EventOrderLinkService({
    get: () => 'event-test-secret',
  } as never);
  const files = {
    getPresignedDownloadUrlForObjectKey: async (key: string) =>
      `https://test.invalid/${key}`,
  };
  const service = new EventFilmsService(
    db,
    {} as never,
    links,
    files as never,
    { start: vi.fn() } as never,
  );
  const dto = {
    email,
    names: ['Lou'],
    locale: 'de',
    recipient: 'kids',
    filmType: 'kids',
    tier: 'classic',
    answers: ['toy'],
    descriptions: ['round glasses'],
  } as const;
  const preview = (address = email) =>
    service.preview({
      ...dto,
      email: address,
      names: [...dto.names],
      answers: [...dto.answers],
      descriptions: [...dto.descriptions],
    });
  afterAll(async () => {
    await prisma.eventOrder.deleteMany({
      where: { email: { endsWith: email } },
    });
    await prisma.$disconnect();
  });
  it('limits concurrent requests by email even across different IPs and requires an appearance', async () => {
    await expect(
      service.preview({
        ...dto,
        names: ['Joe'],
        answers: ['fun'],
        descriptions: [],
      }),
    ).rejects.toMatchObject({ status: 400 });
    const attempts = await Promise.allSettled(
      Array.from({ length: 5 }, () => preview()),
    );
    expect(attempts.filter((r) => r.status === 'fulfilled')).toHaveLength(3);
    expect(
      attempts
        .filter((r) => r.status === 'rejected')
        .map((r) => r.reason.status),
    ).toEqual([429, 429]);
  });
  it('resumes a submitted clip, retries a failure and reuses the result on replay', async () => {
    const { token } = await preview(`retry${email}`);
    const order = (await prisma.eventOrder.findFirstOrThrow({
      where: { tokenHash: links.hashToken(token) },
      include: { film: { include: { items: true } } },
    })) as FilmOrder;
    const step = {
      workflowKey: 'story-film-motion',
      runId: randomUUID(),
      nodeId: 'motion',
      position: 0,
      action: 'videoGen',
      input: {},
      values: {},
    };
    const row = await prisma.eventFilmItem.create({
      data: {
        kind: 'clip',
        orderId: order.id,
        position: 0,
        nodeId: step.nodeId,
        runId: step.runId,
        workflowKey: step.workflowKey,
        predictionId: 'in-flight',
      },
    });
    const checkpoint = new EventFilmCheckpointService(db);
    const result = await checkpoint.run(
      order,
      step,
      'clip',
      async (item, onSubmitted) => {
        if (item.predictionId === 'in-flight')
          throw new Error('provider failed');
        expect(item.attempts).toBe(1);
        expect(item.predictionId).toBeNull();
        await onSubmitted('second');
        return { costCents: 47, storageKey: 'videos/complete' };
      },
    );
    expect(result).toMatchObject({
      id: row.id,
      predictionId: 'second',
      costCents: 47,
    });
    const replay = await new EventFilmCheckpointService(db).run(
      order,
      step,
      'clip',
      async () => {
        throw new Error('already complete');
      },
    );
    expect(replay.storageKey).toBe('videos/complete');
    expect(
      (await prisma.eventOrder.findUniqueOrThrow({ where: { id: order.id } }))
        .costCents,
    ).toBe(47);
  });
  it('auto-approves a paid review only after its deadline and blocks edits afterward', async () => {
    const { token } = await preview(`approval${email}`);
    const order = await prisma.eventOrder.findFirstOrThrow({
      where: { tokenHash: links.hashToken(token) },
    });
    const worker = new EventFilmFulfilmentService(
      db,
      {} as never,
      {} as never,
      files as never,
      {} as never,
    );
    const due = new Date(Date.now() - 1000);
    await prisma.eventOrder.update({
      where: { id: order.id },
      data: {
        paidAt: due,
        status: 'generating',
        film: { update: { phase: 'review', reviewUntil: due, nextRunAt: due } },
      },
    });
    await Promise.all([worker.advance(order.id), worker.advance(order.id)]);
    const film = await prisma.eventFilm.findUniqueOrThrow({
      where: { orderId: order.id },
    });
    expect(film.phase).toBe('render');
    expect(film.approvedAt?.getTime()).toBeGreaterThan(due.getTime());
    await expect(
      service.review(links.tokenFor(order.id), { lines: ['late'] }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('fulfils only the Stripe-confirmed SKU once and disables the film page after a refund', async () => {
    const { token } = await preview(`payment${email}`);
    const order = await prisma.eventOrder.findFirstOrThrow({
      where: { tokenHash: links.hashToken(token) },
    });
    await prisma.eventFilm.update({
      where: { orderId: order.id },
      data: { phase: 'preview' },
    });
    const id = randomUUID();
    const create = vi.fn(async (_params: unknown) => ({
      id,
      url: 'https://checkout.test',
    }));
    const stripe = {
      stripe: {
        products: { retrieve: vi.fn() },
        customers: { search: async () => ({ data: [{ id: 'buyer' }] }) },
        checkout: { sessions: { create } },
      },
    };
    const log = { log: vi.fn(), error: vi.fn(), warn: vi.fn() } as never;
    const checkout = new EventCheckoutService(
      db,
      stripe as never,
      { get: () => 'sk_test_local' } as never,
      links,
      {} as never,
      log,
    );
    await checkout.filmCheckout(
      token,
      { tier: 'keepsake', addons: ['book'] },
      { granted: true },
    );
    expect(create.mock.calls[0][0]).toMatchObject({
      line_items: [
        { price_data: { unit_amount: 5990, currency: 'eur' } },
        { price_data: { unit_amount: 1490, currency: 'eur' } },
      ],
    });
    const row = await prisma.eventOrderCheckout.findUniqueOrThrow({
      where: { stripeSessionId: id },
    });
    const payment_intent = randomUUID();
    const session = {
      id,
      payment_status: 'paid',
      payment_intent,
      currency: 'eur',
      amount_total: 7480,
      metadata: { orderId: order.id, checkoutId: row.id },
    };
    const purchases: unknown[] = [];
    const worker = new EventFulfilmentService(
      db,
      files as never,
      {} as never,
      {} as never,
      {} as never,
      { capture: vi.fn() } as never,
      log,
      {
        enqueue: async (job: unknown) => {
          purchases.push(job);
        },
      } as never,
    );
    await worker.handleCheckoutCompleted({
      ...session,
      payment_status: 'unpaid',
    } as never);
    expect((await service.view(token)).paid).toBe(false);
    expect(purchases).toEqual([]);
    await worker.handleCheckoutCompleted(session as never);
    await worker.handleCheckoutCompleted(session as never);
    expect(purchases).toEqual([
      { checkoutId: row.id, orderId: order.id, amountCents: 7480 },
    ]);
    expect(await service.view(token)).toMatchObject({
      paid: true,
      amountCents: 7480,
      tier: 'keepsake',
      addons: ['book'],
      phase: 'script',
    });
    await worker.revokeFilm({ payment_intent, refunded: true } as never);
    await expect(service.view(token)).rejects.toMatchObject({ status: 404 });
  });
});
