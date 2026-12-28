import {
  BRAND,
  MEMBER,
  NOW,
  ORG,
  SISTER_ORG,
} from '@api/collections/credits/services/credits.world.testing';
import type { GenerationBillingRequest } from '@api/collections/credits/services/generation-billing.service';
import {
  createGenerationBillingWorld,
  type GenerationBillingWorld,
} from '@api/collections/credits/services/generation-billing.world.testing';
import { avatarEngineSnapshot } from '@api/helpers/utils/credits/avatar-duration-quote.fixture';
import { billableProfile } from '@api/helpers/utils/credits/model-billable-quote.fixture';
import type { Row } from '@api/shared/testing/in-memory-tables';
import {
  ActivitySource,
  CreditReservationStatus,
  CreditTransactionCategory,
  IngredientCategory,
  IngredientStatus,
} from '@genfeedai/contracts';
import type {
  ModelBillablePricingProfile,
  ModelBillableQuoteRequest,
} from '@genfeedai/contracts/interfaces';
import { quoteModelBillablePricing } from '@genfeedai/pricing';

const edition = vi.hoisted(() => ({ isMetered: true }));

vi.mock('@genfeedai/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/config')>()),
  usesMeteredCredits: () => edition.isMetered,
}));

const { EXPIRED, RELEASED, RESERVED, SETTLED } = CreditReservationStatus;
const { BYOK_USAGE, DEDUCT } = CreditTransactionCategory;
const { ARCHIVED, FAILED, GENERATED, PROCESSING, REJECTED, VALIDATED } =
  IngredientStatus;
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const ago = (milliseconds: number) => new Date(NOW.getTime() - milliseconds);
const OUTDATED = { expiresAt: ago(1) };
const LATE_CHARGE = 'media-generation-late-settle:hold-video';
const TOP_UP = 'media-generation-duration-topup:hold-video';

const priceOf = (
  profile: Partial<ModelBillablePricingProfile>,
  quantities: Partial<ModelBillableQuoteRequest> = {},
) => {
  const priced = quoteModelBillablePricing(
    billableProfile(profile),
    {
      modelKey: profile.key ?? 'test/model',
      outputs: 2,
      provider: profile.provider ?? 'replicate',
      requests: 2,
      ...quantities,
    },
    1,
    NOW.toISOString(),
  );
  if (priced.status !== 'priced') throw new Error(priced.reason);
  return priced.snapshot;
};
/** Two images at 3 credits each, paid from one hold. */
const twoImages = () => priceOf({ cost: 3 });

describe('GenerationBillingService', () => {
  let world: GenerationBillingWorld;

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    edition.isMetered = true;
    world = createGenerationBillingWorld();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  type Config = NonNullable<GenerationBillingRequest['creditsConfig']>;
  const holds = () => world.rows('creditReservation');
  const hold = (id: string) =>
    holds().find((row) => row.id === id) as Row & { metadata: Row };
  const output = (id = 'video') =>
    world.rows('ingredient').find((row) => row.id === id) as Row;
  const ledger = () => world.rows('creditTransaction');
  const untouched = { balance: 100, heldAmount: 0 };
  const settle = (completion?: { durationSeconds?: number }) =>
    world.billing.settleOutput('video', ORG, completion);
  const release = (reason?: 'release' | 'expiry') =>
    world.billing.releaseOutput('video', ORG, reason);
  const details = (message: string) =>
    world.logged.find(([text]) => text === message)?.at(-1);

  /** A request that pays with the hold `pool`. */
  const request = (config: Partial<Config> = {}): GenerationBillingRequest => ({
    creditsConfig: {
      amount: 8,
      description: 'Avatar video',
      reservationId: 'pool',
      settlement: 'completion',
      ...config,
    },
    user: { brandId: BRAND, id: MEMBER, organizationId: ORG, userId: MEMBER },
  });
  const seedPool = (columns: Row = {}) =>
    world.seedOutputHold('request', {
      amount: 8,
      id: 'pool',
      metadata: null,
      workloadId: null,
      workloadType: 'generation',
      ...columns,
    });
  const seedGroup = (metadata: Row = {}, columns: Row = {}) =>
    seedPool({
      amount: 6,
      metadata: { modelQuote: twoImages(), ...metadata },
      workloadType: 'media-generation-group',
      ...columns,
    });
  const inGroup = (outputIndex: number) => ({
    generationBilling: {
      kind: 'quote-group',
      outputIndex,
      reservationId: 'pool',
    },
  });
  const usage = (columns: Row = {}) => ({
    amount: 4,
    description: 'Avatar video',
    expiresAt: new Date(NOW.getTime() + HOUR).toISOString(),
    kind: 'byok',
    source: ActivitySource.VIDEO_GENERATION,
    state: 'pending',
    userId: MEMBER,
    ...columns,
  });
  const billedAs = () => output().generationBilling as Row;

  describe('a hold for work without a request', () => {
    const start = (input: Row = {}) =>
      world.billing.holdForService({
        credits: 8,
        description: 'Avatar video',
        organizationId: ORG,
        source: ActivitySource.VIDEO_GENERATION,
        userId: MEMBER,
        ...input,
      });

    it('pays for outputs like the hold of a request', async () => {
      const pays = await start({ brandId: BRAND });

      const [pool] = holds();
      expect(pool).toMatchObject({
        actorUserId: MEMBER,
        amount: 8,
        brandId: BRAND,
        description: 'Avatar video',
        expiresAt: new Date(NOW.getTime() + 2 * HOUR),
        source: ActivitySource.VIDEO_GENERATION,
        workloadType: 'generation',
      });
      expect(pays).toEqual({
        creditsConfig: {
          amount: 8,
          description: 'Avatar video',
          reservationId: pool.id,
          settlement: 'completion',
          source: ActivitySource.VIDEO_GENERATION,
        },
        user: {
          brandId: BRAND,
          id: MEMBER,
          organizationId: ORG,
          userId: MEMBER,
        },
      });
      expect(world.billing.hasPool(pays)).toBe(true);
      expect(world.wallet.heldAmount).toBe(8);
    });

    it('is a new one each time, also without a brand', async () => {
      expect((await start()).user?.brandId).toBe('');
      await start();

      expect(holds()).toHaveLength(2);
      expect(holds()[0].brandId).toBeUndefined();
    });

    it('is refused when the wallet cannot pay', async () => {
      await expect(start({ credits: 101 })).rejects.toThrow(
        'Insufficient organization credits',
      );
      expect(world.wallet).toMatchObject(untouched);
    });
  });

  it.each<[boolean, string, Partial<Config>]>([
    [true, 'it has a paid hold', {}],
    [false, 'it is charged with the response', { settlement: undefined }],
    [false, 'the customer uses an own key', { isByokBypass: true }],
    [false, 'it costs nothing', { amount: 0 }],
    [false, 'its price is unknown', { amount: undefined }],
    [false, 'it has no hold', { reservationId: undefined }],
  ])(
    'says %s to paying outputs from a request when %s',
    (expected, _name, config) => {
      expect(world.billing.hasPool(request(config))).toBe(expected);
    },
  );

  it('pays no output from a request without billing', () => {
    expect(world.billing.hasPool({})).toBe(false);
  });

  describe('an accepted output', () => {
    const accept = (
      pays: GenerationBillingRequest,
      input: Partial<
        Parameters<GenerationBillingWorld['billing']['bindOutput']>[1]
      > = {},
    ) =>
      world.billing.bindOutput(pays, {
        credits: 4,
        ingredientId: 'video',
        ...input,
      });

    it('gets its share of the request hold', async () => {
      seedPool();
      const pays = request();

      await accept(pays, {
        metadata: { assetId: 'forged', quote: { seconds: 3 } },
        submissionIntentProvider: 'heygen',
      });

      expect(holds()).toMatchObject([
        { amount: 4, id: 'pool', status: RESERVED },
        {
          amount: 4,
          expiresAt: new Date(NOW.getTime() + 2 * HOUR),
          metadata: {
            assetId: 'video',
            quote: { seconds: 3 },
            submissionIntent: { provider: 'heygen', version: 1 },
          },
          workloadId: 'video',
          workloadType: 'media-generation',
        },
      ]);
      expect(world.wallet.heldAmount).toBe(8);
      expect(pays.creditsConfig?.boundOutputCount).toBe(1);

      await accept(pays, { ingredientId: 'video-2' });
      expect(pays.creditsConfig?.boundOutputCount).toBe(2);
      expect(holds()[2].metadata).toEqual({ assetId: 'video-2' });
    });

    it.each<[string, GenerationBillingRequest]>([
      ['is charged with the response', request({ settlement: undefined })],
      ['has no hold', request({ reservationId: undefined })],
      ['names no organization', { ...request(), user: undefined }],
    ])('leaves the hold whole when the request %s', async (_name, pays) => {
      seedPool();

      await accept(pays);

      expect(holds()).toMatchObject([{ amount: 8 }]);
      expect(pays.creditsConfig?.boundOutputCount).toBeUndefined();
    });

    it('joins the hold of its quote', async () => {
      seedGroup();
      world.seedOutput('video');
      world.seedOutput('video-2');
      const pays = request({ modelQuote: twoImages() });

      await accept(pays);
      await accept(pays, { ingredientId: 'video-2' });

      expect(billedAs()).toEqual(inGroup(0).generationBilling);
      expect(holds()).toMatchObject([
        { amount: 6, metadata: { boundOutputIds: ['video', 'video-2'] } },
      ]);
      expect(pays.creditsConfig?.boundOutputCount).toBe(2);
    });

    it.each<[string, Partial<Config>]>([
      ['is charged with the response', { settlement: undefined }],
      ['costs nothing', { amount: 0 }],
    ])(
      'leaves the hold of the quote whole when the request %s',
      async (_name, config) => {
        seedGroup();
        world.seedOutput('video');

        await accept(request({ modelQuote: twoImages(), ...config }));

        expect(billedAs()).toBeNull();
        expect(holds()).toHaveLength(1);
        expect(hold('pool').metadata.boundOutputIds).toBeUndefined();
      },
    );

    it('needs no hold on a self-hosted install', async () => {
      edition.isMetered = false;
      const pays = request({ modelQuote: twoImages() });

      await accept(pays);

      expect(holds()).toEqual([]);
      expect(pays.creditsConfig?.boundOutputCount).toBeUndefined();
    });

    describe('made with the customer’s own key', () => {
      const own = (config: Partial<Config> = {}) =>
        request({
          isByokBypass: true,
          reservationId: undefined,
          source: ActivitySource.VIDEO_GENERATION,
          ...config,
        });

      it('notes what it would have cost and holds nothing', async () => {
        world.seedOutput('video');
        const pays = own({ modelQuote: twoImages() });

        await accept(pays, { submissionIntentProvider: 'heygen' });

        expect(billedAs()).toEqual(
          usage({
            expiresAt: new Date(NOW.getTime() + 2 * HOUR).toISOString(),
            submissionIntentProvider: 'heygen',
          }),
        );
        expect(pays.creditsConfig?.boundOutputCount).toBe(1);
        expect(holds()).toEqual([]);
        expect(world.wallet).toMatchObject(untouched);
      });

      it('keeps the first note when it is accepted again', async () => {
        world.seedOutput('video');
        await accept(own());
        const first = { ...billedAs() };

        await accept(own(), { credits: 9 });

        expect(billedAs()).toEqual(first);
      });

      it('refuses another price when the provider quotes each job', async () => {
        world.seedOutput('video');
        const crun = { submissionIntentProvider: 'crun' };
        await accept(own(), crun);

        await accept(own(), crun);
        await expect(accept(own(), { ...crun, credits: 9 })).rejects.toThrow(
          'BYOK output linkage failed',
        );
      });

      it.each<[string, Row]>([
        ['is of another organization', { organizationId: SISTER_ORG }],
        ['was deleted', { isDeleted: true }],
        ['is paid by a hold', inGroup(0)],
      ])('refuses an output that %s', async (_name, columns) => {
        const before = structuredClone(world.seedOutput('video', columns));

        await expect(accept(own())).rejects.toThrow(
          'BYOK output linkage failed',
        );

        expect(output()).toEqual(before);
      });

      it('needs to know who uses the key', async () => {
        world.seedOutput('video');
        const user = { brandId: '', id: '', organizationId: ORG, userId: '' };

        await expect(accept({ ...own(), user })).rejects.toThrow(
          'BYOK usage identity is required',
        );
      });
    });
  });

  describe('the rest of a request hold', () => {
    it('is given back', async () => {
      seedPool();

      await world.billing.releasePool(request());

      expect(hold('pool').status).toBe(RELEASED);
      expect(world.wallet).toMatchObject(untouched);
    });

    it('stays open while a service still adds outputs', () => {
      const pays = request();
      const free = request({ reservationId: undefined });

      world.billing.deferPoolRelease(pays);
      world.billing.deferPoolRelease(free);

      expect(pays.creditsConfig).toMatchObject({
        amount: 8,
        isPoolReleaseDeferred: true,
      });
      expect(free.creditsConfig?.isPoolReleaseDeferred).toBeUndefined();
    });

    it('is given back when nothing of its quote was made', async () => {
      seedGroup();

      await world.billing.releasePool(request({ modelQuote: twoImages() }));

      expect(hold('pool')).toMatchObject({
        metadata: { dispatchClosed: true },
        status: RELEASED,
      });
      expect(world.wallet).toMatchObject(untouched);
    });

    it('is kept while an output of its quote is still made', async () => {
      seedGroup({ boundOutputIds: ['video'] });

      await world.billing.releasePool(request({ modelQuote: twoImages() }));

      expect(hold('pool')).toMatchObject({
        metadata: { dispatchClosed: true },
        status: RESERVED,
      });
    });

    it('stops no response when it cannot be given back', async () => {
      await world.billing.releasePool(request());
      expect(world.errors).toContain('Generation pool release failed');

      const problems = world.problems.length;
      await world.billing.releasePool({ ...request(), user: undefined });
      await world.billing.releasePool(request({ reservationId: undefined }));
      expect(world.problems).toHaveLength(problems);
    });
  });

  it('remembers the provider job of an output without a charge', async () => {
    await world.billing.rememberAcceptedOutput({
      externalId: 'job-1',
      ingredientId: 'video',
      organizationId: ORG,
      userId: MEMBER,
    });

    expect(world.jobs).toMatchObject([
      {
        acceptedGeneration: { externalId: 'job-1', ingredientId: 'video' },
        amount: 0,
        idempotencyKey: 'media-generation-attach:video',
        organizationId: ORG,
        type: 'deduct-credits',
        userId: MEMBER,
      },
    ]);
  });

  it('keeps the size and length the provider reports with the quote', async () => {
    const modelQuote = priceOf(
      {
        key: 'fal/video',
        provider: 'fal',
        rateVersion: 'rate-1',
        reviewedPricing: {
          currency: 'USD',
          rates: [
            {
              component: 'output',
              unit: 'video-token',
              unitPriceUsd: 0.0000214,
              when: {},
            },
          ],
          reviewStatus: 'approved',
          sourceUrl: 'https://example.com/prices',
          verifiedAt: NOW.toISOString(),
          version: 'rate-1',
        },
      },
      {
        duration: 5,
        framesPerSecond: 24,
        height: 720,
        outputs: 1,
        requests: 1,
        width: 1280,
      },
    );
    seedGroup({ boundOutputIds: ['video'], modelQuote });
    world.seedOutput(
      'video',
      { ...inGroup(0), category: IngredientCategory.VIDEO },
      { externalId: 'job-1', externalProvider: 'fal' },
    );

    await world.billing.recordProviderCompletion({
      externalId: 'job-1',
      ingredientId: 'video',
      modelKey: 'fal/video',
      organizationId: ORG,
      provider: 'fal',
      quantities: { duration: 3, height: 720, width: 1280 },
    });

    expect(hold('pool').metadata.providerCompletions).toMatchObject([
      { duration: 3, height: 720, ingredientId: 'video', width: 1280 },
    ]);
    expect(world.jobs).toEqual([]);
    expect(hold('pool').status).toBe(RESERVED);
  });

  describe('a finished output', () => {
    it('is charged what was held for it', async () => {
      world.seedOutputHold('video', {
        brandId: BRAND,
        metadata: { assetId: 'video', margin: 3 },
      });

      expect(await settle()).toBe('queued');

      expect(world.jobs).toEqual([
        {
          amount: 4,
          brandId: BRAND,
          description: 'Avatar video',
          idempotencyKey: 'media-generation-settle:hold-video',
          jobId: `credit-deduct-${ORG}-media-generation-settle-hold-video`,
          metadata: { assetId: 'video', margin: 3 },
          name: 'deduct-credits',
          organizationId: ORG,
          reservationId: 'hold-video',
          source: ActivitySource.VIDEO_GENERATION,
          type: 'deduct-credits',
          userId: MEMBER,
        },
      ]);
    });

    it('is charged once when the provider reports it twice', async () => {
      world.seedOutputHold('video');

      await settle();
      await settle();

      expect(world.jobs).toHaveLength(1);
    });

    it('is not charged again', async () => {
      world.seedOutputHold('video', { settledAmount: 4, status: SETTLED });

      expect(await settle()).toBe('already-settled');
      expect(world.jobs).toEqual([]);
    });

    it.each<[string, Row | null]>([
      ['has no hold', null],
      ['has a hold in another organization', { organizationId: SISTER_ORG }],
      ['has another kind of hold', { workloadType: 'tool' }],
    ])('is not charged when it %s', async (_name, columns) => {
      if (columns) world.seedOutputHold('video', columns);
      world.seedOutput('video');

      expect(await settle()).toBe('no-hold');
      expect(world.jobs).toEqual([]);
    });

    it('is left to a person when the hold names nobody to charge', async () => {
      world.seedOutputHold('video', { actorUserId: null });

      expect(await settle()).toBe('hold-ended');

      expect(world.jobs).toEqual([]);
      expect(world.errors).toEqual([
        'Generation completed on a credit hold with no actor; reconcile the missing charge',
      ]);
    });

    it('is charged from the hold of its quote', async () => {
      seedGroup({
        boundOutputIds: ['video', 'video-2'],
        completedArtifacts: [
          {
            completedAt: NOW.toISOString(),
            ingredientId: 'video',
            s3Key: 'video.mp4',
          },
        ],
        dispatchClosed: true,
        failedOutputIds: ['video-2'],
      });
      world.seedOutput('video', inGroup(0));

      expect(await settle()).toBe('group-handled');

      expect(hold('pool')).toMatchObject({ settledAmount: 3, status: SETTLED });
      expect(ledger()).toMatchObject([{ amount: 3, category: DEDUCT }]);
      expect(world.wallet).toMatchObject({ balance: 97, heldAmount: 0 });
      expect(world.jobs).toEqual([]);
    });

    it('tells the rest of the app, also when the charge fails', async () => {
      world.seedOutputHold('video');
      world.hooks.onQueue = () => {
        throw new Error('redis down');
      };

      await expect(settle()).rejects.toThrow('redis down');

      expect(world.receipts).toEqual(['video settled']);
      expect(world.outcomes).toEqual([
        { ingredientId: 'video', organizationId: ORG, outcome: 'settled' },
      ]);
    });

    it('is charged also when the rest of the app cannot be told', async () => {
      world.seedOutputHold('video');
      world.hooks.onOutcome = () => {
        throw new Error('listener broke');
      };

      expect(await settle()).toBe('queued');
      expect(world.problems).toEqual([
        'Failed to emit generation output terminal event',
      ]);
    });
  });

  describe('a video paid by the second', () => {
    /** 129 credits for 10 seconds. */
    const seedVideo = (columns: Row = {}, seconds?: number) => {
      world.seedOutput('video', {}, { duration: seconds });
      world.seedOutputHold('video', {
        amount: 129,
        brandId: BRAND,
        metadata: {
          assetId: 'video',
          avatarDurationQuote: {
            estimatedSeconds: 10,
            snapshot: avatarEngineSnapshot(
              'heygen/avatar-iv',
              'photo_avatar',
              10,
            ),
          },
        },
        ...columns,
      });
    };

    it.each([
      ['the provider reports', { durationSeconds: 5 }, 20],
      ['was stored when the provider reports none', {}, 5],
    ])(
      'is charged for the shorter length that %s',
      async (_name, completion, stored) => {
        seedVideo({}, stored);

        await settle(completion);

        expect(world.jobs).toMatchObject([
          { amount: 65, brandId: BRAND, reservationId: 'hold-video' },
        ]);
        expect(world.jobs[0].metadata).toEqual({
          assetId: 'video',
          durationSettlement: {
            actualCredits: 65,
            actualSeconds: 5,
            estimatedSeconds: 10,
            heldCredits: 129,
          },
        });
        expect(world.problems).toEqual([]);
      },
    );

    it('is charged the extra length on top of the hold', async () => {
      seedVideo();

      await settle({ durationSeconds: 20 });

      expect(world.jobs).toMatchObject([
        { amount: 129, reservationId: 'hold-video' },
        {
          amount: 128,
          brandId: BRAND,
          description: 'Avatar video (duration top-up)',
          idempotencyKey: TOP_UP,
          maxOverdraftCredits: 1_000_000,
          metadata: {
            assetId: 'video',
            durationTopUpOfReservationId: 'hold-video',
          },
          organizationId: ORG,
          source: ActivitySource.VIDEO_GENERATION,
          userId: MEMBER,
        },
      ]);
      expect(world.jobs[1]).not.toHaveProperty('reservationId');
    });

    it('is never charged more than twice its hold', async () => {
      seedVideo();

      await settle({ durationSeconds: 60 });

      expect(world.jobs).toMatchObject([
        {
          amount: 129,
          metadata: {
            durationSettlement: { actualCredits: 770, forgoneCredits: 512 },
          },
        },
        { amount: 129, idempotencyKey: TOP_UP },
      ]);
      expect(
        details(
          'Per-second generation ran past its per-render charge cap; excess not billed',
        ),
      ).toMatchObject({
        forgoneCredits: 512,
        maxChargeCredits: 258,
        reservationId: 'hold-video',
      });
    });

    it.each<[string, Row]>([
      ['another organization', { organizationId: SISTER_ORG }],
      ['nobody, as it was deleted', { isDeleted: true }],
    ])('does not take the length of a video of %s', async (_name, columns) => {
      seedVideo({}, 5);
      Object.assign(output(), columns);

      await settle();

      expect(world.jobs).toMatchObject([{ amount: 129 }]);
    });

    it('is charged its estimate when nobody knows the length', async () => {
      seedVideo();

      await settle();

      expect(world.jobs).toMatchObject([{ amount: 129 }]);
      expect(world.problems).toEqual([
        'Per-second generation settled at its admission estimate',
      ]);
    });

    describe('that finished after its hold ended', () => {
      const ended = { status: EXPIRED };

      it('is charged for its real length', async () => {
        seedVideo(ended, 5);

        expect(await settle()).toBe('late-queued');

        expect(world.jobs).toMatchObject([
          {
            amount: 65,
            idempotencyKey: LATE_CHARGE,
            metadata: {
              durationSettlement: { actualSeconds: 5, heldCredits: 129 },
              lateSettlementOfReservationId: 'hold-video',
            },
          },
        ]);
      });

      it('has the same limit and the same extra charge', async () => {
        seedVideo(ended, 5);

        await settle({ durationSeconds: 60 });

        expect(world.jobs).toMatchObject([
          { amount: 129, idempotencyKey: TOP_UP },
          { amount: 129, idempotencyKey: LATE_CHARGE },
        ]);
        expect(
          details(
            'Generation completed after its credit hold ended; charged late',
          ),
        ).toMatchObject({ amount: 258 });
      });

      it('gets no late charge before its extra charge is queued', async () => {
        seedVideo(ended);
        world.hooks.onQueue = ({ idempotencyKey }) => {
          if (idempotencyKey === TOP_UP) throw new Error('redis down');
        };

        await expect(settle({ durationSeconds: 60 })).rejects.toThrow(
          'redis down',
        );

        expect(world.jobs).toEqual([]);
      });
    });
  });

  describe('an output that finished after its hold ended', () => {
    it.each([
      [RELEASED, GENERATED],
      [EXPIRED, VALIDATED],
    ])('is charged once, from a hold that is %s', async (status, made) => {
      world.seedOutput('video', { status: made, userId: 'owner' });
      world.seedOutputHold('video', { brandId: BRAND, status });

      expect(await settle()).toBe('late-queued');
      expect(await settle()).toBe('late-queued');

      expect(world.jobs).toMatchObject([
        {
          amount: 4,
          brandId: BRAND,
          description: 'Avatar video',
          idempotencyKey: LATE_CHARGE,
          maxOverdraftCredits: 1_000_000,
          metadata: {
            assetId: 'video',
            lateSettlementOfReservationId: 'hold-video',
          },
          organizationId: ORG,
          referenceId: 'hold-video',
          referenceType: 'credit_reservation',
          source: ActivitySource.VIDEO_GENERATION,
          userId: MEMBER,
        },
      ]);
      expect(world.jobs[0]).not.toHaveProperty('reservationId');
      expect(world.errors).toContain(
        'Generation completed after its credit hold ended; charged late',
      );
    });

    it('is charged to its owner when the hold names nobody', async () => {
      world.seedOutput('video', { userId: 'owner' });
      world.seedOutputHold('video', { actorUserId: null, status: EXPIRED });

      await settle();

      expect(world.jobs).toMatchObject([{ userId: 'owner' }]);
    });

    it.each<[string, Row]>([
      ['failed', { status: FAILED }],
      ['is of another organization', { organizationId: SISTER_ORG }],
      ['was deleted', { isDeleted: true }],
      ['names nobody to charge', { userId: null }],
    ])('is not charged when it %s', async (_name, columns) => {
      world.seedOutput('video', columns);
      world.seedOutputHold('video', { actorUserId: null, status: EXPIRED });

      expect(await settle()).toBe('hold-ended');
      expect(world.jobs).toEqual([]);
    });
  });

  describe('a failed output', () => {
    it.each([
      [undefined, RELEASED, 'released'],
      ['release', RELEASED, 'released'],
      ['expiry', EXPIRED, 'expired'],
    ] as const)(
      'gives its credits back for the reason %s',
      async (reason, status, outcome) => {
        world.seedOutputHold('video');

        expect(await release(reason)).toBe('released');

        expect(hold('hold-video').status).toBe(status);
        expect(world.wallet).toMatchObject(untouched);
        expect(world.jobs).toEqual([]);
        expect(world.receipts).toEqual(['video released']);
        expect(world.outcomes).toEqual([
          { ingredientId: 'video', organizationId: ORG, outcome },
        ]);
      },
    );

    it.each([SETTLED, RELEASED])(
      'changes nothing when its hold is already %s',
      async (status) => {
        world.seedOutputHold('video', { status });
        seedPool();

        expect(await release()).toBe('released');

        expect(hold('hold-video').status).toBe(status);
        expect(world.wallet.heldAmount).toBe(8);
        expect(world.events).toEqual([]);
      },
    );

    it('has nothing to give back without a hold', async () => {
      world.seedOutputHold('video', { organizationId: SISTER_ORG });

      expect(await release()).toBe('no-hold');
      expect(world.wallet.heldAmount).toBe(4);
    });

    it.each([
      ['release', RELEASED],
      ['expiry', RESERVED],
    ] as const)(
      'leaves the hold of its quote %s: %s',
      async (reason, status) => {
        // Running out of time does not prove that the provider made nothing.
        seedGroup({ boundOutputIds: ['video'], dispatchClosed: true });
        world.seedOutput('video', { ...inGroup(0), status: FAILED });

        expect(await release(reason)).toBe('released');

        expect(hold('pool').status).toBe(status);
      },
    );
  });

  describe('an output made with the customer’s own key', () => {
    const recorded = {
      actorUserId: MEMBER,
      idempotencyKey: `byok:${ORG}:media-generation-usage:video`,
      metadata: { assetId: 'video' },
      source: ActivitySource.VIDEO_GENERATION,
    };

    it('is recorded once as usage, not charged', async () => {
      world.seedOutput('video', { brandId: BRAND, generationBilling: usage() });

      expect(await settle()).toBe('queued');
      expect(await settle()).toBe('queued');

      expect(world.jobs).toEqual([
        {
          amount: 4,
          brandId: BRAND,
          description: 'Avatar video',
          idempotencyKey: 'media-generation-usage:video',
          jobId: `byok-usage-${ORG}-media-generation-usage-video`,
          metadata: { assetId: 'video' },
          name: 'record-byok-usage',
          organizationId: ORG,
          source: ActivitySource.VIDEO_GENERATION,
          type: 'record-byok-usage',
          userId: MEMBER,
        },
      ]);
      expect(billedAs().state).toBe('pending');
      expect(world.wallet).toMatchObject(untouched);
    });

    it('is done once the usage is in the ledger', async () => {
      world.seedOutput('video', { generationBilling: usage() });
      world.record(BYOK_USAGE, 4, recorded);

      expect(await settle()).toBe('already-settled');
      expect(billedAs()).toEqual(usage({ state: 'recorded' }));
      expect(await settle()).toBe('already-settled');

      expect(world.jobs).toEqual([]);
    });

    it.each<[string, Row]>([
      ['another organization', { organizationId: SISTER_ORG }],
      ['nobody, as it was deleted', { isDeleted: true }],
      ['another output', { idempotencyKey: `byok:${ORG}:other` }],
    ])('does not take the usage of %s for its own', async (_name, columns) => {
      world.seedOutput('video', { generationBilling: usage() });
      world.record(BYOK_USAGE, 4, { ...recorded, ...columns });

      expect(await settle()).toBe('queued');
      expect(world.jobs).toHaveLength(1);
    });

    it.each<[string, Row]>([
      ['it is still made', { status: PROCESSING }],
      [
        'its usage was dropped',
        { generationBilling: usage({ state: 'failed' }) },
      ],
    ])('records nothing when %s', async (_name, columns) => {
      world.seedOutput('video', { generationBilling: usage(), ...columns });

      expect(await settle()).toBe('hold-ended');
      expect(world.jobs).toEqual([]);
    });

    it('is not recorded again', async () => {
      world.seedOutput('video', {
        generationBilling: usage({ state: 'recorded' }),
      });

      expect(await settle()).toBe('already-settled');
      expect(world.jobs).toEqual([]);
    });

    it('drops its usage when it failed', async () => {
      world.seedOutput('video', { generationBilling: usage(), status: FAILED });

      expect(await release()).toBe('released');

      expect(billedAs()).toEqual(usage({ state: 'failed' }));
      expect(world.jobs).toEqual([]);
    });

    it('keeps its usage when it was finished after all', async () => {
      world.seedOutput('video', { generationBilling: usage() });

      expect(await release()).toBe('released');

      expect(billedAs().state).toBe('pending');
    });
  });

  describe('the word of the provider that it made nothing', () => {
    const report = {
      'provider-terminal': () =>
        world.billing.recordProviderFailure('video', ORG),
      'submission-rejected': () =>
        world.billing.recordSubmissionRejection('video', ORG),
    };
    const sent = {
      assetId: 'video',
      submissionIntent: { provider: 'heygen', version: 1 },
    };
    const kinds = ['provider-terminal', 'submission-rejected'] as const;

    it.each(kinds)(
      'is kept as %s until the credits are given back',
      async (kind) => {
        world.seedOutput('video', { status: FAILED });
        world.seedOutputHold('video', { metadata: sent });

        await report[kind]();

        expect(hold('hold-video')).toMatchObject({
          metadata: {
            confirmedFailure: {
              ingredientId: 'video',
              kind,
              provider: 'heygen',
            },
          },
          status: RESERVED,
        });

        let failures = 1;
        world.world.onQuery = (query) => {
          if (query !== 'creditReservation.updateMany' || failures === 0)
            return;
          failures -= 1;
          throw new Error('ledger down');
        };
        await expect(release()).rejects.toThrow('ledger down');
        expect(await world.billing.reconcile(NOW)).toBe(1);

        expect(hold('hold-video').status).toBe(RELEASED);
        expect(world.wallet).toMatchObject(untouched);
      },
    );

    it.each(kinds)('drops the usage of an own key as %s', async (kind) => {
      world.seedOutput('video', {
        generationBilling: usage({ submissionIntentProvider: 'heygen' }),
        status: FAILED,
      });

      await report[kind]();

      expect(billedAs()).toMatchObject({
        confirmedFailure: { ingredientId: 'video', kind, provider: 'heygen' },
        state: 'failed',
      });
    });
  });

  describe('a provider that quotes each job', () => {
    const seedJob = (columns: Row = {}) =>
      world.seed('crunGenerationTask', {
        ingredientId: 'video',
        organizationId: ORG,
        providerTaskId: null,
        quoteSnapshot: {},
        state: 'prepared',
        terminalReceipt: null,
        ...columns,
      });

    it.each(['submitting', 'pending', 'running', 'recovery-required'])(
      'keeps the credits while its job is %s',
      async (state) => {
        const before = structuredClone(
          world.seedOutput('video', { status: PROCESSING }),
        );
        world.seedOutputHold('video', OUTDATED);
        seedJob({ state });

        expect(await release()).toBe('held');
        expect(await settle()).toBe('held');
        await world.billing.recordProviderFailure('video', ORG);
        await world.billing.recordSubmissionRejection('video', ORG);
        expect(await world.billing.reconcile(NOW)).toBe(0);

        expect(output()).toEqual(before);
        expect(hold('hold-video').status).toBe(RESERVED);
        expect(world.jobs).toEqual([]);
      },
    );

    it.each(['recordProviderFailure', 'recordSubmissionRejection'] as const)(
      'fails the output once its job was never sent (%s)',
      async (report) => {
        world.seedOutput('video', { status: PROCESSING });
        seedJob();
        let conflicts = 1;
        world.world.onQuery = (query) => {
          if (query !== 'ingredient.updateMany' || conflicts === 0) return;
          conflicts -= 1;
          throw { code: 'P2034' };
        };

        await world.billing[report]('video', ORG);

        expect(output().status).toBe(FAILED);
        expect(world.transactions).toMatchObject([
          { isolationLevel: 'Serializable' },
          { isolationLevel: 'Serializable' },
        ]);
      },
    );

    /** A finished job of an own key, with what was agreed for it. */
    const seedOwnJob = (terms: Row = {}) => {
      const agreed = usage({ submissionIntentProvider: 'crun' });
      const { kind: _kind, state: _state, ...receipt } = agreed;
      world.seedOutput('video', { generationBilling: agreed });
      seedJob({
        credentialSource: 'byok',
        fundingBinding: { kind: 'byok', receipt: { ...receipt, ...terms } },
        mediaPersistedAt: NOW,
        quoteSnapshot: {
          ...priceOf({ key: 'crun/image', provider: 'crun' }),
          providerQuote: {
            acquisitionRateVersion: null,
            contractVersion: 'v1',
            credentialFingerprint: 'c'.repeat(64),
            credentialId: null,
            credentialSource: 'byok',
            creditsPerUsd: null,
            estimated: false,
            inputHash: 'b'.repeat(64),
            provider: 'crun',
            providerCreditsPerTask: '8',
            quoteHash: 'a'.repeat(64),
          },
        },
        state: 'provider-success',
        terminalReceipt: { credits: '8', status: 'success' },
        userId: MEMBER,
        vendorCostRecordedAt: NOW,
      });
    };

    it('records no usage that differs from what was agreed', async () => {
      seedOwnJob({ amount: 9 });

      expect(await settle()).toBe('held');
      expect(world.jobs).toEqual([]);
    });

    it('records the usage of an own key as its own kind', async () => {
      seedOwnJob();
      const entry = {
        actorUserId: MEMBER,
        idempotencyKey: `byok:${ORG}:media-generation-usage:video`,
        metadata: { assetId: 'video' },
        source: ActivitySource.VIDEO_GENERATION,
      };
      const row = world.record(DEDUCT, 4, entry);

      expect(await settle()).toBe('queued');
      expect(world.jobs).toMatchObject([
        { metadata: { assetId: 'video', submissionIntentProvider: 'crun' } },
      ]);
      expect(billedAs().state).toBe('pending');

      row.category = BYOK_USAGE;
      expect(await settle()).toBe('already-settled');
      expect(billedAs().state).toBe('recorded');
    });
  });

  describe('the sweep', () => {
    const sweep = (now = NOW) => world.billing.reconcile(now);
    const summary = () => {
      const lines = world.logged.filter(
        ([text]) => text === 'Generation hold reconciliation completed',
      );
      return lines.at(-1)?.at(-1);
    };
    const statuses = () =>
      Object.fromEntries(holds().map((row) => [row.id, row.status]));
    /** An output and its hold. */
    const seedBoth = (id: string, columns: Row, held: Row = {}) => {
      world.seedOutput(id, columns);
      world.seedOutputHold(id, held);
    };

    it('charges, gives back or waits as each output ended', async () => {
      seedBoth('done', { status: GENERATED });
      seedBoth('approved', { status: VALIDATED });
      seedBoth('failed', { status: FAILED });
      seedBoth('archived', { status: ARCHIVED });
      seedBoth('rejected', { status: REJECTED });
      seedBoth('deleted', { isDeleted: true });
      seedBoth('foreign', { organizationId: SISTER_ORG });
      world.seedOutputHold('gone');
      seedBoth('stuck', { status: PROCESSING }, OUTDATED);
      seedBoth('due', { status: PROCESSING }, { expiresAt: NOW });
      seedBoth('draft', { status: IngredientStatus.DRAFT }, OUTDATED);
      seedBoth('waiting', { status: PROCESSING });

      expect(await sweep()).toBe(10);

      expect(world.jobs.map((job) => job.reservationId)).toEqual([
        'hold-approved',
        'hold-done',
      ]);
      expect(statuses()).toEqual({
        'hold-approved': RESERVED,
        'hold-archived': RELEASED,
        'hold-deleted': RELEASED,
        'hold-done': RESERVED,
        'hold-draft': RESERVED,
        'hold-due': EXPIRED,
        'hold-failed': RELEASED,
        'hold-foreign': RELEASED,
        'hold-gone': RELEASED,
        'hold-rejected': RELEASED,
        'hold-stuck': EXPIRED,
        'hold-waiting': RESERVED,
      });
      expect(output('stuck').status).toBe(FAILED);
      expect(output('waiting').status).toBe(PROCESSING);
      expect(world.wallet.heldAmount).toBe(16);
      expect(summary()).toEqual({
        acted: 10,
        awaitingIntentProof: 0,
        candidates: 12,
        expiredIntentHolds: 0,
        recoveredIntentHolds: 0,
      });
    });

    it.each<[string, Row]>([
      ['younger than two minutes', { createdAt: ago(2 * 60 * 1000 - 1) }],
      ['deleted', { isDeleted: true }],
      ['settled', { status: SETTLED }],
      ['of other work', { workloadType: 'tool' }],
      ['without an output', { workloadId: null }],
    ])('leaves out a hold that is %s', async (_name, held) => {
      seedBoth('video', { status: FAILED }, held);

      expect(await sweep()).toBe(0);

      expect(summary()).toMatchObject({ candidates: 0 });
      expect(hold('hold-video').status).toBe(held.status ?? RESERVED);
    });

    it('charges an output that finished while its hold ran out', async () => {
      seedBoth('video', { status: PROCESSING }, OUTDATED);
      world.world.onQuery = (query) => {
        if (query === 'ingredient.updateMany') output().status = GENERATED;
      };

      expect(await sweep()).toBe(1);

      expect(world.jobs).toMatchObject([{ reservationId: 'hold-video' }]);
      expect(hold('hold-video').status).toBe(RESERVED);
      expect(output().status).toBe(GENERATED);
    });

    it('reaches a finished output behind a full page of waiting ones', async () => {
      for (let index = 0; index < 200; index += 1)
        seedBoth(
          `a-${String(index).padStart(3, '0')}`,
          { status: PROCESSING },
          { amount: 0.1 },
        );
      seedBoth('b', { status: GENERATED });

      expect(await sweep()).toBe(1);

      expect(world.jobs).toMatchObject([{ reservationId: 'hold-b' }]);
      expect(summary()).toMatchObject({ candidates: 201 });
    });

    it('goes on when one charge or the alert fails', async () => {
      seedBoth('a', { status: GENERATED });
      seedBoth('b', { status: GENERATED });
      world.hooks.onQueue = ({ reservationId }) => {
        if (reservationId === 'hold-a') throw new Error('redis down');
      };
      world.hooks.onAlert = () => {
        throw new Error('mail down');
      };

      expect(await sweep()).toBe(1);

      expect(world.jobs).toMatchObject([{ reservationId: 'hold-b' }]);
      expect(world.errors).toEqual([
        'Generation hold reconciliation failed',
        'Stuck credit hold alert sweep failed',
      ]);
    });

    it('tells operators about stuck holds', async () => {
      const alerts: Date[] = [];
      world.hooks.onAlert = (now) => alerts.push(now);

      await sweep();

      expect(alerts).toEqual([NOW]);
    });

    it('settles the holds of quotes as well', async () => {
      seedGroup({ dispatchClosed: true });

      expect(await sweep()).toBe(1);

      expect(hold('pool').status).toBe(RELEASED);
    });

    describe('of an output the provider may have taken', () => {
      const seedSent = (
        id: string,
        columns: Row = {},
        held: Row = {},
        provider = 'heygen',
      ) => {
        world.seedOutput(
          id,
          { status: PROCESSING, ...columns },
          { externalId: `job-${id}` },
        );
        world.seedOutputHold(id, {
          metadata: {
            assetId: id,
            submissionIntent: { provider, version: 1 },
          },
          ...held,
        });
      };
      /** A hold that ran out so long ago that the provider is asked. */
      const LONG_AGO = { expiresAt: ago(DAY) };

      it.each<[string, Row]>([
        ['is still made', {}],
        ['is made again', { generationError: 'Cancelled by user' }],
        ['failed here', { status: FAILED }],
        ['was deleted', { isDeleted: true }],
        [
          'was deleted after a cancellation',
          {
            generationError: 'Cancelled by user',
            isDeleted: true,
            status: FAILED,
          },
        ],
        [
          'failed for a reason that proves nothing',
          { generationError: 'Bad prompt', status: FAILED },
        ],
      ])('waits for the provider when it %s', async (_name, columns) => {
        seedSent('video', columns, { expiresAt: ago(DAY - 1) });
        const before = structuredClone(output());

        expect(await sweep()).toBe(0);

        expect(hold('hold-video').status).toBe(RESERVED);
        expect(output()).toEqual(before);
        expect(world.polls).toEqual([]);
        expect(summary()).toMatchObject({ awaitingIntentProof: 1 });
      });

      it('does not wait for proof before its time ran out', async () => {
        seedSent('video');

        expect(await sweep()).toBe(0);

        expect(summary()).toMatchObject({ awaitingIntentProof: 0 });
      });

      it('charges it when it is finished', async () => {
        seedSent('video', { status: GENERATED });

        expect(await sweep()).toBe(1);
        expect(world.jobs).toMatchObject([{ reservationId: 'hold-video' }]);
      });

      it.each([
        ['Cancelled by user', RELEASED],
        ['Processing timed out', EXPIRED],
      ])(
        'gives the credits back once after "%s"',
        async (generationError, status) => {
          seedSent('video', { generationError, status: FAILED });
          seedPool();

          expect(await sweep()).toBe(1);
          expect(await sweep()).toBe(0);
          expect(await release()).toBe('released');

          expect(hold('hold-video').status).toBe(status);
          expect(world.wallet).toMatchObject({ balance: 100, heldAmount: 8 });
          expect(world.events).toHaveLength(1);
          expect(world.polls).toEqual([]);
          expect(world.jobs).toEqual([]);
        },
      );

      it.each<[string, Row, Row]>([
        [
          'was cancelled',
          { generationError: 'Cancelled by user', status: FAILED },
          {},
        ],
        ['ran out of time long ago', {}, { expiresAt: ago(10 * DAY) }],
      ])(
        'leaves a job that was quoted alone when it %s',
        async (_name, columns, held) => {
          seedSent('video', columns, held, 'crun');

          expect(await sweep()).toBe(0);

          expect(hold('hold-video').status).toBe(RESERVED);
          expect(world.polls).toEqual([]);
          expect(world.errors).toEqual([]);
        },
      );

      it('gives the credits back when the provider says it failed', async () => {
        seedSent('video', {}, LONG_AGO);
        world.videos.set('job-video', { status: 'failed' });

        expect(await sweep()).toBe(1);

        expect(hold('hold-video').status).toBe(EXPIRED);
        expect(world.wallet).toMatchObject(untouched);
        expect(summary()).toMatchObject({
          expiredIntentHolds: 1,
          recoveredIntentHolds: 1,
        });
      });

      it('charges it when the provider says it is finished', async () => {
        seedSent('video', {}, LONG_AGO);
        world.videos.set('job-video', { status: 'completed' });

        expect(await sweep()).toBe(1);

        expect(hold('hold-video').status).toBe(SETTLED);
        expect(world.wallet).toMatchObject({ balance: 96, heldAmount: 0 });
        expect(summary()).toMatchObject({
          expiredIntentHolds: 0,
          recoveredIntentHolds: 1,
        });
      });

      it('asks about five at a time and reaches the rest in the next sweep', async () => {
        for (let index = 0; index < 7; index += 1)
          seedSent(`v${index}`, {}, LONG_AGO);
        world.videos.set('job-v6', { status: 'failed' });

        expect(await sweep()).toBe(0);
        expect(world.polls).toEqual([
          'job-v0',
          'job-v1',
          'job-v2',
          'job-v3',
          'job-v4',
        ]);
        expect(summary()).toMatchObject({ awaitingIntentProof: 2 });

        expect(await sweep(new Date(NOW.getTime() + 60_000))).toBe(1);
        expect(world.polls.slice(5)).toEqual(['job-v5', 'job-v6']);
        expect(hold('hold-v6').status).toBe(EXPIRED);
      });

      it.each([
        [undefined, 1, HOUR / 2],
        [1, 2, HOUR],
        [9, 10, 6 * HOUR],
      ])(
        'asks again later after %s earlier tries',
        async (recoveryAttempts, attempts, wait) => {
          seedSent('video', {}, { ...LONG_AGO, recoveryAttempts });

          await sweep();
          const next = new Date(NOW.getTime() + wait);
          expect(hold('hold-video')).toMatchObject({
            recoveryAttempts: attempts,
            recoveryNextAttemptAt: next,
            status: RESERVED,
          });

          await sweep(new Date(next.getTime() - 1));
          expect(world.polls).toHaveLength(1);
          await sweep(next);
          expect(world.polls).toHaveLength(2);
        },
      );

      describe('and that failed', () => {
        const seedFailure = (proof: Row, held: Row = {}) => {
          seedSent('video', { status: FAILED }, held);
          Object.assign(hold('hold-video').metadata, {
            confirmedFailure: {
              ingredientId: 'video',
              kind: 'provider-terminal',
              observedAt: NOW.toISOString(),
              provider: 'heygen',
              version: 1,
              ...proof,
            },
          });
        };

        it('gives the credits back without asking the provider again', async () => {
          seedFailure({}, LONG_AGO);

          expect(await sweep()).toBe(1);

          expect(hold('hold-video').status).toBe(RELEASED);
          expect(world.polls).toEqual([]);
        });

        it.each([
          ['output', { ingredientId: 'other' }],
          ['provider', { provider: 'other' }],
        ])(
          'gives nothing back on the word of another %s',
          async (_name, proof) => {
            seedFailure(proof);

            expect(await sweep()).toBe(0);

            expect(hold('hold-video').status).toBe(RESERVED);
          },
        );
      });
    });

    describe('of outputs made with an own key', () => {
      const seedOwn = (id: string, columns: Row, receipt: Row = {}) =>
        world.seedOutput(id, { generationBilling: usage(receipt), ...columns });
      const states = () =>
        Object.fromEntries(
          world
            .rows('ingredient')
            .map((row) => [row.id, (row.generationBilling as Row).state]),
        );
      const outdated = { expiresAt: ago(1).toISOString() };
      const confirmed = (id: string, provider = 'heygen') => ({
        confirmedFailure: {
          ingredientId: id,
          kind: 'provider-terminal',
          observedAt: NOW.toISOString(),
          provider,
          version: 1,
        },
        submissionIntentProvider: 'heygen',
      });

      it('records, drops or waits as each output ended', async () => {
        const failed = { status: FAILED };
        const made = { status: PROCESSING };
        seedOwn('done', {});
        seedOwn('failed', failed);
        seedOwn('stuck', made, outdated);
        seedOwn('waiting', made);
        seedOwn('sent', failed, {
          ...outdated,
          submissionIntentProvider: 'heygen',
        });
        seedOwn('refused', made, confirmed('refused'));
        seedOwn('mixed', failed, confirmed('other'));
        seedOwn('mixed-provider', failed, confirmed('mixed-provider', 'x'));
        seedOwn('young', { ...failed, createdAt: NOW });
        seedOwn('deleted', { ...failed, isDeleted: true });
        seedOwn('recorded', {}, { state: 'recorded' });

        expect(await sweep()).toBe(4);

        expect(world.jobs).toMatchObject([
          { idempotencyKey: 'media-generation-usage:done' },
        ]);
        expect(states()).toEqual({
          deleted: 'pending',
          done: 'pending',
          failed: 'failed',
          mixed: 'pending',
          'mixed-provider': 'pending',
          recorded: 'recorded',
          refused: 'failed',
          sent: 'pending',
          stuck: 'failed',
          waiting: 'pending',
          young: 'pending',
        });
        expect(output('stuck').status).toBe(FAILED);
        expect(world.outcomes).toEqual([
          { ingredientId: 'done', organizationId: ORG, outcome: 'settled' },
          { ingredientId: 'failed', organizationId: ORG, outcome: 'released' },
          { ingredientId: 'refused', organizationId: ORG, outcome: 'released' },
          { ingredientId: 'stuck', organizationId: ORG, outcome: 'released' },
        ]);
      });

      it('records an output that finished while its time ran out', async () => {
        seedOwn('video', { status: PROCESSING }, outdated);
        world.world.onQuery = (query) => {
          if (query === 'ingredient.updateMany') output().status = GENERATED;
        };

        expect(await sweep()).toBe(1);

        expect(world.jobs).toHaveLength(1);
        expect(states()).toEqual({ video: 'pending' });
      });

      it('goes on after one that fails and past a full page', async () => {
        for (let index = 0; index < 200; index += 1)
          seedOwn(`a-${String(index).padStart(3, '0')}`, {
            status: index === 0 ? GENERATED : PROCESSING,
          });
        seedOwn('b', { status: GENERATED });
        world.hooks.onQueue = ({ idempotencyKey }) => {
          if (idempotencyKey !== 'media-generation-usage:b')
            throw new Error('redis down');
        };

        expect(await sweep()).toBe(1);

        expect(world.jobs).toHaveLength(1);
        expect(world.errors).toEqual([
          'Generation BYOK usage reconciliation failed',
        ]);
      });
    });
  });

  describe('the sweep of outputs that finished late', () => {
    const sweep = () => world.billing.reconcileLateCompletions(NOW);
    const seedLate = (id: string, columns: Row = {}, held: Row = {}) => {
      world.seedOutput(id, columns);
      world.seedOutputHold(id, { status: EXPIRED, updatedAt: NOW, ...held });
    };
    const charged = () => world.jobs.map((job) => job.referenceId);

    it('charges what was made and never charged', async () => {
      const weekAgo = NOW.getTime() - 7 * DAY;
      seedLate('expired');
      seedLate('released', { status: VALIDATED }, { status: RELEASED });
      seedLate('oldest', {}, { updatedAt: new Date(weekAgo) });
      seedLate('too-old', {}, { updatedAt: new Date(weekAgo - 1) });
      seedLate('failed', { status: FAILED });
      seedLate('deleted', { isDeleted: true });
      seedLate('foreign', { organizationId: SISTER_ORG });
      seedLate('open', {}, { status: RESERVED });
      seedLate('no-hold', {}, { isDeleted: true });
      seedLate('other-work', {}, { workloadType: 'tool' });
      seedLate('paid');
      world.record(DEDUCT, 4, {
        idempotencyKey: 'media-generation-late-settle:hold-paid',
      });

      expect(await sweep()).toBe(3);

      expect(charged()).toEqual([
        'hold-expired',
        'hold-oldest',
        'hold-released',
      ]);
      expect(
        details('Generation late charge reconciliation completed'),
      ).toEqual({ lateCharges: 3 });
    });

    it.each<[string, Row]>([
      ['another organization', { organizationId: SISTER_ORG }],
      ['nobody, as it was deleted', { isDeleted: true }],
    ])('does not take a charge of %s for its own', async (_name, columns) => {
      seedLate('video');
      world.record(DEDUCT, 4, { idempotencyKey: LATE_CHARGE, ...columns });

      expect(await sweep()).toBe(1);
      expect(charged()).toEqual(['hold-video']);
    });

    it('goes on after one that fails and past a full page', async () => {
      for (let index = 0; index < 200; index += 1)
        seedLate(`a-${String(index).padStart(3, '0')}`, {
          status: index === 0 ? GENERATED : FAILED,
        });
      seedLate('b');
      world.hooks.onQueue = ({ referenceId }) => {
        if (referenceId !== 'hold-b') throw new Error('redis down');
      };

      expect(await sweep()).toBe(1);

      expect(charged()).toEqual(['hold-b']);
      expect(world.errors).toContain(
        'Generation late charge reconciliation failed',
      );
    });
  });
});
