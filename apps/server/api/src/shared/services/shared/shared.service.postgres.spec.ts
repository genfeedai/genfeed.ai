import { randomUUID } from 'node:crypto';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import {
  acceptanceDatabaseUrl,
  openAcceptanceDatabase,
  silentLogger,
} from '@api/collections/outliers/services/breakout-acceptance.world.fixture';
import { PromptsService } from '@api/collections/prompts/services/prompts.service';
import type { MediaDocumentsInput } from '@api/shared/services/shared/media-documents.types';
import { SharedService } from '@api/shared/services/shared/shared.service';
import {
  IngredientCategory,
  IngredientOrigin,
  IngredientStatus,
  MetadataExtension,
} from '@genfeedai/contracts';
import { BadRequestException } from '@nestjs/common';
import type { ModuleRef } from '@nestjs/core';
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');
vi.setConfig({ testTimeout: 60_000 });

const connectionString = acceptanceDatabaseUrl();

/** The rows a generation, upload or import leaves in PostgreSQL. */
describe.skipIf(!connectionString)('SharedService (PostgreSQL)', () => {
  const { close, db, prisma } = openAcceptanceDatabase(connectionString ?? '');
  afterAll(close);

  const providers = new Map<unknown, unknown>();
  const moduleRef = {
    get: (token: unknown) => {
      const provider = providers.get(token);
      if (!provider) throw new Error('Provider is not part of this test');
      return provider;
    },
  } as unknown as ModuleRef;
  providers.set(
    IngredientsService,
    new IngredientsService(prisma, silentLogger, moduleRef),
  );
  providers.set(MetadataService, new MetadataService(prisma, silentLogger));
  providers.set(PromptsService, new PromptsService(prisma, silentLogger));
  const service = new SharedService(moduleRef);

  type Owner = { brandId: string; organizationId: string; userId: string };
  let owner: Owner;
  let user: User;

  async function seedOwner(): Promise<Owner> {
    // Better Auth user ids are not entity ids; the service has to accept them.
    const userId = `Media_${randomUUID()}`;
    await db.user.create({ data: { handle: userId, id: userId } });
    const organization = await db.organization.create({
      data: {
        billingAccount: { create: {} },
        label: 'Media org',
        slug: `org-${randomUUID()}`,
        user: { connect: { id: userId } },
      },
    });
    const brand = await db.brand.create({
      data: {
        label: 'Media brand',
        organizationId: organization.id,
        slug: `brand-${randomUUID()}`,
        userId,
      },
    });
    return { brandId: brand.id, organizationId: organization.id, userId };
  }

  const seedIngredient = (
    { brandId, organizationId, userId }: Owner,
    version = 1,
  ) =>
    db.ingredient.create({
      data: {
        brandId,
        category: IngredientCategory.IMAGE,
        organizationId,
        userId,
        version,
      },
    });
  const seedPrompt = () =>
    db.prompt.create({
      data: {
        organizationId: owner.organizationId,
        original: 'A boxer',
        userId: owner.userId,
      },
    });

  /** Creates the documents and reads the stored ingredient back. */
  async function create(input: Partial<MediaDocumentsInput> = {}) {
    const { ingredientData, metadataData } = await service.createMediaDocuments(
      user,
      {
        category: IngredientCategory.IMAGE,
        origin: IngredientOrigin.GENERATED,
        ...input,
      },
    );
    const row = await db.ingredient.findUniqueOrThrow({
      include: { metadata: true, sources: { select: { id: true } } },
      where: { id: ingredientData.id },
    });
    expect(row.metadataId).toBe(metadataData.id);
    return row;
  }

  const countIngredients = () =>
    db.ingredient.count({ where: { organizationId: owner.organizationId } });
  const readMetadata = (label: string) =>
    db.metadata.findMany({ where: { label } });

  beforeEach(async () => {
    owner = await seedOwner();
    user = { ...owner, id: owner.userId } as unknown as User;
  });

  describe('createMediaDocuments', () => {
    it('stores the ingredient with its metadata, owner, prompt and sources', async () => {
      const prompt = await seedPrompt();
      const sources = [
        await seedIngredient(owner),
        await seedIngredient(owner),
      ];

      const row = await create({
        extension: MetadataExtension.JPG,
        generationPrompt: 'A boxer in a dark arena',
        generationSeed: 42,
        model: 'black-forest-labs/flux-schnell',
        promptId: prompt.id,
        sourceIds: sources.map(({ id }) => id),
      });

      expect(row).toMatchObject({
        ...owner,
        generationPrompt: 'A boxer in a dark arena',
        generationSeed: 42,
        isDefault: false,
        isDraftRender: false,
        metadata: {
          extension: MetadataExtension.JPG,
          isDeleted: false,
          label: 'A boxer in a dark arena',
          model: 'black-forest-labs/flux-schnell',
          promptId: prompt.id,
          seed: 42,
        },
        modelUsed: 'black-forest-labs/flux-schnell',
        origin: IngredientOrigin.GENERATED,
        promptId: prompt.id,
        status: IngredientStatus.PROCESSING,
        version: 1,
      });
      expect(row.sources.map(({ id }) => id).sort()).toEqual(
        sources.map(({ id }) => id).sort(),
      );
    });

    it.each([true, false])(
      'keeps the exact generation receipt, enhancement failed: %s',
      async (isEnhancementFailed) => {
        const generationHarness = {
          appliedPacks: [{ id: 'core-baseline', version: '1.0.0' }],
          brandId: owner.brandId,
          enhancedPrompt: 'Final provider prompt',
          isEnhancementFailed,
          originalPrompt: '  original\n',
          source: 'brand' as const,
          status: 'applied' as const,
        };

        expect(
          await create({
            generationHarness,
            generationPrompt: generationHarness.enhancedPrompt,
          }),
        ).toMatchObject({
          generationHarness,
          generationPrompt: 'Final provider prompt',
        });
      },
    );

    it('stores the brief compiler and the confirmed agent action', async () => {
      const generationSource =
        'generation-brief:v1:flux-schnell-capability@1:flux-schnell-image-compiler@1';
      const providerData = {
        compilerId: 'flux-schnell-image-compiler',
        status: 'compiled',
      };

      expect(
        await create({
          generationSource,
          providerData,
          sourceActionId: 'generation-card-1',
        }),
      ).toMatchObject({
        generationSource,
        providerData,
        sourceActionId: 'generation-card-1',
      });
    });

    it.each([
      IngredientOrigin.UPLOADED,
      IngredientOrigin.GENERATED,
      IngredientOrigin.IMPORTED,
    ])('stores the origin %s', async (origin) => {
      expect((await create({ origin })).origin).toBe(origin);
    });

    it('stores the draft flag', async () => {
      expect((await create({ isDraftRender: true })).isDraftRender).toBe(true);
    });

    it('labels the media with its prompt on one line', async () => {
      const row = await create({
        generationPrompt: 'SCENE:\nA boxer in a dark arena',
      });

      expect(row.metadata).toMatchObject({
        extension: MetadataExtension.JPEG,
        label: 'SCENE: A boxer in a dark arena',
      });
    });

    it.each([
      ['jpg', MetadataExtension.JPG],
      ['jpeg', MetadataExtension.JPEG],
      ['png', MetadataExtension.PNG],
      ['webp', MetadataExtension.WEBP],
      ['JPG', MetadataExtension.JPG],
    ])('stores the filename extension %s as %s', async (extension, stored) => {
      const row = await create({ extension: extension as MetadataExtension });

      expect(row.metadata?.extension).toBe(stored);
    });

    it('numbers a new version after its parent', async () => {
      const parent = await seedIngredient(owner, 5);

      expect(await create({ parentId: parent.id })).toMatchObject({
        parentId: parent.id,
        version: 6,
      });
    });

    it.each([
      ['an unsupported extension', { extension: 'exe' as MetadataExtension }],
      ['a malformed prompt id', { promptId: 'not-an-id' }],
    ])('refuses %s and stores nothing', async (_name, input) => {
      const label = `refused-${randomUUID()}`;

      await expect(create({ ...input, label })).rejects.toBeInstanceOf(
        BadRequestException,
      );

      expect(await countIngredients()).toBe(0);
      expect(await readMetadata(label)).toEqual([]);
    });

    it("names a source that belongs to another organization and doesn't store anything", async () => {
      const foreign = await seedIngredient(await seedOwner());
      const label = `refused-${randomUUID()}`;

      await expect(create({ label, sourceIds: [foreign.id] })).rejects.toThrow(
        `Reference media not found: ${foreign.id}`,
      );

      expect(await countIngredients()).toBe(0);
      expect(await readMetadata(label)).toEqual([]);
    });

    it('soft-deletes the metadata when the ingredient cannot be stored', async () => {
      const label = `orphan-${randomUUID()}`;

      await expect(create({ brandId: randomUUID(), label })).rejects.toThrow();

      expect(await countIngredients()).toBe(0);
      expect(await readMetadata(label)).toMatchObject([{ isDeleted: true }]);
    });
  });

  describe('hosted upload storage ceiling', () => {
    beforeEach(async () => {
      vi.stubEnv('NODE_ENV', 'test');
      vi.stubEnv('GENFEED_CLOUD', '1');
    });
    afterEach(() => {
      vi.unstubAllEnvs();
    });

    const UPLOAD = { origin: IngredientOrigin.UPLOADED };
    /** 27 uploads of 2 GB, just past the 50 GiB ceiling. */
    const fillStorage = () =>
      db.ingredient.createMany({
        data: Array.from({ length: 27 }, () => ({
          ...owner,
          category: IngredientCategory.VIDEO,
          fileSize: 2_000_000_000,
          origin: IngredientOrigin.UPLOADED,
        })),
      });

    it('refuses an upload at the ceiling and stores nothing', async () => {
      await fillStorage();
      const label = `refused-${randomUUID()}`;

      await expect(create({ ...UPLOAD, label })).rejects.toMatchObject({
        status: 413,
      });

      expect(await countIngredients()).toBe(27);
      expect(await readMetadata(label)).toEqual([]);
    });

    it('admits an upload under the ceiling', async () => {
      await create(UPLOAD);

      expect(await countIngredients()).toBe(1);
    });

    it('still admits generated media at the ceiling', async () => {
      await fillStorage();
      await create();

      expect(await countIngredients()).toBe(28);
    });

    it('has no ceiling on a self-hosted install', async () => {
      vi.stubEnv('GENFEED_CLOUD', '0');
      await fillStorage();
      await create(UPLOAD);

      expect(await countIngredients()).toBe(28);
    });
  });

  it('stores exactly the owner an internal caller names', async () => {
    const { ingredientData } = await service.createMediaDocumentsInternal({
      ...owner,
      category: IngredientCategory.VOICE,
      origin: IngredientOrigin.GENERATED,
    });

    expect(
      await db.ingredient.findUniqueOrThrow({
        include: { metadata: true },
        where: { id: ingredientData.id },
      }),
    ).toMatchObject({
      ...owner,
      metadata: { extension: MetadataExtension.MP3 },
    });
  });

  describe('updateDocuments', () => {
    const RESULT = 'https://cdn.example/media.jpg';

    async function createPending() {
      const documents = await service.createMediaDocuments(user, {
        category: IngredientCategory.IMAGE,
        origin: IngredientOrigin.GENERATED,
      });
      const complete = (promptId: string) =>
        service.updateDocuments(
          documents.metadataData,
          documents.ingredientData,
          RESULT,
          promptId,
        );
      const read = () =>
        db.ingredient.findUniqueOrThrow({
          include: { metadata: true },
          where: { id: documents.ingredientData.id },
        });
      return { complete, read };
    }

    it('completes both documents and links them with the prompt', async () => {
      const prompt = await seedPrompt();
      const { complete, read } = await createPending();

      await complete(` ${prompt.id} `);

      const row = await read();
      expect(row).toMatchObject({
        metadata: { promptId: prompt.id, result: RESULT },
        promptId: prompt.id,
        status: IngredientStatus.GENERATED,
      });
      expect(
        await db.prompt.findUniqueOrThrow({ where: { id: prompt.id } }),
      ).toMatchObject({ ingredientId: row.id });
    });

    it('refuses a malformed prompt id and changes nothing', async () => {
      const { complete, read } = await createPending();

      await expect(complete('not-an-id')).rejects.toBeInstanceOf(
        BadRequestException,
      );

      expect(await read()).toMatchObject({
        metadata: { promptId: null, result: '' },
        promptId: null,
        status: IngredientStatus.PROCESSING,
      });
    });
  });
});
