import { NOW } from '@api/collections/credits/services/credits.world.testing';
import { CreateVideoDto } from '@api/collections/videos/dto/create-video.dto';
import { ValidationPipe } from '@api/helpers/pipes/validation.pipe';
import {
  BRAND_ID,
  type CrunWorld,
  createCrunWorld,
  FOLDER_ID,
  KLING,
  ORG_ID,
  USER_ID,
  VEO,
} from '@api/services/integrations/crun/crun.world.testing';
import type { Row } from '@api/shared/testing/in-memory-tables';
import { VideoGenerationSerializer } from '@genfeedai/serializers';

vi.unmock('@genfeedai/prisma');
vi.mock('@genfeedai/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/config')>()),
  usesMeteredCredits: () => true,
}));

const START = '55555555-5555-4555-8555-555555555555';
const END = '66666666-6666-4666-8666-666666666666';

const dtoFrom = async (body: unknown): Promise<CreateVideoDto> =>
  (await new ValidationPipe().transform(body, {
    metatype: CreateVideoDto,
    type: 'body',
  })) as CreateVideoDto;

const asJsonApi = (values: Row): Row =>
  JSON.parse(JSON.stringify(VideoGenerationSerializer.serialize(values)));

describe('CrunVideoGenerationService.generate', () => {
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
    const intent = world.videoIntent(extra);
    const quoted = await world.videoPreview.preview(intent, world.user);
    return { ...intent, crunQuoteId: quoted.quoteId };
  };
  /** A call the way the route makes it: the raw body and its piped DTO. */
  const post = async (body: Row, extra: Row = {}) =>
    world.videos.generate(
      world.user,
      await dtoFrom(body),
      world.request({ body, ...extra }),
    );
  const column = (table: string, name: string) =>
    world.rows(table).map((row) => row[name]);
  const attributes = (response: { data?: unknown }) =>
    (response.data as { attributes: Row }).attributes;
  const creationInput = () => world.creations()[0].input.input as Row;
  /** A quote for the intent, and the check that a refusal left it unused. */
  const quoteToKeep = async () => {
    const sent = await quote({ folderId: FOLDER_ID });
    const callCount = world.calls.length;
    return {
      sent,
      expectUntouched: () => {
        expect(world.calls).toHaveLength(callCount);
        expect(world.rows('ingredient')).toEqual([]);
        expect(world.rows('creditReservation')).toEqual([]);
        expect(world.wallet.heldAmount).toBe(0);
        expect(
          [...world.cached.keys()].filter((key) => key.includes(':consumed')),
        ).toEqual([]);
      },
    };
  };
  const refusal = { response: { code: 'CRUN_INVALID_INPUT' } };

  it.each([
    ['plain', (values: Row) => values],
    ['JSON:API', asJsonApi],
  ])(
    'generates from a %s body that names brand and folder by their aliases and asks for zero guidance',
    async (_format, encode) => {
      const crunControls = {
        contractVersion: world.version(KLING),
        guidanceScale: 0,
      };
      const { crunQuoteId } = await quote({
        crunControls,
        folderId: FOLDER_ID,
        outputs: 2,
      });

      const response = await post(
        encode({
          brand: BRAND_ID,
          crunControls,
          crunQuoteId,
          folder: FOLDER_ID,
          model: KLING,
          outputs: 2,
          text: 'A bird',
          waitForCompletion: false,
        }),
      );

      const ids = column('ingredient', 'id');
      expect(attributes(response).pendingIngredientIds).toEqual(ids);
      expect(response.data).toMatchObject({ id: ids[0] });
      expect(column('ingredient', 'brandId')).toEqual([BRAND_ID, BRAND_ID]);
      expect(column('ingredient', 'folderId')).toEqual([FOLDER_ID, FOLDER_ID]);
      expect(column('metadata', 'extension')).toEqual(['MP4', 'MP4']);
      expect(creationInput().cfg_scale).toBe(0);
      expect(world.hold()).toMatchObject({ amount: 63, status: 'RESERVED' });
    },
  );

  it('answers a repeat of the same quote with the same videos and no second charge', async () => {
    const sent = await quote({ outputs: 2 });
    const first = attributes(await post(sent)).pendingIngredientIds;
    const callCount = world.calls.length;

    const replay = await post(sent);

    expect(attributes(replay).pendingIngredientIds).toEqual(first);
    expect(world.calls).toHaveLength(callCount);
    expect(world.rows('ingredient')).toHaveLength(2);
    expect(world.wallet.heldAmount).toBe(63);
  });

  it('quotes once on the reviewed contract for a caller that sends only model and prompt', async () => {
    await post({ model: KLING, text: 'A bird' });

    expect(world.calls.map((call) => call.route)).toEqual([
      'estimate-credits',
      'CreateTask',
    ]);
    expect(column('crunGenerationTask', 'contractVersion')).toEqual([
      world.version(KLING),
    ]);
    expect(world.rows('ingredient')).toHaveLength(1);
    expect(world.hold()).toMatchObject({ amount: 32, status: 'RESERVED' });
  });

  it('sends the start and end frames to Crun and links them to the output', async () => {
    world.seedImage(START);
    world.seedImage(END);
    const sent = await quote({
      endFrame: END,
      parentId: START,
      references: [START],
    });

    await post(sent);

    const output = world.rows('ingredient')[2];
    expect(output).toMatchObject({
      parentId: START,
      sources: { connect: [{ id: START }, { id: END }] },
      version: 2,
    });
    expect(column('crunGenerationTask', 'inputMetadata')).toEqual([
      expect.objectContaining({ referenceCount: 2 }),
    ]);
    const input = JSON.stringify(creationInput());
    expect(input).toContain(`https://media.test/images/${START}`);
    expect(input).toContain(`https://media.test/images/${END}`);
  });

  it('refuses a frame that belongs to another organization', async () => {
    world.seedImage(START, { organizationId: 'org-2' });

    await expect(
      post(world.videoIntent({ references: [START] })),
    ).rejects.toMatchObject(refusal);

    expect(world.rows('ingredient')).toHaveLength(1);
    expect(world.calls).toEqual([]);
  });

  it.each([
    ['plain', (values: Row) => values],
    ['JSON:API', asJsonApi],
  ])(
    'refuses a %s body that claims its own generation entry',
    async (_format, encode) => {
      const { sent, expectUntouched } = await quoteToKeep();
      const body = encode({
        ...sent,
        generationEntry: { attribution: 'server_verified', channel: 'api' },
      });

      await expect(post(body)).rejects.toMatchObject(refusal);
      expectUntouched();
    },
  );

  it('refuses a key that the DTO pipe would silently drop', async () => {
    const { sent, expectUntouched } = await quoteToKeep();

    await expect(post({ ...sent, unreviewed: true })).rejects.toMatchObject(
      refusal,
    );
    await expect(
      post({ ...sent, crunControls: { ...sent.crunControls, audio: true } }),
    ).rejects.toMatchObject(refusal);
    expectUntouched();
  });

  it.each(['brand', 'brandId', 'folder', 'folderId'])(
    'refuses every malformed %s, even beside a valid counterpart',
    async (key) => {
      const { sent, expectUntouched } = await quoteToKeep();
      const dto = await dtoFrom(sent);

      for (const invalid of [null, false, 0, '', '  ', [], {}])
        await expect(
          world.videos.generate(
            world.user,
            dto,
            world.request({
              body: {
                ...sent,
                brand: BRAND_ID,
                folder: FOLDER_ID,
                [key]: invalid,
              },
            }),
          ),
        ).rejects.toMatchObject(refusal);
      expectUntouched();
    },
  );

  it.each<[string, (sent: Row) => unknown]>([
    ['null', () => null],
    ['a list', () => []],
    ['two different brands', (sent) => ({ ...sent, brand: FOLDER_ID })],
    ['two different folders', (sent) => ({ ...sent, folder: BRAND_ID })],
    ['another model than the DTO', (sent) => ({ ...sent, model: VEO })],
    ['an empty quote id', (sent) => ({ ...sent, crunQuoteId: '' })],
    ['a numeric quote id', (sent) => ({ ...sent, crunQuoteId: 0 })],
    ['a wait for completion', (sent) => ({ ...sent, waitForCompletion: true })],
    [
      'another resource type',
      (sent) => ({ data: { attributes: sent, type: 'image' } }),
    ],
    [
      'relationships',
      (sent) => ({
        data: { attributes: sent, relationships: {}, type: 'video' },
      }),
    ],
    [
      'included resources',
      (sent) => ({
        data: { attributes: sent, type: 'video' },
        included: [],
      }),
    ],
    [
      'a numeric resource id',
      (sent) => ({ data: { attributes: sent, id: 0, type: 'video' } }),
    ],
  ])('refuses a body with %s', async (_name, malform) => {
    const { sent, expectUntouched } = await quoteToKeep();

    await expect(
      world.videos.generate(
        world.user,
        await dtoFrom(sent),
        world.request({ body: malform(sent) }),
      ),
    ).rejects.toMatchObject(refusal);
    expectUntouched();
  });

  describe('called in process, without an HTTP body', () => {
    const call = (dto: unknown) =>
      world.videos.generate(world.user, dto as CreateVideoDto, world.request());

    it('generates from the DTO', async () => {
      await call(await dtoFrom(await quote()));

      expect(world.creations()).toHaveLength(1);
    });

    it.each<[string, Row]>([
      ['a null seed', { seed: null }],
      ['a false seed', { seed: false }],
      ['a zero seed', { seed: 0 }],
      ['a seed', { seed: 1 }],
      ['an unknown field', { unknown: false }],
    ])('refuses %s on the DTO', async (_name, extra) => {
      const { sent, expectUntouched } = await quoteToKeep();

      await expect(
        call({ ...(await dtoFrom(sent)), ...extra }),
      ).rejects.toMatchObject(refusal);
      expectUntouched();
    });

    it('still refuses an unknown key that an HTTP body carries without a value', async () => {
      const { sent, expectUntouched } = await quoteToKeep();

      await expect(
        world.videos.generate(
          world.user,
          await dtoFrom(sent),
          world.request({ body: { ...sent, unknown: undefined } }),
        ),
      ).rejects.toMatchObject(refusal);
      expectUntouched();
    });
  });

  it('takes an enhanced prompt only from the stored prompt that records both texts', async () => {
    const typed = { generationOriginalPrompt: 'Original idea' };
    const prompt = world.seed('prompt', {
      brandId: BRAND_ID,
      enhanced: 'A bird',
      id: START,
      organizationId: ORG_ID,
      original: 'Something else',
      userId: USER_ID,
    });
    const sent = await quote({ promptId: START });

    await expect(post(sent, typed)).rejects.toMatchObject({
      response: { code: 'CRUN_ENHANCEMENT_REQUIRED' },
    });
    expect(world.rows('ingredient')).toEqual([]);

    prompt.original = 'Original idea';
    // A colleague's prompt cannot vouch for the caller's text.
    prompt.userId = 'colleague';
    await expect(post(sent, typed)).rejects.toMatchObject({
      response: { code: 'CRUN_ENHANCEMENT_REQUIRED' },
    });
    expect(world.rows('ingredient')).toEqual([]);

    prompt.userId = USER_ID;
    await post(sent, typed);

    expect(column('ingredient', 'promptId')).toEqual([START]);
  });
});
