import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { ASSET_ORIGIN_GENERATION_PENDING } from '@api/collections/assets/constants/asset-origin.constant';
import { AssetsOperationsController } from '@api/collections/assets/controllers/operations/assets-operations.controller';
import type { GenerateAssetDto } from '@api/collections/assets/dto/generate-asset.dto';
import { AssetsService } from '@api/collections/assets/services/assets.service';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { TemplatesService } from '@api/collections/templates/services/templates.service';
import { ValidationException } from '@api/exceptions/validation.exception';
import type { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { CrunPromptBuilder } from '@api/services/prompt-builder/builders/crun-prompt.builder';
import { ReplicatePromptBuilder } from '@api/services/prompt-builder/builders/replicate-prompt.builder';
import { PromptBuilderService } from '@api/services/prompt-builder/prompt-builder.service';
import {
  GenerationKindAccessService,
  GenerationKindOffException,
} from '@api/shared/services/generation-kind-access/generation-kind-access.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
} from '@api/shared/testing/in-memory-tables';
import { AssetCategory, AssetParent, BrandKitSlot } from '@genfeedai/contracts';
import {
  CLOUD_QUALITY_IMAGE_MODEL_KEY,
  LOWEST_COST_IMAGE_MODEL_KEY,
} from '@genfeedai/contracts/constants';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import type { Request } from 'express';

vi.unmock('@genfeedai/prisma');

const ORG = 'cmorganization000000000000001';
const BRAND = 'cmbrand000000000000000001';
const USER_ID = 'cmuser0000000000000000001';

const user = {
  brandId: BRAND,
  id: 'user_123',
  organizationId: ORG,
  userId: USER_ID,
} as unknown as User;

const request = {
  originalUrl: '/api/assets',
  params: {},
  query: {},
} as unknown as Request;

type Dependency<Index extends number> = ConstructorParameters<
  typeof BrandsService
>[Index];

/** A collaborator that no path of this route reaches. */
const unused = <Service>(): Service => ({}) as unknown as Service;

/**
 * The route on the real asset, brand, template and prompt services, with
 * in-memory tables. Only the image provider is a stand-in.
 */
function createRoute({ isProduction = false } = {}) {
  const tables = createInMemoryTables();
  const prisma = asPrismaService(createInMemoryPrisma(tables) as object);
  const logger = createMockLogger();
  const config = asConfigService({ isProduction });
  const provider = {
    /** What each submitted generation was asked to make. */
    submissions: [] as { input: Record<string, unknown>; model: string }[],
    answer: async (): Promise<string | null> => 'generation-id',
  };
  tables.insert('brand', {
    description: 'Brand description',
    id: BRAND,
    label: 'Test Brand',
    organizationId: ORG,
    primaryColor: '#111111',
    secondaryColor: '#222222',
    text: 'Brand text',
  });

  const controller = new AssetsOperationsController(
    new GenerationKindAccessService(prisma),
    config,
    new AssetsService(prisma, logger),
    new BrandsService(
      prisma,
      logger,
      unused<Dependency<2>>(),
      unused<Dependency<3>>(),
      unused<Dependency<4>>(),
      unused<Dependency<5>>(),
      unused<Dependency<6>>(),
      unused<Dependency<7>>(),
      unused<Dependency<8>>(),
      unused<Dependency<9>>(),
      unused<Dependency<10>>(),
      unused<Dependency<11>>(),
      unused<Dependency<12>>(),
      unused<Dependency<13>>(),
      unused<Dependency<14>>(),
    ),
    logger,
    new PromptBuilderService(
      logger,
      new TemplatesService(
        prisma,
        unused(),
        unused(),
        logger,
        unused(),
        unused(),
      ),
      new ReplicatePromptBuilder(config),
      new CrunPromptBuilder(),
    ),
    {
      generateTextToImage: async (
        model: string,
        input: Record<string, unknown>,
      ) => {
        provider.submissions.push({ input, model });
        return provider.answer();
      },
    } as unknown as ReplicateService,
  );

  return {
    assets: () => tables.table('asset'),
    generate: (values: Partial<GenerateAssetDto> = {}, actor: User = user) =>
      controller.generate(request, actor, {
        category: AssetCategory.LOGO,
        model: 'test-model',
        parentId: BRAND,
        parentType: AssetParent.BRAND,
        text: 'A compass over a mountain',
        ...values,
      }),
    provider,
    tables,
  };
}

const BRAND_LINES =
  'Brand description. Primary color: #111111. Secondary color: #222222. Style: modern, clean, professional';

describe('AssetsOperationsController', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('stores a hidden placeholder for the brand and submits the banner to the provider', async () => {
    const route = createRoute();

    const response = await route.generate({
      category: AssetCategory.BANNER,
      text: 'Generate a banner',
    });

    expect(route.assets()).toEqual([
      expect.objectContaining({
        category: AssetCategory.BANNER,
        externalId: 'generation-id',
        isDeleted: false,
        kitSlot: BrandKitSlot.BANNER_MASTER,
        origin: ASSET_ORIGIN_GENERATION_PENDING,
        parentBrandId: BRAND,
        parentOrgId: ORG,
        userId: USER_ID,
      }),
    ]);
    expect(route.provider.submissions).toEqual([
      {
        input: expect.objectContaining({
          prompt: expect.stringContaining(
            `Generate a professional wide banner (1500x500, 3:1) for Test Brand. Generate a banner. ${BRAND_LINES}`,
          ),
        }),
        model: LOWEST_COST_IMAGE_MODEL_KEY,
      },
    ]);
    // The model has no 3:1 shape; what matters here is that it is not square.
    expect(route.provider.submissions[0].input.aspect_ratio).not.toBe('1:1');
    expect(response.data).toMatchObject({ id: route.assets()[0].id });
  });

  it('leaves the current banner in place while the new one is being made', async () => {
    const route = createRoute();
    const current = route.tables.insert('asset', {
      category: AssetCategory.BANNER,
      kitSlot: BrandKitSlot.BANNER_MASTER,
      parentBrandId: BRAND,
      parentOrgId: ORG,
    });

    await route.generate({ category: AssetCategory.BANNER });

    expect(current).toMatchObject({ isDeleted: false });
    expect(route.assets()).toHaveLength(2);
  });

  it('combines the typed prompt with the brand fields for a logo', async () => {
    const route = createRoute();

    await route.generate({ text: 'A compass over a mountain, flat vector' });

    expect(route.provider.submissions[0].input.prompt).toContain(
      `Generate a professional logo (1024x1024) for Test Brand. A compass over a mountain, flat vector. ${BRAND_LINES}`,
    );
    expect(route.provider.submissions[0].input).toMatchObject({
      aspect_ratio: '1:1',
    });
  });

  it('describes the logo variant the slot asks for', async () => {
    const route = createRoute();

    await route.generate({ kitSlot: BrandKitSlot.LOGO_ICON });

    expect(route.provider.submissions[0].input.prompt).toContain(
      'Generate a professional logo (1024x1024), as a compact icon mark with no text for Test Brand. A compass over a mountain.',
    );
    expect(route.assets()[0]).toMatchObject({
      kitSlot: BrandKitSlot.LOGO_ICON,
    });
  });

  it('uses the quality model on the production cloud', async () => {
    vi.stubEnv('GENFEED_CLOUD', 'true');
    const route = createRoute({ isProduction: true });

    await route.generate();

    expect(route.provider.submissions[0].model).toBe(
      CLOUD_QUALITY_IMAGE_MODEL_KEY,
    );
  });

  it('refuses a brand of another organization without storing or submitting anything', async () => {
    const route = createRoute();

    await expect(
      route.generate({}, { ...user, organizationId: 'cmorganization2' }),
    ).rejects.toMatchObject({ status: 404 });

    expect(route.assets()).toEqual([]);
    expect(route.provider.submissions).toEqual([]);
  });

  it('refuses to generate while the organization has images switched off', async () => {
    const route = createRoute();
    route.tables.insert('organizationSetting', {
      isGenerateImagesEnabled: false,
      organizationId: ORG,
    });

    await expect(route.generate()).rejects.toThrow(GenerationKindOffException);

    expect(route.assets()).toEqual([]);
    expect(route.provider.submissions).toEqual([]);
  });

  it('refuses a parent that is not a brand', async () => {
    const route = createRoute();

    await expect(
      route.generate({ parentType: AssetParent.ORGANIZATION }),
    ).rejects.toMatchObject({
      response: {
        detail: 'Logo and banner generation requires a brand parent',
      },
    });

    expect(route.assets()).toEqual([]);
  });

  it('refuses a category that is neither a logo nor a banner', async () => {
    const route = createRoute();

    await expect(
      route.generate({ category: AssetCategory.REFERENCE }),
    ).rejects.toMatchObject({ response: { detail: 'Invalid asset type' } });

    expect(route.assets()).toEqual([]);
    expect(route.provider.submissions).toEqual([]);
  });

  it('drops the placeholder when the provider returns no generation id', async () => {
    const route = createRoute();
    route.provider.answer = async () => null;

    await expect(route.generate()).rejects.toThrow(ValidationException);

    expect(route.assets()).toEqual([
      expect.objectContaining({ isDeleted: true }),
    ]);
  });

  it('drops the placeholder and passes the error on when the provider refuses', async () => {
    const route = createRoute();
    route.provider.answer = async () => {
      throw new Error('provider is down');
    };

    await expect(route.generate()).rejects.toThrow('provider is down');

    expect(route.assets()).toEqual([
      expect.objectContaining({ isDeleted: true }),
    ]);
  });
});
