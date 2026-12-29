import { SuperAdminGuard } from '@api/common/guards/super-admin.guard';
import { WarmupPreparationService } from '@api/endpoints/admin/warmup-accounts/warmup-preparation.service';
import { WarmupPreviewsService } from '@api/endpoints/admin/warmup-accounts/warmup-previews.service';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { LoggerService } from '@libs/logger/logger.service';
import {
  isCrossOrgUnsafe,
  runWithTenantContext,
} from '@libs/prisma/tenant-context';
import { RequestMethod } from '@nestjs/common';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { Test, type TestingModule } from '@nestjs/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WarmupAccountsController } from './warmup-accounts.controller';
import { AdminWarmupAccountsService } from './warmup-accounts.service';

vi.mock('@api/helpers/decorators/user/current-user.decorator', () => ({
  CurrentUser:
    () => (_target: unknown, _key: string, descriptor: PropertyDescriptor) =>
      descriptor,
}));

vi.mock('@api/helpers/utils/response/response.util', () => ({
  serializeCollection: vi.fn(
    (_req: unknown, _serializer: unknown, data: unknown) => ({
      data,
      serialized: true,
    }),
  ),
  serializeSingle: vi.fn(
    (_req: unknown, _serializer: unknown, item: unknown) => ({
      data: item,
      serialized: true,
    }),
  ),
}));

vi.mock('@genfeedai/serializers', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@genfeedai/serializers')>();
  return {
    ...actual,
    WarmupAccountSerializer: {},
  };
});

const makeRequest = () => ({
  url: 'https://api.genfeed.ai/admin/warmup-accounts',
});

const makeUser = () => ({
  id: 'auth_provider_user_1',
  isSuperAdmin: false,
  userId: 'db_user_1',
});

const makeWarmupAccount = () => ({
  brandName: 'Acme',
  diagnostics: { steps: [] },
  id: 'warmup_1',
  leadEmail: 'lead@example.com',
  operatorUserId: 'db_user_1',
  organizationName: 'Acme Growth',
  status: 'INVITED',
});

describe('WarmupAccountsController', () => {
  let controller: WarmupAccountsController;

  const warmupAccountsService = {
    create: vi.fn(),
    get: vi.fn(),
    inspectInvitation: vi.fn(),
    list: vi.fn(),
    resendInvitation: vi.fn(),
    revokeInvitation: vi.fn(),
    sendInvitation: vi.fn(),
  };

  const preparationService = { prepare: vi.fn() };

  const previewsService = {
    extend: vi.fn(),
    listWithPreviews: vi.fn(),
    mint: vi.fn(),
    revoke: vi.fn(),
    withPreviews: vi.fn(),
  };

  const loggerService = {
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    previewsService.listWithPreviews.mockImplementation(
      async (accounts) => accounts,
    );
    previewsService.withPreviews.mockImplementation(async (account) => account);

    const module: TestingModule = await Test.createTestingModule({
      controllers: [WarmupAccountsController],
      providers: [
        {
          provide: AdminWarmupAccountsService,
          useValue: warmupAccountsService,
        },
        { provide: LoggerService, useValue: loggerService },
        { provide: WarmupPreparationService, useValue: preparationService },
        { provide: WarmupPreviewsService, useValue: previewsService },
      ],
    })
      .overrideGuard(SuperAdminGuard)
      .useValue({ canActivate: vi.fn().mockReturnValue(true) })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: vi.fn().mockReturnValue(true) })
      .compile();

    controller = module.get<WarmupAccountsController>(WarmupAccountsController);
  });

  it('requires the platform superadmin guard and no IP allowlist', () => {
    const guards = Reflect.getMetadata(
      GUARDS_METADATA,
      WarmupAccountsController,
    );

    expect(guards).toEqual([SuperAdminGuard]);
  });

  it('creates warm-up accounts with the local DB user id', async () => {
    const account = makeWarmupAccount();
    warmupAccountsService.create.mockResolvedValue(account);

    const dto = {
      brandName: 'Acme',
      leadEmail: 'lead@example.com',
      organizationName: 'Acme Growth',
    };

    const result = await controller.create(
      dto,
      makeUser() as never,
      makeRequest() as never,
    );

    expect(warmupAccountsService.create).toHaveBeenCalledWith('db_user_1', dto);
    expect(result).toMatchObject({ data: account, serialized: true });
  });

  it('rejects create requests when local DB user id is missing', async () => {
    await expect(
      controller.create(
        {
          brandName: 'Acme',
          leadEmail: 'lead@example.com',
          organizationName: 'Acme Growth',
        },
        { id: '', userId: '' } as never,
        makeRequest() as never,
      ),
    ).rejects.toThrow('Local user id is required');
  });

  it('serializes the paged list result so pagination links carry the totals', async () => {
    const account = makeWarmupAccount();
    const page = {
      docs: [account],
      hasNextPage: true,
      hasPrevPage: true,
      limit: 5,
      nextPage: 3,
      page: 2,
      pagingCounter: 6,
      prevPage: 1,
      totalDocs: 14,
      totalPages: 3,
    };
    warmupAccountsService.list.mockResolvedValue(page);

    const result = await controller.list(
      { limit: 5, page: 2 },
      makeRequest() as never,
    );

    expect(warmupAccountsService.list).toHaveBeenCalledWith({
      limit: 5,
      page: 2,
      skip: 5,
    });
    expect(result).toMatchObject({
      data: expect.objectContaining({ docs: [account], totalDocs: 14 }),
      serialized: true,
    });
  });

  it('defaults to the first page of 20 and caps the limit at 100', async () => {
    warmupAccountsService.list.mockResolvedValue({ docs: [] });

    await controller.list({}, makeRequest() as never);
    await controller.list({ limit: 1000 }, makeRequest() as never);

    expect(warmupAccountsService.list).toHaveBeenNthCalledWith(1, {
      limit: 20,
      page: 1,
      skip: 0,
    });
    expect(warmupAccountsService.list).toHaveBeenNthCalledWith(2, {
      limit: 100,
      page: 1,
      skip: 0,
    });
  });

  it('serializes detail responses', async () => {
    const account = makeWarmupAccount();
    warmupAccountsService.get.mockResolvedValue(account);

    const result = await controller.get('warmup_1', makeRequest() as never);

    expect(warmupAccountsService.get).toHaveBeenCalledWith('warmup_1');
    expect(result).toMatchObject({ data: account, serialized: true });
  });

  it('runs the private link actions as the signed-in operator', async () => {
    previewsService.mint.mockResolvedValue({ id: 'preview_1' });
    previewsService.revoke.mockResolvedValue({ id: 'preview_1' });
    previewsService.extend.mockResolvedValue({ id: 'preview_1' });
    const user = makeUser() as never;
    const request = makeRequest() as never;

    await controller.mintPreview(
      'warmup_1',
      { postIds: ['post_1'] },
      user,
      request,
    );
    await controller.revokePreview('warmup_1', 'preview_1', user, request);
    await controller.extendPreview(
      'warmup_1',
      'preview_1',
      { extendByDays: 7 },
      user,
      request,
    );

    expect(previewsService.mint).toHaveBeenCalledWith('warmup_1', 'db_user_1', {
      postIds: ['post_1'],
    });
    expect(previewsService.revoke).toHaveBeenCalledWith(
      'warmup_1',
      'preview_1',
      'db_user_1',
    );
    expect(previewsService.extend).toHaveBeenCalledWith(
      'warmup_1',
      'preview_1',
      'db_user_1',
      { extendByDays: 7 },
    );
  });

  it('declares invitation lifecycle routes before the :id wildcard', () => {
    const routes = (
      [
        'inspectInvitation',
        'sendInvitation',
        'resendInvitation',
        'revokeInvitation',
        'get',
      ] as const
    ).map((handler) => ({
      handler,
      method: Reflect.getMetadata(
        METHOD_METADATA,
        WarmupAccountsController.prototype[handler],
      ),
      path: Reflect.getMetadata(
        PATH_METADATA,
        WarmupAccountsController.prototype[handler],
      ),
    }));

    expect(routes).toEqual([
      {
        handler: 'inspectInvitation',
        method: RequestMethod.GET,
        path: ':id/invitation',
      },
      {
        handler: 'sendInvitation',
        method: RequestMethod.POST,
        path: ':id/invitation/send',
      },
      {
        handler: 'resendInvitation',
        method: RequestMethod.POST,
        path: ':id/invitation/resend',
      },
      {
        handler: 'revokeInvitation',
        method: RequestMethod.POST,
        path: ':id/invitation/revoke',
      },
      {
        handler: 'get',
        method: RequestMethod.GET,
        path: ':id',
      },
    ]);
  });

  it('inspects invitation lifecycle state through the serializer', async () => {
    const account = makeWarmupAccount();
    warmupAccountsService.inspectInvitation.mockResolvedValue(account);

    const result = await controller.inspectInvitation(
      'warmup_1',
      makeRequest() as never,
    );

    expect(warmupAccountsService.inspectInvitation).toHaveBeenCalledWith(
      'warmup_1',
    );
    expect(result).toMatchObject({ data: account, serialized: true });
  });

  it('sends invitations with the local DB user id', async () => {
    const account = makeWarmupAccount();
    warmupAccountsService.sendInvitation.mockResolvedValue(account);

    const result = await controller.sendInvitation(
      'warmup_1',
      makeUser() as never,
      makeRequest() as never,
    );

    expect(warmupAccountsService.sendInvitation).toHaveBeenCalledWith(
      'warmup_1',
      'db_user_1',
    );
    expect(result).toMatchObject({ data: account, serialized: true });
  });

  it('rejects send, resend, and revoke when local DB user id is missing', async () => {
    const user = { id: '', userId: '' } as never;
    const request = makeRequest() as never;

    await expect(
      controller.sendInvitation('warmup_1', user, request),
    ).rejects.toThrow('Local user id is required');
    await expect(
      controller.resendInvitation('warmup_1', user, request),
    ).rejects.toThrow('Local user id is required');
    await expect(
      controller.revokeInvitation('warmup_1', user, request),
    ).rejects.toThrow('Local user id is required');
  });

  it('resends and revokes invitations with the acting operator id', async () => {
    const account = makeWarmupAccount();
    warmupAccountsService.resendInvitation.mockResolvedValue(account);
    warmupAccountsService.revokeInvitation.mockResolvedValue(account);

    await controller.resendInvitation(
      'warmup_1',
      makeUser() as never,
      makeRequest() as never,
    );
    await controller.revokeInvitation(
      'warmup_1',
      makeUser() as never,
      makeRequest() as never,
    );

    expect(warmupAccountsService.resendInvitation).toHaveBeenCalledWith(
      'warmup_1',
      'db_user_1',
    );
    expect(warmupAccountsService.revokeInvitation).toHaveBeenCalledWith(
      'warmup_1',
      'db_user_1',
    );
  });

  it('runs every warm-up admin operation outside the operator tenant (CLOUD guard)', async () => {
    const seen: Record<string, boolean> = {};
    const record = (name: string) =>
      vi.fn(async () => {
        seen[name] = isCrossOrgUnsafe();
        return makeWarmupAccount();
      });
    warmupAccountsService.create = record('create');
    warmupAccountsService.get = record('get');
    warmupAccountsService.sendInvitation = record('send');
    warmupAccountsService.list = vi.fn(async () => {
      seen.list = isCrossOrgUnsafe();
      return { docs: [] };
    });
    preparationService.prepare = record('prepare');

    await runWithTenantContext({ organizationId: 'org_operator' }, async () => {
      await controller.create(
        { brandName: 'A', leadEmail: 'a@b.co', organizationName: 'A' },
        makeUser() as never,
        makeRequest() as never,
      );
      await controller.list({}, makeRequest() as never);
      await controller.get('warmup_1', makeRequest() as never);
      await controller.sendInvitation(
        'warmup_1',
        makeUser() as never,
        makeRequest() as never,
      );
      await controller.prepare(
        'warmup_1',
        {} as never,
        makeUser() as never,
        makeRequest() as never,
      );
    });

    expect(seen).toEqual({
      create: true,
      get: true,
      list: true,
      prepare: true,
      send: true,
    });
  });
});
