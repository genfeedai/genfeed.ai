import { ModelsController } from '@api/collections/models/controllers/models.controller';
import { ModelsQueryDto } from '@api/collections/models/dto/models-query.dto';
import {
  adminUser,
  emptyPage,
  fieldValues,
  memberUser,
  sessionBrandId,
  sessionOrganizationId,
  targetOrganizationId,
  tenantReadQuery,
  tenantReadRequest,
} from '@api-test/helpers/tenant-read.fixture';
import { ModelLifecycle } from '@genfeedai/contracts';
import { ForbiddenException } from '@nestjs/common';

describe('ModelsController tenant reads (#6176)', () => {
  function setup() {
    const mock = vi.fn().mockResolvedValue(emptyPage());
    const controller = Object.create(
      ModelsController.prototype,
    ) as ModelsController;
    Object.assign(controller, {
      modelsService: {
        findAll: mock,
        // Red-model classification reads the same tenant rows (nothing red here).
        prisma: { model: { findMany: vi.fn().mockResolvedValue([]) } },
      },
      loggerService: { log: vi.fn(), warn: vi.fn(), error: vi.fn() },
      organizationSettingsService: {
        resolveEnabledModelIds: vi.fn().mockResolvedValue(['model-1']),
      },
    });
    return { controller, mock };
  }

  it('uses the target organization for a verified superadmin override', async () => {
    const { controller, mock } = setup();
    const user = adminUser;
    const query = tenantReadQuery(ModelsQueryDto, {
      organizationId: targetOrganizationId,
    });
    const request = tenantReadRequest(user, query);
    await controller.findAll(request, user, query);
    const read = mock.mock.calls[0]?.[0];
    expect(fieldValues(read, 'organizationId')).toContain(targetOrganizationId);
    expect(fieldValues(read, 'organizationId')).not.toContain(
      sessionOrganizationId,
    );
    expect(fieldValues(read, 'isDeleted')).not.toContain(true);
    expect(fieldValues(read, 'brandId')).not.toContain(sessionBrandId);
  });

  it('lists the models an organization turned off only when asked', async () => {
    const isEnabledFilter = { id: { in: ['model-1'] } };
    const read = async (query: ModelsQueryDto) => {
      const { controller, mock } = setup();
      await controller.findAll(
        tenantReadRequest(adminUser, query),
        adminUser,
        query,
      );
      return mock.mock.calls[0]?.[0].where;
    };

    const enabledOnly = await read(
      tenantReadQuery(ModelsQueryDto, { organizationId: targetOrganizationId }),
    );
    expect(enabledOnly.AND).toContainEqual(isEnabledFilter);

    const catalog = await read(
      tenantReadQuery(ModelsQueryDto, {
        includeDisabled: true,
        organizationId: targetOrganizationId,
      }),
    );
    expect(catalog.AND ?? []).not.toContainEqual(isEnabledFilter);
    expect(catalog.OR).toEqual([
      { organizationId: null },
      { organizationId: targetOrganizationId },
    ]);
  });

  it('rejects a member foreign organization before reading', async () => {
    const { controller, mock } = setup();
    const user = memberUser;
    const query = tenantReadQuery(ModelsQueryDto, {
      organizationId: targetOrganizationId,
    });
    const request = tenantReadRequest(user, query);
    await expect(controller.findAll(request, user, query)).rejects.toThrow(
      ForbiddenException,
    );
    expect(mock).not.toHaveBeenCalled();
  });

  it('keeps the session organization for a member without an override', async () => {
    const { controller, mock } = setup();
    const user = memberUser;
    const query = tenantReadQuery(ModelsQueryDto, {});
    const request = tenantReadRequest(user);
    await controller.findAll(request, user, query);
    expect(fieldValues(mock.mock.calls[0]?.[0], 'organizationId')).toContain(
      sessionOrganizationId,
    );
    expect(
      fieldValues(mock.mock.calls[0]?.[0], 'organizationId'),
    ).not.toContain(targetOrganizationId);
    expect(fieldValues(mock.mock.calls[0]?.[0], 'isDeleted')).not.toContain(
      true,
    );
  });

  it('hides retired models from a member but not from a superadmin', async () => {
    const retired = { lifecycle: { not: ModelLifecycle.RETIRED } };
    const member = setup();
    await member.controller.findAll(
      tenantReadRequest(memberUser),
      memberUser,
      tenantReadQuery(ModelsQueryDto, {}),
    );
    expect(member.mock.mock.calls[0]?.[0].where.AND).toContainEqual(retired);

    const admin = setup();
    const query = tenantReadQuery(ModelsQueryDto, {});
    await admin.controller.findAll(
      tenantReadRequest(adminUser, query),
      adminUser,
      query,
    );
    expect(admin.mock.mock.calls[0]?.[0].where.AND ?? []).not.toContainEqual(
      retired,
    );
  });
});
