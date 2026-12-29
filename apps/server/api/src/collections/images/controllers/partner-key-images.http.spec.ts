/**
 * What a partner key does with images over HTTP (#9200). The admin service
 * mints the key, the real `ApiKeysService` finds it again, and the request
 * passes the real global `CombinedAuthGuard`, the role and credit guards and
 * the credit interceptor. Credits move in the real ledger on in-memory tables.
 * Only the provider and the stored model row are made up.
 */

import { BetterAuthGuard } from '@api/auth/better-auth/guards/better-auth.guard';
import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import {
  type CreditsWorld,
  createCreditsWorld,
  ACCOUNT as FOREIGN_ACCOUNT,
  BRAND as FOREIGN_BRAND,
  ORG as FOREIGN_ORG,
  NOW,
} from '@api/collections/credits/services/credits.world.testing';
import { GenerationQuoteGroupService } from '@api/collections/credits/services/generation-quote-group.service';
import { ContentEvaluationProjectionService } from '@api/collections/evaluations/services/content-evaluation-projection.service';
import { ImagesController } from '@api/collections/images/controllers/images.controller';
import { ImagesOperationsController } from '@api/collections/images/controllers/operations/images-operations.controller';
import type { CreateImageDto } from '@api/collections/images/dto/create-image.dto';
import { ImageGenerationService } from '@api/collections/images/services/image-generation.service';
import { ImageGenerationCreditsService } from '@api/collections/images/services/image-generation-credits.service';
import { resolveImageGenerationProvider } from '@api/collections/images/services/image-generation-provider.util';
import { ImagesService } from '@api/collections/images/services/images.service';
import { MembersService } from '@api/collections/members/services/members.service';
import type { ModelsService } from '@api/collections/models/services/models.service';
import { VotesService } from '@api/collections/votes/services/votes.service';
import {
  RequestContextMiddleware,
  type RequestWithContext,
} from '@api/common/middleware/request-context.middleware';
import { AdminOrganizationApiKeysService } from '@api/endpoints/admin/organization-api-keys/organization-api-keys.service';
import { ApiKeyAuthGuard } from '@api/helpers/guards/api-key/api-key.guard';
import { CombinedAuthGuard } from '@api/helpers/guards/combined-auth/combined-auth.guard';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { ModelsGuard } from '@api/helpers/guards/models/models.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { testModelCreditQuote } from '@api/helpers/utils/credits/model-billable-quote.fixture';
import { persistQuoteGroupDisposition } from '@api/helpers/utils/credits/persist-quote-group-completion.util';
import { testMediaTaskModel } from '@api/services/router/media-task-model.fixture';
import { MediaTaskModelService } from '@api/services/router/media-task-model.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { Row } from '@api/shared/testing/in-memory-tables';
import {
  BillingAccountOrganizationStatus,
  CreditReservationStatus,
  IngredientCategory,
  IngredientStatus,
  MemberRole,
} from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { setRuntimeMarginMultiplier } from '@genfeedai/pricing';
import { testId } from '@helpers/testing/test-id.helper';
import { LoggerService } from '@libs/logger/logger.service';
import { type INestApplication, UnauthorizedException } from '@nestjs/common';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';

vi.mock('@genfeedai/auth-client/server', () => ({
  isBetterAuthEnabled: () => false,
}));

// The role guard takes only real ids, so the partner's organization has its own.
const ORG = testId('org');
const ACCOUNT = testId('account');
const OWNER = testId('owner');
const BRAND = testId('brand');
const OTHER_BRAND = testId('otherbrand');

const OWN_IMAGE = testId('ownimage');
const OTHER_BRAND_IMAGE = testId('otherbrandimage');
const FOREIGN_IMAGE = testId('foreignimage');
const NEW_IMAGE = testId('newimage');

/** One flat-priced image. */
const PRICE = 10;
const MODEL = {
  category: 'IMAGE',
  cost: PRICE,
  isActive: true,
  isDeleted: false,
  key: MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA,
  provider: 'replicate',
};

const toOne = (table: string) => ({ from: `${table}Id`, table, to: 'id' });

describe('images and a partner key', () => {
  let app: INestApplication;
  let world: CreditsWorld;
  /** Runs once the credits are held; throw to make the provider fail. */
  let provider: () => void;
  let wallet: Row;
  let partnerKeys: AdminOrganizationApiKeysService;

  beforeEach(async () => {
    vi.stubEnv('GENFEED_CLOUD', '1');
    vi.stubEnv('NEXT_PUBLIC_GENFEED_CLOUD', undefined);
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    setRuntimeMarginMultiplier(1);
    provider = () => undefined;

    world = createCreditsWorld({
      relations: {
        ingredient: {
          brand: toOne('brand'),
          metadata: toOne('metadata'),
          organization: toOne('organization'),
          prompt: toOne('prompt'),
        },
      },
    });
    const { logger, prisma, seed, service: credits } = world;
    seed('billingAccount', { id: ACCOUNT });
    seed('organization', {
      billingAccountId: ACCOUNT,
      id: ORG,
      userId: OWNER,
    });
    seed('billingAccountOrganization', {
      billingAccountId: ACCOUNT,
      organizationId: ORG,
      status: BillingAccountOrganizationStatus.LINKED,
    });
    seed('organizationSetting', {
      hasEverHadCredits: false,
      organizationId: ORG,
    });
    wallet = seed('creditBalance', {
      balance: 100,
      billingAccountId: ACCOUNT,
      organizationId: ORG,
    });
    seed('brand', { id: BRAND, organizationId: ORG });
    seed('brand', { id: OTHER_BRAND, organizationId: ORG });
    for (const [id, organizationId, brandId] of [
      [OWN_IMAGE, ORG, BRAND],
      [OTHER_BRAND_IMAGE, ORG, OTHER_BRAND],
      [FOREIGN_IMAGE, FOREIGN_ORG, FOREIGN_BRAND],
    ]) {
      seed('ingredient', {
        brandId,
        category: IngredientCategory.IMAGE,
        id,
        organizationId,
        status: IngredientStatus.GENERATED,
      });
    }

    const redis = { getPublisher: () => null };
    const apiKeys = new ApiKeysService(
      prisma,
      logger,
      { get: () => undefined, isProduction: false } as never,
      redis as never,
      { invalidate: async () => undefined } as never,
      // Membership has its own specs; the key's owner stays a member here.
      { isActiveMember: async () => true } as never,
    );
    partnerKeys = new AdminOrganizationApiKeysService(prisma, apiKeys);

    const models = {
      findOne: async () => MODEL,
    } as unknown as ModelsService;
    const byok = { resolveApiKey: async () => undefined };
    const quotes = testModelCreditQuote(models);
    const quoteGroups = new GenerationQuoteGroupService(
      credits,
      prisma,
      logger,
    );
    const imageCredits = new ImageGenerationCreditsService(
      credits,
      models,
      {
        providerFor: resolveImageGenerationProvider,
        supports: () => true,
      } as never,
      byok as never,
      quotes,
      { buildPrompt: async () => undefined } as never,
    );
    // The billing steps of `ImageGenerationService`, without its provider.
    const generateImage = async (
      user: AuthenticatedUser,
      dto: CreateImageDto,
      httpRequest: RequestWithContext,
    ) => {
      await imageCredits.ensureDeferredCredits(
        dto,
        MODEL.key,
        user.organizationId,
        httpRequest,
      );
      provider();
      world.seed('ingredient', {
        brandId: user.brandId,
        category: IngredientCategory.IMAGE,
        generationBilling: null,
        id: NEW_IMAGE,
        organizationId: user.organizationId,
        status: IngredientStatus.PROCESSING,
        userId: user.userId,
      });
      await quoteGroups.bindOutput(httpRequest as never, NEW_IMAGE);
      return { data: { id: NEW_IMAGE, type: 'ingredient' } };
    };

    const module = await Test.createTestingModule({
      controllers: [ImagesController, ImagesOperationsController],
      providers: [
        ApiKeyAuthGuard,
        { provide: ApiKeysService, useValue: apiKeys },
        {
          provide: BetterAuthGuard,
          useValue: {
            canActivate: () => {
              throw new UnauthorizedException();
            },
          },
        },
        {
          provide: RequestContextMiddleware,
          useValue: { hydrate: async () => undefined },
        },
        { provide: PrismaService, useValue: prisma },
        { provide: LoggerService, useValue: logger },
        // A partner key belongs to the owner of the organization.
        {
          provide: MembersService,
          useValue: {
            findOne: async () => ({ role: { key: MemberRole.OWNER } }),
          },
        },
        { provide: MediaTaskModelService, useValue: testMediaTaskModel() },
        ImagesService,
        {
          provide: ContentEvaluationProjectionService,
          useValue: { attachToItem: async (item: unknown) => item },
        },
        // Nobody voted on these images.
        {
          provide: VotesService,
          useValue: { findOneSelect: async () => null },
        },
        { provide: ImageGenerationService, useValue: { generateImage } },
        { provide: APP_GUARD, useClass: CombinedAuthGuard },
      ],
    })
      .useMocker(() => ({}))
      .overrideGuard(CreditsGuard)
      .useValue(
        new CreditsGuard(
          {} as never,
          new Reflector(),
          credits,
          models,
          byok as never,
          logger,
          quotes,
        ),
      )
      .overrideGuard(ModelsGuard)
      .useValue({ canActivate: () => true })
      .overrideInterceptor(CreditsInterceptor)
      .useValue(
        new CreditsInterceptor({} as never, credits, logger, quoteGroups),
      )
      .compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  /** Mints a partner key and answers with a client that signs in with it. */
  const partner = async (allowedBrandIds?: string[]) => {
    const { key } = await partnerKeys.mintPartnerKey(ORG, {
      allowedBrandIds,
      label: 'Partner',
      operatorUserId: testId('operator'),
    });
    const send = (method: 'delete' | 'get' | 'post', path: string) =>
      request(app.getHttpServer())
        [method](path)
        .set('Authorization', `Bearer ${key}`);
    return {
      generate: () => send('post', '/images').send({ text: 'A red chair' }),
      read: (id: string) => send('get', `/images/${id}`),
      remove: (id: string) => send('delete', `/images/${id}`),
    };
  };

  const balances = () =>
    Object.fromEntries(
      world
        .rows('creditBalance')
        .map(({ balance, billingAccountId, heldAmount }) => [
          billingAccountId,
          { balance, heldAmount },
        ]),
    );
  const image = (id: string) =>
    world.rows('ingredient').find((row) => row.id === id);

  describe('credits', () => {
    it('holds the price in the wallet of the key organization only', async () => {
      const response = await (await partner()).generate();

      expect(response.status).toBe(201);
      expect(world.rows('creditReservation')).toEqual([
        expect.objectContaining({
          actorUserId: OWNER,
          amount: PRICE,
          billingAccountId: ACCOUNT,
          organizationId: ORG,
          status: CreditReservationStatus.RESERVED,
        }),
      ]);
      expect(balances()).toEqual({
        [ACCOUNT]: { balance: 100, heldAmount: PRICE },
        [FOREIGN_ACCOUNT]: { balance: 100, heldAmount: 0 },
      });
    });

    it('charges the organization once when the image is ready', async () => {
      await (await partner()).generate().expect(201);
      const { prisma, service } = world;
      const quoteGroups = new GenerationQuoteGroupService(
        service,
        prisma,
        world.logger,
      );

      await persistQuoteGroupDisposition(
        prisma,
        { id: NEW_IMAGE, organizationId: ORG },
        { s3Key: 'images/new.png', status: IngredientStatus.GENERATED },
      );
      await quoteGroups.reconcileOutput(NEW_IMAGE, ORG);
      await quoteGroups.reconcileOutput(NEW_IMAGE, ORG);

      expect(balances()).toEqual({
        [ACCOUNT]: { balance: 100 - PRICE, heldAmount: 0 },
        [FOREIGN_ACCOUNT]: { balance: 100, heldAmount: 0 },
      });
      expect(world.rows('creditTransaction')).toEqual([
        expect.objectContaining({
          billingAccountId: ACCOUNT,
          organizationId: ORG,
        }),
      ]);
    });

    it('gives the credits back when the provider refuses the request', async () => {
      provider = () => {
        throw new Error('Provider unavailable');
      };

      await (await partner()).generate().expect(500);

      expect(balances()[ACCOUNT]).toEqual({ balance: 100, heldAmount: 0 });
      expect(world.rows('creditTransaction')).toEqual([]);
    });

    it('stops before the provider when the organization cannot pay', async () => {
      Object.assign(wallet, { balance: PRICE - 1 });
      let isProviderCalled = false;
      provider = () => {
        isProviderCalled = true;
      };

      await (await partner()).generate().expect(402);

      expect(isProviderCalled).toBe(false);
      expect(world.rows('creditReservation')).toEqual([]);
      expect(balances()[ACCOUNT]).toEqual({
        balance: PRICE - 1,
        heldAmount: 0,
      });
    });

    it('bills a brand-limited key under its own brand', async () => {
      await (await partner([OTHER_BRAND])).generate().expect(201);

      expect(world.rows('creditReservation')).toEqual([
        expect.objectContaining({ brandId: OTHER_BRAND, organizationId: ORG }),
      ]);
    });
  });

  describe('scoping', () => {
    it('reads an image of its organization', async () => {
      const response = await (await partner()).read(OWN_IMAGE);

      expect(response.status).toBe(200);
      expect(response.body.data.id).toBe(OWN_IMAGE);
    });

    it.each([
      ['another organization', undefined, FOREIGN_IMAGE],
      ['a brand outside its list', [BRAND], OTHER_BRAND_IMAGE],
      ['another organization, with a brand list', [BRAND], FOREIGN_IMAGE],
    ])(
      'answers 404 for an image of %s and leaves it alone',
      async (_case, allowedBrandIds, id) => {
        const client = await partner(allowedBrandIds);

        await client.read(id).expect(404);
        await client.remove(id).expect(404);

        expect(image(id)?.isDeleted).toBe(false);
      },
    );

    it('reaches every brand of its organization without a brand list', async () => {
      await (await partner()).read(OTHER_BRAND_IMAGE).expect(200);
    });
  });
});
