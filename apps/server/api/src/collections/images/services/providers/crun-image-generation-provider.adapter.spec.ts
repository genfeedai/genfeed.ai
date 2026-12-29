import { NOW } from '@api/collections/credits/services/credits.world.testing';
import type { CreateImageDto } from '@api/collections/images/dto/create-image.dto';
import {
  BRAND_ID,
  type CrunWorld,
  createCrunWorld,
  IMAGE_MODEL,
  ORG_ID,
  USER_ID,
} from '@api/services/integrations/crun/crun.world.testing';
import type { Row } from '@api/shared/testing/in-memory-tables';

vi.unmock('@genfeedai/prisma');
vi.mock('@genfeedai/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/config')>()),
  usesMeteredCredits: () => true,
}));

const OTHER = '55555555-5555-4555-8555-555555555555';

describe('CrunImageGenerationProviderAdapter.generateQuoted', () => {
  let world: CrunWorld;

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    world = createCrunWorld();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const quote = async (extra: Row = {}) => {
    const intent = world.imageIntent({ outputs: 4, ...extra });
    const quoted = await world.imagePreview.preview(intent, world.user);
    return { ...intent, crunQuoteId: quoted.quoteId };
  };
  const generate = (dto: Row, extra: Row = {}, user = world.user) =>
    world.images.generateQuoted(
      user,
      dto as unknown as CreateImageDto,
      world.request(extra),
    );
  const column = (table: string, name: string) =>
    world.rows(table).map((row) => row[name]);
  const holdMetadata = () => world.hold().metadata as Row;
  const attributes = (response: { data?: unknown }) =>
    (response.data as { attributes: Row }).attributes;
  /** Nothing was made, sent or held. */
  const expectNothingDispatched = () => {
    expect(world.rows('ingredient')).toEqual([]);
    expect(world.rows('crunGenerationTask')).toEqual([]);
    expect(world.rows('creditReservation')).toEqual([]);
    expect(world.creations()).toEqual([]);
    expect(world.wallet).toMatchObject({ balance: 1000, heldAmount: 0 });
  };

  it('returns all four outputs, each stored and bound before the first paid request', async () => {
    world.settings.personaId = 'persona-1';
    const dto = await quote();

    const response = await generate(dto);

    const ids = column('ingredient', 'id');
    expect(ids).toHaveLength(4);
    expect(response.data).toMatchObject({ id: ids[0] });
    expect(attributes(response).pendingIngredientIds).toEqual(ids);
    expect(world.rows('ingredient')).toEqual(
      ids.map(() =>
        expect.objectContaining({
          category: 'IMAGE',
          generationPrompt: 'A bird',
          groupId: dto.crunQuoteId,
          personaId: 'persona-1',
          status: 'PROCESSING',
        }),
      ),
    );
    expect(column('metadata', 'extension')).toEqual(Array(4).fill('PNG'));
    expect(column('crunGenerationTask', 'outputIndex')).toEqual([0, 1, 2, 3]);
    for (const task of world.rows('crunGenerationTask'))
      expect(task).toMatchObject({
        fundingBinding: { kind: 'reservation' },
        inputMetadata: {
          intentHash: expect.stringMatching(/^[a-f0-9]{64}$/),
          referenceCount: 0,
        },
        reservationId: world.hold().id,
        state: 'pending',
      });
    expect(holdMetadata()).toMatchObject({
      boundOutputIds: ids,
      dispatchClosed: true,
    });
    expect(world.hold()).toMatchObject({ amount: 24, status: 'RESERVED' });
    expect(world.wallet).toMatchObject({ balance: 1000, heldAmount: 24 });
    expect(world.creations().map((call) => call.storedTasks)).toEqual([
      4, 4, 4, 4,
    ]);
    // Crun gets the input exactly as it was quoted.
    const [estimate] = world.calls;
    for (const creation of world.creations())
      expect(creation.input).toEqual(estimate.input);
  });

  it('answers a repeat of the same quote with the same outputs and no second charge', async () => {
    const dto = await quote();
    const first = attributes(await generate(dto)).pendingIngredientIds;
    const callCount = world.calls.length;

    const replay = await generate(dto);

    expect(attributes(replay).pendingIngredientIds).toEqual(first);
    expect(world.calls).toHaveLength(callCount);
    expect(world.rows('ingredient')).toHaveLength(4);
    expect(world.rows('prompt')).toHaveLength(1);
    expect(world.rows('crunGenerationTask')).toHaveLength(4);
    expect(world.rows('creditReservation')).toHaveLength(1);
    expect(world.wallet.heldAmount).toBe(24);
  });

  it('gives another member neither the outputs nor the quote of a generation', async () => {
    const dto = await quote();
    await generate(dto);

    await expect(
      generate(dto, {}, { ...world.user, id: OTHER, userId: OTHER }),
    ).rejects.toMatchObject({ response: { code: 'CRUN_QUOTE_STALE' } });
    expect(world.rows('crunGenerationTask')).toHaveLength(4);
  });

  it('holds no platform credits on the organization own Crun key', async () => {
    world.settings.isByok = true;

    await generate(await quote());

    expect(world.rows('creditReservation')).toEqual([]);
    expect(world.wallet).toMatchObject({ balance: 1000, heldAmount: 0 });
    for (const output of world.rows('ingredient'))
      expect(output.generationBilling).toMatchObject({
        kind: 'byok',
        state: 'pending',
        submissionIntentProvider: 'crun',
        userId: USER_ID,
      });
    for (const task of world.rows('crunGenerationTask'))
      expect(task).toMatchObject({
        credentialSource: 'byok',
        fundingBinding: { kind: 'byok' },
        reservationId: null,
      });
    expect(world.creations().map((call) => call.apiKey)).toEqual(
      Array(4).fill('customer-key'),
    );
  });

  it('holds nothing for a free model', async () => {
    world.makeFree();

    await generate(await quote());

    expect(world.rows('creditReservation')).toEqual([]);
    for (const task of world.rows('crunGenerationTask'))
      expect(task).toMatchObject({
        fundingBinding: { kind: 'free' },
        reservationId: null,
        state: 'pending',
      });
  });

  it('quotes for itself, on the reviewed contract, when the caller sends no quote', async () => {
    await generate({ model: IMAGE_MODEL, outputs: 1, text: 'A bird' });

    expect(world.calls.map((call) => call.route)).toEqual([
      'estimate-credits',
      'CreateTask',
    ]);
    expect(column('crunGenerationTask', 'contractVersion')).toEqual([
      world.version(IMAGE_MODEL),
    ]);
    expect(world.hold()).toMatchObject({ amount: 6, status: 'RESERVED' });
  });

  it('reports why no quote is available and dispatches nothing', async () => {
    for (const model of world.rows('model')) (model as Row).isActive = false;

    await expect(
      generate({
        crunControls: { contractVersion: world.version(IMAGE_MODEL) },
        model: IMAGE_MODEL,
        text: 'A bird',
      }),
    ).rejects.toMatchObject({ response: { code: 'CRUN_MODEL_UNAVAILABLE' } });
    expectNothingDispatched();
  });

  it.each<[string, Row, Row]>([
    ['a remix budget on the request', {}, { approvedRemixQuoteId: 'approved' }],
    ['a remix budget in the body', { approvedRemixQuoteId: 'approved' }, {}],
    [
      'an approved image quote',
      {},
      { creditsConfig: { approvedImageQuote: { model: IMAGE_MODEL } } },
    ],
  ])('refuses %s without using up the quote', async (_name, body, extra) => {
    const dto = await quote();

    await expect(generate({ ...dto, ...body }, extra)).rejects.toMatchObject({
      response: { code: 'CRUN_BILLING_UNSUPPORTED' },
    });
    expectNothingDispatched();
    await generate(dto);
    expect(world.rows('ingredient')).toHaveLength(4);
  });

  it.each([{ logo: true }, { headline: 'Sale' }])(
    'refuses the brand layer %j without using up the quote',
    async (brandLayer) => {
      const dto = await quote();

      await expect(generate({ ...dto, brandLayer })).rejects.toMatchObject({
        response: { code: 'CRUN_BRAND_LAYER_UNSUPPORTED' },
      });
      expectNothingDispatched();
      await generate(dto);
      expect(world.rows('ingredient')).toHaveLength(4);
    },
  );

  describe('an enhanced prompt', () => {
    const typed = { generationOriginalPrompt: 'Original idea' };
    const seedPrompt = (columns: Row = {}) =>
      world.seed('prompt', {
        brandId: BRAND_ID,
        enhanced: 'A bird',
        id: OTHER,
        organizationId: ORG_ID,
        original: 'Original idea',
        userId: USER_ID,
        ...columns,
      });

    it('is refused when no stored prompt says where it came from', async () => {
      const dto = await quote();

      await expect(generate(dto, typed)).rejects.toMatchObject({
        response: { code: 'CRUN_ENHANCEMENT_REQUIRED' },
      });
      expectNothingDispatched();
      expect(world.rows('prompt')).toEqual([]);
    });

    it.each<[string, Row]>([
      ['of another organization', { organizationId: 'org-2' }],
      ['of another member', { userId: OTHER }],
      ['that was enhanced from other words', { original: 'Something else' }],
    ])('is refused on a stored prompt %s', async (_name, columns) => {
      seedPrompt(columns);

      await expect(
        generate({ ...(await quote()), promptId: OTHER }, typed),
      ).rejects.toMatchObject({
        response: { code: 'CRUN_ENHANCEMENT_REQUIRED' },
      });
      expectNothingDispatched();
    });

    it('is generated from the stored prompt that records both texts', async () => {
      seedPrompt();

      await generate(await quote({ promptId: OTHER }), typed);

      expect(column('ingredient', 'promptId')).toEqual(Array(4).fill(OTHER));
      expect(world.rows('prompt')).toHaveLength(1);
    });
  });

  describe('a failure part way through', () => {
    const expectAllFailedAndFreed = (outputCount: number) => {
      expect(column('ingredient', 'status')).toEqual(
        Array(outputCount).fill('FAILED'),
      );
      expect(world.hold().status).toBe('RELEASED');
      expect(world.wallet).toMatchObject({ balance: 1000, heldAmount: 0 });
      expect(world.creations()).toEqual([]);
      expect(world.rows('crunGenerationTask')).toEqual([]);
    };

    it('fails the first output and frees the hold when the second cannot be created', async () => {
      const dto = await quote();
      world.failures.push({
        error: 'create failed',
        skip: 1,
        statement: 'metadata.create',
      });

      await expect(generate(dto)).rejects.toThrow('create failed');

      expectAllFailedAndFreed(1);
    });

    it('fails every output and sends nothing when the task rows cannot all be stored', async () => {
      const dto = await quote();
      world.failures.push({
        error: 'binding rejected',
        skip: 2,
        statement: 'crunGenerationTask.create',
      });

      await expect(generate(dto)).rejects.toThrow('binding rejected');

      expectAllFailedAndFreed(4);
    });

    it('fails the outputs not yet sent and keeps the sent one funded', async () => {
      const dto = await quote();
      // The model check that precedes the second paid request.
      world.failures.push({
        error: 'provider outage',
        matches: (args) => Boolean((args.select as Row | undefined)?.id),
        skip: 1,
        statement: 'model.findFirst',
      });

      await expect(generate(dto)).rejects.toThrow('provider outage');
      expect(column('crunGenerationTask', 'state')).toEqual([
        'pending',
        'provider-failed',
        'provider-failed',
        'provider-failed',
      ]);
      await world.finalizeRefused();

      const [, ...unsent] = column('ingredient', 'id');
      expect(column('ingredient', 'status')).toEqual([
        'PROCESSING',
        'FAILED',
        'FAILED',
        'FAILED',
      ]);
      expect(holdMetadata().failedOutputIds).toEqual(unsent);
      expect(world.hold().status).toBe('RESERVED');
      expect(world.wallet.heldAmount).toBe(24);
      expect(world.creations()).toHaveLength(1);
    });
  });
});
