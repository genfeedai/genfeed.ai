import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandedGenerationReceiptsController } from '@api/collections/branded-generation-receipts/controllers/branded-generation-receipts.controller';
import { verifyBrandAccess } from '@api/collections/brands/controllers/brand-access.helpers';
import { BrandsController } from '@api/collections/brands/controllers/brands.controller';
import { BrandsRelationshipsController } from '@api/collections/brands/controllers/relationships/brands-relationships.controller';
import type { BrandDocument } from '@api/collections/brands/schemas/brand.schema';
import { CredentialsPublishingController } from '@api/collections/credentials/controllers/credentials-publishing.controller';
import { AccountHealthService } from '@api/collections/credentials/services/account-health.service';
import { CreditsController } from '@api/collections/credits/controllers/credits.controller';
import { CreditTransactionsService } from '@api/collections/credits/services/credit-transactions.service';
import { ImportedSourcesController } from '@api/collections/imported-sources/controllers/imported-sources.controller';
import type { ImportedSourceRecord } from '@api/collections/imported-sources/services/imported-source-state';
import {
  importedSourceIdentityDigest,
  importedSourceRootId,
} from '@api/collections/imported-sources/services/imported-source-state';
import { ImportedSourcesService } from '@api/collections/imported-sources/services/imported-sources.service';
import { TENANT_READ_ACCOUNT_ROUTES } from '@api/collections/imported-sources/tenant-read-account.registry';
import { MembersController } from '@api/collections/members/controllers/members.controller';
import type { MembersService } from '@api/collections/members/services/members.service';
import { TemplatesController } from '@api/collections/templates/controllers/templates.controller';
import type { TemplatesService } from '@api/collections/templates/services/templates.service';
import type { RequestWithContext } from '@api/common/middleware/request-context.middleware';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { TenantContextInterceptor } from '@api/helpers/interceptors/tenant-context/tenant-context.interceptor';
import { buildPaginatedResult } from '@api/helpers/utils/paginated-result/paginated-result.util';
import { BrandedGenerationReceiptAccessService } from '@api/services/branded-generation-receipts/branded-generation-receipt-access.service';
import { brandAccessFixture } from '@api/shared/testing/brand-access.fixture';
import { findStoredBrand } from '@api/shared/testing/brand-store.fixture';
import { createInMemoryTables } from '@api/shared/testing/in-memory-tables';
import { CredentialPlatform, MemberRole } from '@genfeedai/contracts';
import type { ImportedSourceSnapshotInput } from '@genfeedai/contracts/api-types/contracts/imported-source.contract';
import type { JsonApiCollectionResponse } from '@genfeedai/contracts/interfaces';
import type { Prisma } from '@genfeedai/prisma';
import { testId } from '@helpers/testing/test-id.helper';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import type { ExecutionContext } from '@nestjs/common';
import { ForbiddenException } from '@nestjs/common';
import { PATH_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import type { Observable } from 'rxjs';
import { defer, firstValueFrom, of } from 'rxjs';

const originalOrg = testId('org');
const selectedOrg = testId('org', 2);
const user: AuthenticatedUser = {
  id: testId('user'),
  userId: testId('user'),
  organizationId: originalOrg,
  brandId: testId('brand'),
  isSuperAdmin: true,
};
function context(
  request: object,
  handler: (...args: never[]) => unknown,
): ExecutionContext {
  return {
    getHandler: () => handler,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}
const interceptor = new TenantContextInterceptor();
describe('account tenant read policies', () => {
  it('enumerates the settled 53 routes and 24 controllers with actual handler metadata', () => {
    expect(TENANT_READ_ACCOUNT_ROUTES).toHaveLength(53);
    expect(
      new Set(TENANT_READ_ACCOUNT_ROUTES.map((r) => r.controller)).size,
    ).toBe(24);
    expect(new Set(TENANT_READ_ACCOUNT_ROUTES.map((r) => r.route)).size).toBe(
      53,
    );
    for (const entry of TENANT_READ_ACCOUNT_ROUTES) {
      const controllerPaths = [
        Reflect.getMetadata(PATH_METADATA, entry.controller),
      ].flat() as string[];
      const handler = (
        entry.controller.prototype as unknown as Record<
          string,
          (...args: never[]) => unknown
        >
      )[entry.handler];
      const handlerPaths = [
        Reflect.getMetadata(PATH_METADATA, handler),
      ].flat() as string[];
      const routes = controllerPaths.flatMap((prefix) =>
        handlerPaths.map((suffix) =>
          `/v1/${prefix}/${suffix}`
            .replace(/\/+/g, '/')
            .replace(/\/$/, '')
            .replace(/:([A-Za-z0-9_]+)/g, '{$1}'),
        ),
      );
      expect(routes).toContain(entry.route);

      expect(
        Reflect.getMetadata(
          'genfeed.tenantReadPolicy',
          (
            entry.controller.prototype as unknown as Record<
              string,
              (...args: never[]) => unknown
            >
          )[entry.handler],
        ),
      ).toBe(entry.policy);
    }
  });
  for (const entry of TENANT_READ_ACCOUNT_ROUTES.filter(
    (r) => r.policy !== 'selected',
  )) {
    it(`${entry.route} refuses foreign scope before any handler call`, () => {
      const next = { handle: vi.fn(() => of('unexpected')) };
      expect(() =>
        interceptor.intercept(
          context(
            { method: 'GET', user, query: { organizationId: selectedOrg } },
            (
              entry.controller.prototype as unknown as Record<
                string,
                (...args: never[]) => unknown
              >
            )[entry.handler],
          ),
          next,
        ),
      ).toThrow(expect.objectContaining({ status: 403 }));
      expect(next.handle).not.toHaveBeenCalled();
    });
    it(`${entry.route} preserves absent/equal scope handler dispatch`, async () => {
      for (const query of [{}, { organizationId: originalOrg }]) {
        const next = { handle: vi.fn(() => of('original-handler')) };
        expect(
          await firstValueFrom(
            interceptor.intercept(
              context(
                { method: 'GET', user, query },
                (
                  entry.controller.prototype as unknown as Record<
                    string,
                    (...args: never[]) => unknown
                  >
                )[entry.handler],
              ),
              next,
            ),
          ),
        ).toBe('original-handler');
        expect(next.handle).toHaveBeenCalledOnce();
      }
    });
  }
  it('returns selected template rows while preserving the original principal', async () => {
    const rows = [
      {
        id: testId('template'),
        organizationId: originalOrg,
        label: 'original',
      },
      {
        id: testId('template', 2),
        organizationId: selectedOrg,
        label: 'selected',
      },
    ];
    const findAll = vi.fn(async (org: string) => ({
      docs: rows.filter((r) => r.organizationId === org),
    }));
    const controller = Object.assign(
      Object.create(TemplatesController.prototype),
      { templatesService: { findAll } as unknown as TemplatesService },
    ) as TemplatesController;
    const request = {
      method: 'GET',
      user,
      query: { organizationId: selectedOrg },
      originalUrl: '/v1/templates',
    } as unknown as RequestWithContext;
    const result = await firstValueFrom(
      interceptor.intercept(
        context(request, TemplatesController.prototype.findAll),
        { handle: () => defer(() => controller.findAll(request, user, {})) },
      ) as Observable<JsonApiCollectionResponse>,
    );
    expect(result.data.map((r) => r.id)).toEqual([rows[1].id]);
    expect(findAll).toHaveBeenCalledWith(selectedOrg, expect.anything());
    expect(user.organizationId).toBe(originalOrg);
  });
});

const selectedBrand = testId('brand', 2);
const requestFor = (
  query: Record<string, unknown> = { organizationId: selectedOrg },
): RequestWithContext =>
  ({
    method: 'GET',
    user,
    query,
    originalUrl: '/v1/account-test',
    context: {
      organizationId: originalOrg,
      brandId: user.brandId,
      userId: user.userId,
      isSuperAdmin: true,
      subscriptionTier: 'test',
      stripeSubscriptionStatus: 'active',
      hydratedAt: 0,
    },
  }) as unknown as RequestWithContext;
function instance<T extends object>(prototype: T, dependencies: object): T {
  return Object.assign(Object.create(prototype), dependencies) as T;
}
async function selected<T>(
  handler: (...args: never[]) => unknown,
  work: () => Promise<T> | T,
  request = requestFor(),
): Promise<T> {
  return firstValueFrom(
    interceptor.intercept(context(request, handler), {
      handle: () => defer(async () => work()),
    }) as Observable<T>,
  );
}
describe('account selected data and original authorization', () => {
  it.each(['findOne', 'findOneBySlug'] as const)(
    'Brands %s selects the target row and decorates only target relations',
    async (method) => {
      const rows = [
        {
          id: testId('brand'),
          organizationId: originalOrg,
          slug: 'original',
          label: 'original',
        },
        {
          id: selectedBrand,
          organizationId: selectedOrg,
          slug: 'selected',
          label: 'selected',
        },
      ] as BrandDocument[];
      const find = (where: object) => findStoredBrand(rows, where);
      const assets = vi.fn(async (brands: BrandDocument[]) => brands);
      const credentials = vi.fn(async () => []);
      const links = vi.fn(async () => []);
      const controller = instance(BrandsController.prototype, {
        brandsService: {
          brandAccessService: brandAccessFixture(),
          findOne: find,
          findOneBySlug: find,
          attachBrandKitAssetRelations: assets,
        },
        service: { findOne: find },
        credentialsService: { find: credentials },
        entityName: 'Brand',
        linksService: { find: links },
        serializer: null,
      });
      const request = requestFor();
      const result = await selected(BrandsController.prototype[method], () =>
        method === 'findOne'
          ? controller.findOne(request, user, selectedBrand)
          : controller.findOneBySlug(request, user, 'selected'),
      );
      // By-id uses the real BaseCRUD serializer field; slug uses the existing Brand serializer.
      const id = 'id' in result ? result.id : result.data?.id;
      expect(id).toBe(selectedBrand);
      expect(assets).toHaveBeenCalledWith([rows[1]], selectedOrg);
      expect(credentials).toHaveBeenCalledWith({
        brandId: selectedBrand,
        organizationId: selectedOrg,
        isDeleted: false,
      });
      expect(links).toHaveBeenCalledWith({
        brandId: selectedBrand,
        isDeleted: false,
      });
      expect(user.organizationId).toBe(originalOrg);
    },
  );
  it('the shared helper keeps default write callers on original identity inside selected ALS', async () => {
    const own = { id: user.brandId, organizationId: originalOrg };
    const target = { id: selectedBrand, organizationId: selectedOrg };
    const brands = [own, target] as BrandDocument[];
    const service: Parameters<typeof verifyBrandAccess>[0] = {
      brandAccessService: brandAccessFixture(),
      findOne: (where) => findStoredBrand(brands, where),
    };
    const reach = (brandId: string) =>
      selected(BrandsController.prototype.findOne, () =>
        verifyBrandAccess(service, brandId, user),
      );
    await expect(reach(user.brandId)).resolves.toBe(own);
    await expect(reach(selectedBrand)).rejects.toMatchObject({ status: 404 });
  });
  it('relationships analytics constrains brand, credential and aggregate queries to target rows', async () => {
    const findOne = (where: object) =>
      findStoredBrand(
        [{ id: selectedBrand, organizationId: selectedOrg }],
        where,
      );
    const countConnected = vi.fn(async (org: string, brand: string) =>
      org === selectedOrg && brand === selectedBrand ? 2 : 99,
    );
    const overview = vi.fn(async (org: string) => ({
      totalViews: org === selectedOrg ? 42 : 99,
      totalPosts: 2,
      viewsGrowth: 1,
    }));
    const controller = instance(BrandsRelationshipsController.prototype, {
      brandsService: { findOne },
      credentialsService: { countConnected },
      analyticsAggregationService: { getOverviewMetrics: overview },
    });
    const request = requestFor();
    const result = await selected(
      BrandsRelationshipsController.prototype.findBrandAnalytics,
      () => controller.findBrandAnalytics(request, selectedBrand, {}, user),
    );
    expect(result.data?.attributes).toMatchObject({
      totalCredentialsConnected: 2,
      totalViews: 42,
    });
    expect(countConnected).toHaveBeenCalledWith(selectedOrg, selectedBrand);
    expect(overview).toHaveBeenCalledWith(
      selectedOrg,
      selectedBrand,
      undefined,
      undefined,
    );
  });
  it('role-protected invitations keep owner/admin metadata and original principal while selecting target rows', async () => {
    const invitations = [
      { id: testId('invitation'), organizationId: originalOrg },
      { id: testId('invitation', 2), organizationId: selectedOrg },
    ];
    const listInvitations = vi.fn(async (org: string) => {
      const rows = invitations.filter((r) => r.organizationId === org);
      return buildPaginatedResult(rows, rows.length, 1, 20);
    });
    const controller = instance(MembersController.prototype, {
      invitationService: { listInvitations },
    });
    const result = await selected(
      MembersController.prototype.listInvitations,
      () =>
        controller.listInvitations(requestFor(), { limit: 20, page: 1 }, user),
    );
    expect((result as JsonApiCollectionResponse).data.map((r) => r.id)).toEqual(
      [invitations[1].id],
    );
    expect(
      Reflect.getMetadata('roles', MembersController.prototype.listInvitations),
    ).toEqual([MemberRole.OWNER, MemberRole.ADMIN]);
    expect(user.organizationId).toBe(originalOrg);
  });
  it('credit transaction data uses selected org and explicit query brand without rewriting hydrated context', async () => {
    const rows = [
      {
        id: testId('transaction'),
        organizationId: originalOrg,
        brandId: user.brandId,
      },
      {
        id: testId('transaction', 2),
        organizationId: selectedOrg,
        brandId: selectedBrand,
      },
    ];
    const transactions = vi.fn(
      async (
        org: string,
        _limit: number,
        _skip: number,
        filters: { brandId?: string },
      ) =>
        rows.filter(
          (r) => r.organizationId === org && r.brandId === filters.brandId,
        ),
    );
    const controller = instance(CreditsController.prototype, {
      creditTransactionsService: { getOrganizationTransactions: transactions },
    });
    const request = Object.assign(
      requestFor({ organizationId: selectedOrg, brandId: selectedBrand }),
      {
        context: {
          organizationId: originalOrg,
          brandId: user.brandId,
          isSuperAdmin: true,
          userId: user.userId,
          subscriptionTier: 'test',
          stripeSubscriptionStatus: 'active',
          hydratedAt: 0,
        },
      },
    );
    const result = await selected<JsonApiCollectionResponse>(
      CreditsController.prototype.listTransactions,
      () => controller.listTransactions(request, user, selectedBrand),
      request,
    );
    expect(result.data.map((r) => r.id)).toEqual([rows[1].id]);
    expect(transactions).toHaveBeenCalledWith(selectedOrg, 50, 0, {
      brandId: selectedBrand,
      category: undefined,
      source: undefined,
    });
    expect(request.context.organizationId).toBe(originalOrg);
  });
});

function importedDatabase() {
  const snapshot: ImportedSourceSnapshotInput = {
    kind: 'article',
    canonicalUrl: 'https://example.com/article',
    title: 'Selected source',
    capturedText: 'original snapshot',
    contentBasis: 'visible_selection',
  };
  const rows = [originalOrg, selectedOrg].map(
    (org, index): ImportedSourceRecord => {
      const brandId = index === 0 ? user.brandId : selectedBrand;
      const digest = importedSourceIdentityDigest(
        { organizationId: org, brandId },
        snapshot,
      );
      return {
        id: importedSourceRootId(digest),
        organizationId: org,
        brandId,
        version: 1,
        sourceActionId: `imported-source:v1:${digest}`,
        isDeleted: false,
        createdAt: new Date(),
        updatedAt: new Date(),
        providerData: {
          importedSource: {
            version: 1,
            identityDigest: digest,
            originIngredientId: importedSourceRootId(digest),
            captureRevision: 1,
            snapshot: {
              ...snapshot,
              capturedAt: new Date().toISOString(),
              captureSurface: 'extension',
              provenance: 'imported',
              evidenceAuthority: 'client_reported',
              host: 'example.com',
            },
          },
        },
      };
    },
  );
  const db = {
    brand: {
      findFirst: vi.fn(async (args: Prisma.BrandFindFirstArgs) => ({
        id: args.where?.id,
      })),
    },
    ingredient: {
      findFirst: vi.fn(
        async (args: Prisma.IngredientFindFirstArgs) =>
          rows.find(
            (row) =>
              row.id === args.where?.id &&
              row.organizationId === args.where?.organizationId &&
              row.brandId === args.where?.brandId,
          ) ?? null,
      ),
    },
  };
  return {
    rows,
    db,
    service: new ImportedSourcesService(asPrismaService(db)),
  };
}
describe('imported source explicit read scope', () => {
  it('actual controller and service return selected source; actual userId and service defaults survive', async () => {
    const { rows, db, service } = importedDatabase();
    const controller = new ImportedSourcesController(service);
    const scopeSpy = vi.spyOn(
      service as unknown as {
        scope: (
          u: AuthenticatedUser,
          brand: string,
          scope?: unknown,
        ) => { userId: string; organizationId: string };
      },
      'scope',
    );
    const result = await selected(ImportedSourcesController.prototype.get, () =>
      controller.get(requestFor(), user, selectedBrand, rows[1].id),
    );
    expect(result.data?.id).toBe(rows[1].id);
    expect(scopeSpy.mock.results[0].value).toMatchObject({
      userId: user.userId,
      organizationId: selectedOrg,
    });
    expect(db.ingredient.findFirst).toHaveBeenCalledWith({
      where: expect.objectContaining({
        id: rows[1].id,
        organizationId: selectedOrg,
        brandId: selectedBrand,
        isDeleted: false,
      }),
    });
    const ordinary = await selected(
      ImportedSourcesController.prototype.get,
      () => service.get(user, user.brandId, rows[0].id),
    );
    expect(ordinary.id).toBe(rows[0].id);
    expect(scopeSpy.mock.results[1].value).toMatchObject({
      userId: user.userId,
      organizationId: originalOrg,
    });
  });
  it('selected scope retains API credential refusal and missing real-userId validation before DB', async () => {
    for (const override of [
      { isApiKey: true },
      { apiKeyId: 'credential' },
      { userId: '' },
    ]) {
      const { rows, db, service } = importedDatabase();
      const controller = new ImportedSourcesController(service);
      await expect(
        selected(ImportedSourcesController.prototype.get, () =>
          controller.get(
            requestFor(),
            { ...user, ...override },
            selectedBrand,
            rows[1].id,
          ),
        ),
      ).rejects.toMatchObject({ status: 'userId' in override ? 400 : 403 });
      expect(db.brand.findFirst).not.toHaveBeenCalled();
      expect(db.ingredient.findFirst).not.toHaveBeenCalled();
    }
  });
});

describe('ordinary account owner and mutation behavior', () => {
  it('receipt list still executes actual active-member checks and refuses an inactive membership', async () => {
    const tables = createInMemoryTables({
      relations: {
        member: {
          brands: { from: 'id', isMany: true, table: 'brand', to: 'memberId' },
          organization: {
            from: 'organizationId',
            table: 'organization',
            to: 'id',
          },
          role: { from: 'roleId', table: 'role', to: 'id' },
        },
      },
    });
    const membership = {
      isActive: false,
      isDeleted: false,
      organizationId: originalOrg,
      roleId: 'admin',
      userId: user.userId,
    };
    tables.insert('organization', { id: originalOrg, isDeleted: false });
    tables.insert('brand', {
      id: user.brandId,
      isDeleted: false,
      organizationId: originalOrg,
    });
    tables.insert('role', { id: 'admin', isDeleted: false, key: 'admin' });
    tables.insert('member', membership);
    const tx = {
      organization: tables.model('organization'),
      brand: tables.model('brand'),
      member: tables.model('member'),
    };
    const access = new BrandedGenerationReceiptAccessService(
      brandAccessFixture(),
    );
    const list = vi.fn(
      async (actor: {
        organizationId: string;
        actorId: string;
        brandId: string;
      }) => {
        await access.assertBrand(
          actor,
          tx as unknown as Prisma.TransactionClient,
        );
        return { items: [], nextCursor: null };
      },
    );
    const controller = instance(BrandedGenerationReceiptsController.prototype, {
      receipts: { list },
    });
    const listReceipts = () =>
      selected(
        BrandedGenerationReceiptsController.prototype.list,
        () =>
          controller.list(requestFor({}), user, user.brandId, { limit: 10 }),
        requestFor({}),
      );
    await expect(listReceipts()).rejects.toBeInstanceOf(ForbiddenException);
    tables.insert('member', { ...membership, isActive: true });
    await expect(listReceipts()).resolves.toBeDefined();
  });
  it('ordinary credit baseline still invokes original get-or-create service behavior', async () => {
    const getOrCreateBalance = vi.fn(async (org: string) => ({
      id: testId('balance'),
      organizationId: org,
      amount: 0,
    }));
    const transactionRead = vi.fn(async () => null);
    const transactions = instance(CreditTransactionsService.prototype, {
      creditBalanceService: { getOrCreateBalance },
      prisma: { creditTransaction: { findFirst: transactionRead } },
      modelName: 'creditTransaction',
      logger: { debug: vi.fn(), error: vi.fn() },
    });
    const controller = instance(CreditsController.prototype, {
      creditTransactionsService: transactions,
    });
    await selected(
      CreditsController.prototype.getLastPurchaseBaseline,
      () => controller.getLastPurchaseBaseline(requestFor({}), user),
      requestFor({}),
    );
    expect(getOrCreateBalance).toHaveBeenCalledWith(originalOrg);
  });
  it('ordinary credential account-health retains the original account assessment mutation', async () => {
    const credentialId = testId('credential');
    const findMany = vi.fn(async () => [
      {
        id: credentialId,
        organizationId: originalOrg,
        brandId: user.brandId,
        platform: CredentialPlatform.TIKTOK,
        isConnected: true,
        warmupSignals: {},
        warmupThresholds: {},
      },
    ]);
    const groupBy = vi.fn(async (_query: Prisma.PostGroupByArgs) => []);
    const findEnrollments = vi.fn(async () => []);
    const executeRaw = vi.fn().mockResolvedValue(1);
    const health = new AccountHealthService(
      asPrismaService({
        $executeRaw: executeRaw,
        credential: { findMany },
        post: { groupBy },
        socialWarmupEnrollment: { findMany: findEnrollments },
      }),
    );
    const controller = instance(CredentialsPublishingController.prototype, {
      accountHealthService: health,
    });
    const result = await selected(
      CredentialsPublishingController.prototype.listBrandAccountHealth,
      () => controller.listBrandAccountHealth(user.brandId, user),
      requestFor({}),
    );
    expect(findMany).toHaveBeenCalledWith({
      orderBy: { createdAt: 'asc' },
      where: {
        organizationId: originalOrg,
        brandId: user.brandId,
        isConnected: true,
        isDeleted: false,
      },
    });
    expect(groupBy).toHaveBeenCalledTimes(2);
    for (const [query] of groupBy.mock.calls) {
      expect(query).toEqual(
        expect.objectContaining({
          where: expect.objectContaining({
            organizationId: originalOrg,
            credentialId: { in: [credentialId] },
            isDeleted: false,
          }),
        }),
      );
    }
    expect(findEnrollments).toHaveBeenCalledWith({
      include: {
        events: {
          where: {
            organizationId: originalOrg,
            brandId: user.brandId,
            isDeleted: false,
          },
        },
        signals: {
          where: {
            organizationId: originalOrg,
            brandId: user.brandId,
            isDeleted: false,
          },
        },
      },
      where: {
        organizationId: originalOrg,
        brandId: user.brandId,
        credentialId: { in: [credentialId] },
        isDeleted: false,
      },
    });
    expect(executeRaw).toHaveBeenCalledOnce();
    const [query, ...values] = executeRaw.mock.calls[0] as [
      TemplateStringsArray,
      ...unknown[],
    ];
    expect(query.join('$')).toContain('UPDATE "credentials"');
    expect(query.join('$')).toContain(
      'WHERE "id" = $\n        AND "organizationId" = $\n        AND "isDeleted" = false',
    );
    expect(values.slice(-2)).toEqual([credentialId, originalOrg]);
    expect(values).not.toContain(selectedOrg);
    expect(result).toEqual([
      expect.objectContaining({ credentialId, assessedAt: expect.any(String) }),
    ]);
  });
});

it('invitation role guard checks original membership and cannot invent selected membership', async () => {
  const findOne = vi.fn<MembersService['findOne']>().mockResolvedValue(null);
  const guard = new RolesGuard(new Reflector(), {
    findOne,
  } as unknown as MembersService);
  const principal = { ...user, isSuperAdmin: false };
  const request = {
    params: {},
    method: 'GET',
    user: principal,
    query: { organizationId: selectedOrg },
  };
  await expect(
    guard.canActivate(
      context(request, MembersController.prototype.listInvitations),
    ),
  ).rejects.toMatchObject({ status: 403 });
  expect(findOne).toHaveBeenCalledWith(
    {
      organizationId: originalOrg,
      userId: user.userId,
      isActive: true,
      isDeleted: false,
    },
    expect.any(Array),
  );
  expect(request.user).toBe(principal);
  expect(principal.organizationId).toBe(originalOrg);
});
