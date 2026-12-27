import {
  ASSET_ORIGIN_GENERATED,
  ASSET_ORIGIN_GENERATION_PENDING,
} from '@api/collections/assets/constants/asset-origin.constant';
import { GENERATION_CANCELLED_BY_USER } from '@api/collections/ingredients/constants/generation-cancellation.constants';
import { INGREDIENT_PROCESSING_TIMEOUT_ERROR } from '@api/collections/ingredients/constants/processing-timeout.constants';
import {
  BRAND,
  createWebhookWorld,
  EXTERNAL_ID,
  INGREDIENT,
  METADATA,
  ORG,
  type Row,
  USER,
  type WebhookWorld,
} from '@api/endpoints/webhooks/fixtures/webhooks.world.fixture';
import {
  AssetCategory,
  AssetParent,
  BrandKitSlot,
  IngredientCategory,
  IngredientStatus,
  MetadataExtension,
} from '@genfeedai/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const URL = 'https://provider.example/output';
const REASON = 'Content policy';

/** Runs the operator alert that is sent after the webhook has answered. */
const flush = async () => {
  for (let turn = 0; turn < 5; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
};

describe('WebhooksService', () => {
  let world: WebhookWorld;

  const complete = (category: string = IngredientCategory.IMAGE) =>
    world.service.processMediaFromWebhook(
      'replicate',
      category,
      EXTERNAL_ID,
      URL,
    );
  const fail = (reason?: string) =>
    world.service.handleFailedGeneration(EXTERNAL_ID, reason);

  /** Asserts that a callback changed nothing and told nobody. */
  async function expectNoEffect(callback: () => Promise<unknown>) {
    const before = { ...world.generation() };
    const credits = { ...world.credits };

    await callback();
    await flush();

    expect(world.generation()).toEqual(before);
    expect(world.credits).toEqual(credits);
    expect(world.files.size).toBe(0);
    expect(world.events).toEqual([]);
    expect(world.operatorAlerts).toEqual([]);
  }

  beforeEach(() => {
    world = createWebhookWorld();
    world.seedGeneration();
  });

  afterEach(async () => {
    vi.useRealTimers();
    await flush();
  });

  describe('completion', () => {
    it.each([
      [IngredientCategory.IMAGE, 'images', MetadataExtension.PNG],
      [IngredientCategory.VIDEO, 'videos', MetadataExtension.MP4],
      [IngredientCategory.MUSIC, 'musics', MetadataExtension.MP3],
    ])(
      'stores the %s, charges it and tells the user',
      async (category, plural, extension) => {
        world.seedGeneration({ category }, { extension });

        await complete(category.toLowerCase());

        expect(world.generation()).toMatchObject({
          generationProviderFinishedAt: expect.any(Date),
          s3Key: `ingredients/${INGREDIENT}`,
          status: IngredientStatus.GENERATED,
        });
        expect(world.files.get(INGREDIENT)).toEqual({ category, url: URL });
        expect(world.metadata.get(METADATA)).toMatchObject({ result: URL });
        expect(world.credits).toMatchObject({ charges: 1, hold: 'settled' });
        expect(world.events).toEqual([
          expect.objectContaining({
            id: INGREDIENT,
            path: `/${plural}/${INGREDIENT}`,
            status: 'completed',
            userId: USER,
          }),
        ]);
        expect(world.activities).toEqual([
          expect.objectContaining({
            category,
            ingredientId: INGREDIENT,
            metadataExtension: extension,
            outcome: 'success',
          }),
        ]);
        expect(world.invalidated).toEqual([plural]);
      },
    );

    it('hands the output to the bot, evaluation, auto-merge and the cost ledger', async () => {
      await complete();

      expect(world.handedOver).toEqual([
        { category: IngredientCategory.IMAGE, id: INGREDIENT, to: 'bot' },
        { id: INGREDIENT, to: 'evaluation' },
        { id: INGREDIENT, to: 'auto-merge' },
      ]);
      expect(world.costs).toEqual([
        expect.objectContaining({
          brandId: BRAND,
          category: IngredientCategory.IMAGE,
          ingredientId: INGREDIENT,
          organizationId: ORG,
        }),
      ]);
    });

    it('stamps the moment the provider answered, not the end of our upload (#11704)', async () => {
      const answered = new Date('2026-11-29T10:00:00.000Z');
      vi.useFakeTimers({ now: answered, toFake: ['Date'] });

      await world.service.processMediaForIngredient(
        INGREDIENT,
        IngredientCategory.IMAGE,
        URL,
        EXTERNAL_ID,
        {
          beforeFinalize: async () => {
            vi.setSystemTime(new Date('2026-11-29T10:00:04.000Z'));
          },
        },
      );

      expect(world.generation().generationProviderFinishedAt).toEqual(answered);
    });

    it('verifies the stored file while nothing is published or charged yet', async () => {
      let seen: unknown;

      await world.service.processMediaForIngredient(
        INGREDIENT,
        IngredientCategory.IMAGE,
        URL,
        EXTERNAL_ID,
        {
          beforeFinalize: async (upload) => {
            seen = {
              events: world.events.length,
              hold: world.credits.hold,
              s3Key: upload.s3Key,
              status: world.generation().status,
            };
          },
        },
      );

      expect(seen).toEqual({
        events: 0,
        hold: 'reserved',
        s3Key: `ingredients/${INGREDIENT}`,
        status: IngredientStatus.PROCESSING,
      });
      expect(world.generation().status).toBe(IngredientStatus.GENERATED);
    });

    it('stays pending when the stored file is not what was accepted', async () => {
      await expect(
        world.service.processMediaForIngredient(
          INGREDIENT,
          IngredientCategory.IMAGE,
          URL,
          EXTERNAL_ID,
          {
            beforeFinalize: async () => {
              throw new Error('Stored output changed');
            },
          },
        ),
      ).rejects.toThrow('Stored output changed');

      expect(world.generation().status).toBe(IngredientStatus.PROCESSING);
      expect(world.credits.hold).toBe('reserved');
      expect(world.events).toEqual([]);
    });

    it('recovers a generation that timed out before the provider finished', async () => {
      await world.timeOut();

      await complete();

      expect(world.generation()).toMatchObject({
        generationError: null,
        status: IngredientStatus.GENERATED,
      });
      expect(world.credits.charges).toBe(1);
    });

    it.each([
      ['the user cancelled (#9735)', GENERATION_CANCELLED_BY_USER],
      ['the provider confirmed failed', REASON],
    ])('leaves a generation %s as it is', async (_name, generationError) => {
      world.seedGeneration({
        generationError,
        status: IngredientStatus.FAILED,
      });

      await expectNoEffect(() => complete());
    });

    it('completes the output even when billing is down', async () => {
      world.faults.billing = true;

      await complete();

      expect(world.generation().status).toBe(IngredientStatus.GENERATED);
      expect(world.events).toHaveLength(1);
      expect(world.credits.hold).toBe('reserved');
    });

    it('refuses a callback for an unknown provider job', async () => {
      world.metadata.clear();

      await expect(complete()).rejects.toThrow('Metadata not found');
    });

    it('refuses to finish a generation deleted during the upload', async () => {
      await expect(
        world.service.processMediaForIngredient(
          INGREDIENT,
          IngredientCategory.IMAGE,
          URL,
          EXTERNAL_ID,
          {
            beforeFinalize: async () => {
              world.ingredients.delete(INGREDIENT);
            },
          },
        ),
      ).rejects.toThrow('Ingredient not found after patch');

      expect(world.credits.hold).toBe('reserved');
      expect(world.events).toEqual([]);
    });
  });

  describe('failure', () => {
    it.each([
      [IngredientCategory.IMAGE, 'images'],
      [IngredientCategory.VIDEO, 'videos'],
      [IngredientCategory.MUSIC, 'musics'],
    ])(
      'fails the %s, gives the credits back and tells the user why',
      async (category, plural) => {
        world.seedGeneration({ category });

        await fail(REASON);

        expect(world.generation()).toMatchObject({
          generationError: REASON,
          isGenerationFailureConfirmed: true,
          status: IngredientStatus.FAILED,
        });
        expect(world.metadata.get(METADATA)).toMatchObject({ error: REASON });
        expect(world.credits).toEqual({
          charges: 0,
          hold: 'released',
          isFailureRecorded: true,
        });
        expect(world.events).toEqual([
          expect.objectContaining({
            error: REASON,
            path: `/${plural}/${INGREDIENT}`,
            status: 'failed',
            userId: USER,
          }),
        ]);
        expect(world.activities).toEqual([
          expect.objectContaining({
            category,
            errorMessage: REASON,
            ingredientId: INGREDIENT,
            outcome: 'failure',
          }),
        ]);
        expect(world.handedOver).toEqual([
          { id: INGREDIENT, reason: REASON, to: 'bot failure' },
        ]);
        expect(world.invalidated).toEqual([plural]);
      },
    );

    it.each([undefined, '', '  \t', INGREDIENT_PROCESSING_TIMEOUT_ERROR])(
      'stores and shows a plain reason instead of %j',
      async (reason) => {
        await fail(reason);

        expect(world.generation().generationError).toBe('Generation failed');
        expect(world.events).toMatchObject([{ error: 'Generation failed' }]);
      },
    );

    it.each([
      [REASON, REASON],
      [INGREDIENT_PROCESSING_TIMEOUT_ERROR, 'Generation failed'],
    ])(
      'makes a timeout final once the provider confirms it with "%s"',
      async (reason, stored) => {
        await world.timeOut();

        await fail(reason);
        await complete();

        expect(world.generation()).toMatchObject({
          generationError: stored,
          status: IngredientStatus.FAILED,
        });
        expect(world.credits).toEqual({
          charges: 0,
          hold: 'released',
          isFailureRecorded: true,
        });
        expect(world.events).toEqual([]);
      },
    );

    it('still gives the credits back for a generation that already failed', async () => {
      world.seedGeneration({
        generationError: GENERATION_CANCELLED_BY_USER,
        status: IngredientStatus.FAILED,
      });

      await fail(REASON);

      expect(world.generation().generationError).toBe(
        GENERATION_CANCELLED_BY_USER,
      );
      expect(world.credits).toMatchObject({
        hold: 'released',
        isFailureRecorded: true,
      });
      expect(world.events).toEqual([]);
    });

    it('ignores a failure that arrives after completion', async () => {
      world.seedGeneration({ status: IngredientStatus.GENERATED });

      await expectNoEffect(() => fail(REASON));
    });

    it('fails the generation even when the credits cannot be released', async () => {
      world.faults.billing = true;

      await fail(REASON);

      expect(world.generation().status).toBe(IngredientStatus.FAILED);
      expect(world.events).toMatchObject([{ status: 'failed' }]);
    });

    it('keeps the reason on the metadata when no generation exists', async () => {
      world.ingredients.clear();

      await fail(REASON);

      expect(world.metadata.get(METADATA)).toMatchObject({ error: REASON });
      expect(world.events).toEqual([]);
    });

    it('ignores a failure for an unknown provider job', async () => {
      await expectNoEffect(() =>
        world.service.handleFailedGeneration('unknown', REASON),
      );
    });

    it('does not throw at the provider when the database is down', async () => {
      world.faults.database = true;

      await expectNoEffect(() => fail(REASON));
    });
  });

  describe('operator alert', () => {
    const alert = async (category: string = IngredientCategory.IMAGE) => {
      world.seedGeneration({ category });
      await complete(category);
      await flush();
      expect(world.operatorAlerts).toHaveLength(1);
      return world.operatorAlerts[0];
    };

    it('names the account and the storyboard of the generation', async () => {
      const owner = { creditBalance: 13, organizationLabel: 'Acme' };
      const storyboard = { runId: 'run-1', title: 'Steam shots' };
      Object.assign(world.context, { owner, storyboard });

      expect(await alert()).toMatchObject({
        cdnUrl: `https://cdn.example.com/images/${INGREDIENT}`,
        ingredient: { id: INGREDIENT, metadata: { model: 'replicate' }, owner },
        storyboard,
      });
    });

    it('leaves the storyboard out for any other generation', async () => {
      expect(await alert()).not.toHaveProperty('storyboard');
    });

    it.each([
      [false, `https://cdn.example.com/thumbs/${INGREDIENT}`],
      [true, undefined],
    ])(
      'is sent for a video, thumbnail failed: %s',
      async (thumbnail, thumbnailUrl) => {
        world.faults.thumbnail = thumbnail;

        expect(await alert(IngredientCategory.VIDEO)).toMatchObject({
          ingredient: { id: INGREDIENT, thumbnailUrl },
        });
      },
    );
  });

  describe('generated assets', () => {
    const ASSET = 'asset-1';
    const processAsset = () =>
      world.service.processAssetFromWebhook('replicate', ASSET, URL);
    const seedAsset = (id: string, fields: Partial<Row> = {}) =>
      world.assets.set(id, {
        category: AssetCategory.LOGO,
        id,
        isDeleted: false,
        origin: ASSET_ORIGIN_GENERATED,
        parentBrandId: BRAND,
        parentType: AssetParent.BRAND,
        userId: USER,
        ...fields,
      });
    const liveAssets = () =>
      [...world.assets.values()]
        .filter((asset) => !asset.isDeleted)
        .map(({ id }) => id);

    it.each([
      [AssetCategory.LOGO, 'logos'],
      [AssetCategory.BANNER, 'banners'],
    ])('stores a %s in %s and tells its owner', async (category, folder) => {
      seedAsset(ASSET, { category });

      await processAsset();

      expect(world.files.get(ASSET)).toEqual({ folder, type: 'url', url: URL });
      expect(world.events).toEqual([
        {
          assetId: ASSET,
          category,
          id: ASSET,
          parentId: BRAND,
          parentType: AssetParent.BRAND,
          status: 'completed',
          userId: USER,
        },
      ]);
    });

    it('stores a platform banner at the size of its slot', async () => {
      seedAsset(ASSET, {
        category: AssetCategory.BANNER,
        kitSlot: BrandKitSlot.YOUTUBE_BANNER,
        mimeType: 'image/jpeg',
      });

      await processAsset();

      expect(world.files.get(ASSET)).toEqual({
        contentType: 'image/jpeg',
        data: { height: 1440, resizedFrom: URL, width: 2560 },
        folder: 'banners',
        type: 'buffer',
      });
    });

    it('tells nobody about an asset without an owner', async () => {
      seedAsset(ASSET, { userId: undefined });

      await processAsset();

      expect(world.files.has(ASSET)).toBe(true);
      expect(world.events).toEqual([]);
    });

    it('refuses a callback for an unknown asset', async () => {
      await expect(processAsset()).rejects.toThrow('Asset not found');
    });

    describe('that replace a brand logo', () => {
      beforeEach(() => {
        seedAsset(ASSET, { origin: ASSET_ORIGIN_GENERATION_PENDING });
        seedAsset('old logo');
        seedAsset('old primary logo', { kitSlot: BrandKitSlot.LOGO_PRIMARY });
        seedAsset('banner', { category: AssetCategory.BANNER });
        seedAsset('icon logo', { kitSlot: BrandKitSlot.LOGO_ICON });
        seedAsset('logo of another brand', { parentBrandId: 'brand-2' });
      });

      it('retire only the logo they replace', async () => {
        await processAsset();

        expect(world.assets.get(ASSET)?.origin).toBe(ASSET_ORIGIN_GENERATED);
        expect(liveAssets()).toEqual([
          ASSET,
          'banner',
          'icon logo',
          'logo of another brand',
        ]);
        expect(world.invalidated).toEqual([
          'brands',
          'links',
          'assets',
          'public',
          `brand:${BRAND}`,
        ]);
      });

      it('keep the current logo when the upload fails', async () => {
        world.faults.upload = true;

        await expect(processAsset()).rejects.toThrow('Upload failed');

        expect(liveAssets()).toHaveLength(6);
        expect(world.assets.get(ASSET)?.origin).toBe(
          ASSET_ORIGIN_GENERATION_PENDING,
        );
        expect(world.invalidated).toEqual([]);
        expect(world.events).toEqual([]);
      });
    });

    it('retire the previous logo of an organization', async () => {
      const logo = {
        parentBrandId: null,
        parentOrgId: ORG,
        parentType: AssetParent.ORGANIZATION,
      };
      seedAsset(ASSET, { ...logo, origin: ASSET_ORIGIN_GENERATION_PENDING });
      seedAsset('old logo', logo);
      seedAsset('logo of another organization', {
        ...logo,
        parentOrgId: 'org-2',
      });

      await processAsset();

      expect(liveAssets()).toEqual([ASSET, 'logo of another organization']);
      expect(world.invalidated).toEqual(['organizations']);
    });
  });
});
