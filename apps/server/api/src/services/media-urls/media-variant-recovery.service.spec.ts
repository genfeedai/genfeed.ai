import {
  MEDIA_RECOVERY_BATCH_SIZE,
  MEDIA_RECOVERY_EXHAUSTED_FAILURE_CODE,
  MEDIA_VARIANT_MAX_RECOVERY_ATTEMPTS,
  MEDIA_VARIANT_RETRY_BASE_MS,
  MEDIA_VARIANT_STALE_PENDING_MS,
} from '@api/services/media-urls/media-recovery.constants';
import { createVariantWorld } from '@api/services/media-urls/media-variant.world.testing';
import { MediaVariantRecoveryService } from '@api/services/media-urls/media-variant-recovery.service';
import type { Row } from '@api/shared/testing/in-memory-tables';
import { createMockLogger } from '@libs/logger/logger.mock';
import * as Sentry from '@sentry/nestjs';

vi.unmock('@genfeedai/prisma');
vi.mock('@sentry/nestjs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sentry/nestjs')>()),
  captureException: vi.fn(),
  captureMessage: vi.fn(),
}));

const NOW = new Date('2026-10-23T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const LOST = { updatedAt: ago(MEDIA_VARIANT_STALE_PENDING_MS + 1) };
/** A failed copy whose wait before the next attempt is over. */
const due = (attemptCount: number): Row => ({
  attemptCount,
  failureCode: 'PREPARATION_FAILED',
  state: 'FAILED',
  updatedAt: ago(MEDIA_VARIANT_RETRY_BASE_MS * 2 ** attemptCount),
});
const NOTHING = { exhausted: 0, requeued: 0, retried: 0 };

function createWorld() {
  const world = createVariantWorld();
  const service = new MediaVariantRecoveryService(
    world.prisma,
    world.preparation,
    createMockLogger(),
  );
  return {
    ...world,
    queued: () => world.queue.jobs.map(({ id }) => id),
    recover: () => service.recover(NOW),
  };
}

describe('MediaVariantRecoveryService', () => {
  beforeEach(() => {
    vi.stubEnv('GENFEED_CLOUD', 'true');
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('leaves everything alone while public copies are switched off', async () => {
    const world = createWorld();
    world.flags.isAuthorizedMediaDeliveryEnabled = false;
    const lost = world.addVariant('lost', LOST);
    const before = structuredClone(lost);

    await expect(world.recover()).resolves.toEqual(NOTHING);

    expect(lost).toEqual(before);
    expect(world.queued()).toEqual([]);
  });

  it('queues a copy again whose job was lost', async () => {
    const world = createWorld();
    const lost = world.addVariant('lost', { ...LOST, purpose: 'public-og' });

    await expect(world.recover()).resolves.toEqual({ ...NOTHING, requeued: 1 });

    expect(lost).toMatchObject({ attemptCount: 1, state: 'PENDING' });
    expect(world.queue.jobs).toEqual([
      {
        data: {
          ingredientId: 'media-of-lost',
          organizationId: 'org-1',
          purpose: 'public-og',
          sourceIdentity: 'source-of-lost',
        },
        id: 'media-delivery-lost',
      },
    ]);
  });

  it.each<[string, Row]>([
    [
      'may still be running',
      { updatedAt: ago(MEDIA_VARIANT_STALE_PENDING_MS) },
    ],
    ['is ready', { ...LOST, state: 'READY' }],
    ['is not supported', { ...LOST, state: 'UNSUPPORTED' }],
    ['is deleted', { ...LOST, isDeleted: true }],
    ['is never made', { ...LOST, purpose: 'public-social' }],
    ['failed but is deleted', { ...due(0), isDeleted: true }],
    ['failed but is never made', { ...due(0), purpose: 'public-social' }],
  ])('leaves a copy alone that %s', async (_case, values) => {
    const world = createWorld();
    const variant = world.addVariant('variant', values);
    const before = structuredClone(variant);

    await expect(world.recover()).resolves.toEqual(NOTHING);

    expect(variant).toEqual(before);
    expect(world.queued()).toEqual([]);
  });

  it.each([0, 1, 4])(
    'tries a copy that failed %i times again, after twice the wait each time',
    async (attemptCount) => {
      const world = createWorld();
      const failed = world.addVariant('failed', due(attemptCount));
      const early = world.addVariant('early', {
        ...due(attemptCount),
        updatedAt: ago(MEDIA_VARIANT_RETRY_BASE_MS * 2 ** attemptCount - 1),
      });

      await expect(world.recover()).resolves.toEqual({
        ...NOTHING,
        retried: 1,
      });

      expect(world.queued()).toEqual(['media-delivery-failed']);
      expect(failed).toMatchObject({
        attemptCount: attemptCount + 1,
        failureCode: null,
        state: 'PENDING',
      });
      expect(early).toMatchObject({ attemptCount, state: 'FAILED' });
    },
  );

  it('gives up after the last attempt and reports that once', async () => {
    const world = createWorld();
    const last = { attemptCount: MEDIA_VARIANT_MAX_RECOVERY_ATTEMPTS };
    const failed = { ...last, failureCode: null, state: 'FAILED' };
    const waited = { updatedAt: ago(MEDIA_VARIANT_RETRY_BASE_MS + 1) };
    const lost = world.addVariant('lost', { ...LOST, ...last });
    const refused = [
      world.addVariant('refused', { ...failed, ...waited }),
      world.addVariant('refused-why', {
        ...failed,
        ...waited,
        failureCode: 'PREPARATION_FAILED',
      }),
    ];
    const kept = [
      world.addVariant('running', {
        ...last,
        updatedAt: ago(MEDIA_VARIANT_STALE_PENDING_MS),
      }),
      world.addVariant('just-failed', {
        ...failed,
        updatedAt: ago(MEDIA_VARIANT_RETRY_BASE_MS),
      }),
      world.addVariant('ready', { ...last, ...LOST, state: 'READY' }),
      world.addVariant('deleted', { ...last, ...LOST, isDeleted: true }),
    ];
    const before = structuredClone(kept);

    await expect(world.recover()).resolves.toEqual({
      ...NOTHING,
      exhausted: 3,
    });

    for (const variant of [lost, ...refused])
      expect(variant).toMatchObject({
        failureCode: MEDIA_RECOVERY_EXHAUSTED_FAILURE_CODE,
        state: 'FAILED',
      });
    expect(kept).toEqual(before);
    expect(world.queued()).toEqual([]);

    const [refusedRow] = refused;
    refusedRow.updatedAt = ago(MEDIA_VARIANT_RETRY_BASE_MS * 100);
    await expect(world.recover()).resolves.toEqual(NOTHING);
    expect(vi.mocked(Sentry.captureMessage).mock.calls).toEqual([
      [
        'Media delivery recovery gave up on variants',
        expect.objectContaining({ extra: { exhausted: 3 } }),
      ],
    ]);
  });

  it('does not try a copy again that it gave up on', async () => {
    const world = createWorld();
    world.addVariant('given-up', {
      ...due(1),
      failureCode: MEDIA_RECOVERY_EXHAUSTED_FAILURE_CODE,
    });

    await expect(world.recover()).resolves.toEqual(NOTHING);
    expect(world.queued()).toEqual([]);
  });

  it('takes the oldest first, and never too many at once', async () => {
    const world = createWorld();
    const ids = Array.from({ length: MEDIA_RECOVERY_BATCH_SIZE + 1 }, (_, i) =>
      String(i),
    );
    for (const id of ids)
      world.addVariant(`lost-${id}`, {
        updatedAt: ago(MEDIA_VARIANT_STALE_PENDING_MS * 2 + Number(id)),
      });
    for (const id of ids)
      world.addVariant(`failed-${id}`, {
        ...due(0),
        updatedAt: ago(MEDIA_VARIANT_RETRY_BASE_MS + Number(id)),
      });

    await expect(world.recover()).resolves.toEqual({
      ...NOTHING,
      requeued: MEDIA_RECOVERY_BATCH_SIZE,
      retried: MEDIA_RECOVERY_BATCH_SIZE,
    });

    expect(world.queued()).not.toContain('media-delivery-lost-0');
    expect(world.queued()).not.toContain('media-delivery-failed-0');
    expect(world.queued()[0]).toBe(
      `media-delivery-lost-${MEDIA_RECOVERY_BATCH_SIZE}`,
    );
  });

  it('leaves a copy to another sweep that took it first', async () => {
    const world = createWorld();
    world.addVariant('first', {
      updatedAt: ago(MEDIA_VARIANT_STALE_PENDING_MS * 2),
    });
    const second = world.addVariant('second', LOST);
    // The other sweep takes the second one while this one queues the first.
    world.queue.onAdd = () => {
      second.attemptCount = 1;
    };

    await expect(world.recover()).resolves.toEqual({ ...NOTHING, requeued: 1 });

    expect(world.queued()).toEqual(['media-delivery-first']);
    expect(second.attemptCount).toBe(1);
  });

  it('goes on with the others when the queue refuses one', async () => {
    const world = createWorld();
    const refusal = new Error('Queue is down');
    world.addVariant('refused', {
      updatedAt: ago(MEDIA_VARIANT_STALE_PENDING_MS * 2),
    });
    world.addVariant('lost', LOST);
    world.queue.onAdd = ({ id }) => {
      if (id === 'media-delivery-refused') throw refusal;
    };

    await expect(world.recover()).resolves.toEqual({ ...NOTHING, requeued: 1 });

    expect(world.queued()).toEqual(['media-delivery-lost']);
    expect(Sentry.captureException).toHaveBeenCalledExactlyOnceWith(refusal, {
      tags: { area: 'media-delivery-recovery', variantId: 'refused' },
    });
  });
});
