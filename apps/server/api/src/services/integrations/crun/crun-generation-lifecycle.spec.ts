import { NOW } from '@api/collections/credits/services/credits.world.testing';
import {
  type CrunWorld,
  createCrunWorld,
  KLING,
  ORG_ID,
  USER_ID,
} from '@api/services/integrations/crun/crun.world.testing';
import { dispatchFrozenCrunGeneration } from '@api/services/integrations/crun/crun-generation-lifecycle';
import type { Row } from '@api/shared/testing/in-memory-tables';

vi.unmock('@genfeedai/prisma');
vi.mock('@genfeedai/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/config')>()),
  usesMeteredCredits: () => true,
}));

describe('dispatchFrozenCrunGeneration', () => {
  let world: CrunWorld;

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    world = createCrunWorld();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  type Dispatch = Parameters<typeof dispatchFrozenCrunGeneration>[2];
  /** Two videos of one quote, 32 and 31 credits, sent the way a route does. */
  const dispatch = async (params: Partial<Dispatch> = {}, intent: Row = {}) => {
    const { frozen, raw } =
      params.frozen && params.raw
        ? { frozen: params.frozen, raw: params.raw }
        : await world.freezeVideo({ outputs: 2, ...intent });
    return dispatchFrozenCrunGeneration(world.deps, world.videoStrategy, {
      billingRequest: world.request(),
      frozen,
      raw,
      user: world.user,
      ...params,
    });
  };
  const column = (table: string, name: string) =>
    world.rows(table).map((row) => row[name]);
  const holdMetadata = () => world.hold().metadata as Row;
  const receipts = (kind: string) =>
    world.receiptWrites
      .filter((write) => write.kind === kind)
      .map((write) => write.input);

  it('stores every output and its share of one hold, then sends each to Crun once', async () => {
    world.settings.personaId = 'persona-1';

    const docs = await dispatch();

    const ids = column('ingredient', 'id');
    expect(docs.map((output) => output.ingredientData.id)).toEqual(ids);
    const quoteId = column('crunGenerationTask', 'quoteId')[0];
    expect(world.rows('ingredient')).toEqual(
      [0, 1].map((outputIndex) =>
        expect.objectContaining({
          category: 'VIDEO',
          generationBilling: {
            kind: 'quote-group',
            outputIndex,
            reservationId: world.hold().id,
          },
          groupId: quoteId,
          groupIndex: outputIndex,
          organizationId: ORG_ID,
          personaId: 'persona-1',
          status: 'PROCESSING',
          userId: USER_ID,
        }),
      ),
    );
    expect(column('metadata', 'extension')).toEqual(['MP4', 'MP4']);
    expect(column('prompt', 'enhanced')).toEqual(['A bird']);
    expect(world.rows('crunGenerationTask')).toEqual(
      ids.map((ingredientId, index) =>
        expect.objectContaining({
          ingredientId,
          providerTaskId: `provider-task-${index + 1}`,
          reservationId: world.hold().id,
          state: 'pending',
        }),
      ),
    );
    expect(world.rows('creditReservation')).toEqual([
      expect.objectContaining({ amount: 63, status: 'RESERVED' }),
    ]);
    expect(holdMetadata()).toMatchObject({
      boundOutputIds: ids,
      dispatchClosed: true,
    });
    expect(world.wallet).toMatchObject({ balance: 1000, heldAmount: 63 });
    // Both durable rows exist before the first paid request.
    expect(world.creations().map((call) => call.storedTasks)).toEqual([2, 2]);
    expect(world.creations()[0].input).toMatchObject({
      input: { prompt: 'A bird' },
      model: 'kling/v2-5-turbo-pro',
    });
    expect(world.invalidations).toEqual([{ afterCalls: 0, tags: ['videos'] }]);
  });

  it('opens one raw receipt per output and names the Crun task only of an accepted one', async () => {
    // A receipt store that never answers cannot hold the dispatch.
    world.settings.isReceiptStoreStalled = true;
    world.outcomes.push('success', 'refused');

    await dispatch({
      billingRequest: world.request({ generationOriginalPrompt: 'a bird' }),
      user: { ...world.user, apiKeyId: 'key-1', isApiKey: true },
    });

    const [first, second] = column('ingredient', 'id');
    const [opened, other] = receipts('open') as Row[];
    expect(opened).toEqual({
      actorId: USER_ID,
      apiKeyId: 'key-1',
      brandId: expect.any(String),
      compiledPrompt: 'A bird',
      enhancedPrompt: 'A bird',
      generationParameters: { outputs: 2, quoteId: expect.any(String) },
      ingredientId: first,
      isApiKey: true,
      mediaKind: 'video',
      model: KLING,
      organizationId: ORG_ID,
      originalPrompt: 'a bird',
      parentIngredientId: first,
      provider: 'crun',
      scopes: undefined,
      surface: 'ui',
    });
    expect(other).toMatchObject({
      ingredientId: second,
      parentIngredientId: first,
    });
    expect(receipts('accepted')).toEqual([
      {
        externalId: 'provider-task-1',
        ingredientId: first,
        model: KLING,
        organizationId: ORG_ID,
        provider: 'crun',
      },
    ]);
  });

  it('records no enhancement when the typed prompt reached Crun unchanged', async () => {
    await dispatch();

    const [opened] = receipts('open') as Row[];
    expect(opened).toMatchObject({
      compiledPrompt: 'A bird',
      originalPrompt: 'A bird',
    });
    expect(opened).not.toHaveProperty('enhancedPrompt');
  });

  it('fails only the output Crun refused and keeps an unanswered one funded', async () => {
    world.outcomes.push('refused', 'ambiguous');

    await dispatch();

    const [refused] = column('ingredient', 'id');
    expect(column('ingredient', 'status')).toEqual(['FAILED', 'PROCESSING']);
    expect(column('crunGenerationTask', 'state')).toEqual([
      'provider-failed',
      'recovery-required',
    ]);
    await world.finalizeRefused();
    expect(holdMetadata().failedOutputIds).toEqual([refused]);
    expect(world.hold().status).toBe('RESERVED');
    expect(world.wallet).toMatchObject({ balance: 1000, heldAmount: 63 });
    expect(receipts('terminal')).toEqual([
      { ingredientId: refused, organizationId: ORG_ID, signal: 'released' },
    ]);
    expect(receipts('accepted')).toEqual([]);
    // Neither is sent a second time.
    expect(world.creations()).toHaveLength(2);
  });

  it('frees the whole hold once the poller books a dispatch Crun refused', async () => {
    world.outcomes.push('refused', 'refused');

    await dispatch();

    expect(column('ingredient', 'status')).toEqual(['FAILED', 'FAILED']);
    expect(world.wallet).toMatchObject({ balance: 1000, heldAmount: 63 });
    await world.finalizeRefused();
    expect(world.hold().status).toBe('RELEASED');
    expect(world.wallet).toMatchObject({ balance: 1000, heldAmount: 0 });
    expect(world.rows('creditTransaction')).toEqual([]);
  });

  it('fails every output and frees the hold when the second output cannot be bound', async () => {
    world.failures.push({
      error: 'bind failed',
      matches: (args) =>
        (args.data as { generationBilling?: { outputIndex?: number } })
          .generationBilling?.outputIndex === 1,
      skip: 0,
      statement: 'ingredient.updateMany',
    });

    await expect(dispatch()).rejects.toThrow('bind failed');

    expect(column('ingredient', 'status')).toEqual(['FAILED', 'FAILED']);
    expect(world.creations()).toEqual([]);
    expect(world.rows('crunGenerationTask')).toEqual([]);
    expect(world.hold().status).toBe('RELEASED');
    expect(world.wallet).toMatchObject({ balance: 1000, heldAmount: 0 });
    expect(receipts('terminal')).toHaveLength(2);
  });

  it('fails the unsent output and keeps the accepted one funded when a submission throws', async () => {
    const { frozen, raw } = await world.freezeVideo({ outputs: 2 });
    // The model check that precedes the second paid request.
    world.failures.push({
      error: 'database outage',
      matches: (args) => Boolean((args.select as Row | undefined)?.id),
      skip: 1,
      statement: 'model.findFirst',
    });

    await expect(dispatch({ frozen, raw })).rejects.toThrow('database outage');

    const [, unsent] = column('ingredient', 'id');
    expect(column('crunGenerationTask', 'state')).toEqual([
      'pending',
      'provider-failed',
    ]);
    expect(column('crunGenerationTask', 'failureCode')).toEqual([
      null,
      'CRUN_DISPATCH_ABORTED',
    ]);
    expect(column('ingredient', 'status')).toEqual(['PROCESSING', 'FAILED']);
    await world.finalizeRefused();
    expect(holdMetadata()).toMatchObject({
      dispatchClosed: true,
      failedOutputIds: [unsent],
    });
    expect(world.wallet).toMatchObject({ balance: 1000, heldAmount: 63 });
    expect(world.creations()).toHaveLength(1);
    expect(receipts('terminal')).toEqual([
      { ingredientId: unsent, organizationId: ORG_ID, signal: 'released' },
    ]);
  });

  describe('funding preflight', () => {
    /** A hold the credits guard took before dispatch, on a wallet now short. */
    const guardedRequest = () => {
      world.wallet.balance = 70;
      world.seedOutputHold('request', {
        actorUserId: USER_ID,
        amount: 63,
        id: 'pool',
        metadata: null,
        organizationId: ORG_ID,
        workloadId: null,
        workloadType: 'generation',
      });
      return world.request({
        creditsConfig: { amount: 63, reservationId: 'pool' },
      });
    };

    it('frees the earlier hold when a video cannot be paid for', async () => {
      await expect(
        dispatch({ billingRequest: guardedRequest() }),
      ).rejects.toMatchObject({
        message: 'Insufficient credits: 63 required, 7 available',
        status: 402,
      });

      expect(world.hold().status).toBe('RELEASED');
      expect(world.wallet).toMatchObject({ balance: 70, heldAmount: 0 });
      expect(world.rows('ingredient')).toEqual([]);
      expect(world.creations()).toEqual([]);
    });

    it('refuses an unaffordable image before it touches any hold', async () => {
      const { frozen, raw } = await world.freezeImage({ outputs: 4 });

      await expect(
        dispatchFrozenCrunGeneration(world.deps, world.imageStrategy, {
          billingRequest: guardedRequest(),
          frozen,
          raw,
          user: world.user,
        }),
      ).rejects.toMatchObject({
        message: 'Insufficient credits: 24 required, 7 available',
        status: 402,
      });

      expect(world.hold().status).toBe('RESERVED');
      expect(world.rows('ingredient')).toEqual([]);
    });

    it('creates nothing for a quote whose model has since been reviewed again', async () => {
      const { frozen, raw } = await world.freezeVideo({ outputs: 2 });
      for (const model of world.rows('model'))
        (model as Row).reviewedProviderContractVersion = 'newer';

      await expect(dispatch({ frozen, raw })).rejects.toMatchObject({
        response: { code: 'CRUN_QUOTE_STALE' },
      });

      expect(world.rows('ingredient')).toEqual([]);
      expect(world.rows('creditReservation')).toEqual([]);
      expect(world.creations()).toEqual([]);
    });
  });
});
