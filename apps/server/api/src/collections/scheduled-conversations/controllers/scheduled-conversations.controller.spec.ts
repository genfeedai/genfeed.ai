import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { ScheduledConversationsController } from '@api/collections/scheduled-conversations/controllers/scheduled-conversations.controller';
import { ScheduledConversationRunnerService } from '@api/collections/scheduled-conversations/services/scheduled-conversation-runner.service';
import {
  createLogger,
  createScheduledConversationStore,
} from '@api/collections/scheduled-conversations/services/scheduled-conversations.fixture';
import { ScheduledConversationsService } from '@api/collections/scheduled-conversations/services/scheduled-conversations.service';
import { runWithTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import { ForbiddenException, HttpException } from '@nestjs/common';
import type { Request } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  isCloudDeployment: () => false,
}));

const OWN_BRAND = 'cbrandown0001';
const FOREIGN_BRAND = 'cbrandother001';
const BRANDS = [
  { id: OWN_BRAND, isDeleted: false, organizationId: 'org-1' },
  { id: FOREIGN_BRAND, isDeleted: false, organizationId: 'org-2' },
];

function user(organizationId: string, brandId: string): AuthenticatedUser {
  return {
    brandId,
    id: `user-${organizationId}`,
    isApiKey: false,
    organizationId,
    scopes: [],
    userId: `user-${organizationId}`,
  };
}

const request = {
  originalUrl: '/v1/scheduled-conversations',
  protocol: 'https',
  get: () => 'api.genfeed.ai',
} as unknown as Request;

const SUNDAY_PLAN = {
  label: 'Weekly content plan',
  prompt: "Plan this week's content",
  schedule: '0 18 * * 0',
  timezone: 'Europe/Paris',
};

/**
 * Brand ownership is checked by the real BrandAccessService over a brand table
 * that holds a brand of each organization, so a refusal here is the live rule.
 */
describe('ScheduledConversationsController ownership', () => {
  let store: ReturnType<typeof createScheduledConversationStore>;
  let controller: ScheduledConversationsController;
  let turns: number;

  beforeEach(() => {
    store = createScheduledConversationStore();
    turns = 0;
    const prisma = {
      ...store.prisma,
      brand: {
        findFirst: vi.fn(
          async ({
            where,
          }: {
            where: {
              AND?: Array<Record<string, unknown>>;
              isDeleted: boolean;
              organizationId: string;
            };
          }) => {
            const clauses = where.AND ?? [];
            return (
              BRANDS.find(
                (brand) =>
                  brand.organizationId === where.organizationId &&
                  brand.isDeleted === where.isDeleted &&
                  clauses.every((clause) =>
                    Object.entries(clause).every(
                      ([key, value]) =>
                        (brand as Record<string, unknown>)[key] === value,
                    ),
                  ),
              ) ?? null
            );
          },
        ),
      },
    };
    const brandAccess = new BrandAccessService(prisma as never);
    const schedules = new ScheduledConversationsService(
      prisma as never,
      store.queue as never,
    );
    const runner = new ScheduledConversationRunnerService(
      prisma as never,
      createLogger() as never,
      schedules,
      {
        accept: vi.fn(async () => {
          turns += 1;
          return { executionId: 'exec-1', threadId: 'thread-1' };
        }),
      } as never,
      brandAccess,
      { assertAccess: vi.fn() } as never,
    );
    controller = new ScheduledConversationsController(
      schedules,
      runner,
      brandAccess,
    );
  });

  it('refuses a brand of another organization and stores nothing', async () => {
    await expect(
      controller.create(request, user('org-1', OWN_BRAND), {
        ...SUNDAY_PLAN,
        brandId: FOREIGN_BRAND,
      }),
    ).rejects.toThrow(ForbiddenException);

    expect(store.rows.size).toBe(0);
    expect(store.schedulers.size).toBe(0);
  });

  it('saves a schedule on a brand of the caller organization', async () => {
    const created = await controller.create(
      request,
      user('org-1', OWN_BRAND),
      SUNDAY_PLAN,
    );

    expect(created.data).toMatchObject({
      attributes: { brandId: OWN_BRAND, label: 'Weekly content plan' },
      type: 'scheduled-conversation',
    });
    expect(store.rows.size).toBe(1);
  });

  it('answers 404 to another organization for every route on the schedule', async () => {
    await controller.create(request, user('org-1', OWN_BRAND), SUNDAY_PLAN);
    const [row] = [...store.rows.values()];
    const outsider = user('org-2', FOREIGN_BRAND);

    const attempts = [
      controller.findOne(request, outsider, row.id),
      controller.update(request, outsider, row.id, { isEnabled: false }),
      controller.runNow(request, outsider, row.id),
      controller.remove(request, outsider, row.id),
    ];
    for (const attempt of attempts) {
      await expect(attempt).rejects.toSatisfy(
        (error: unknown) =>
          error instanceof HttpException && error.getStatus() === 404,
      );
    }
    expect(store.rows.get(row.id)).toMatchObject({
      isDeleted: false,
      isEnabled: true,
    });
    expect(turns).toBe(0);
  });

  it('reads the organization a superadmin selected, not their own', async () => {
    await controller.create(request, user('org-2', FOREIGN_BRAND), SUNDAY_PLAN);
    const [row] = [...store.rows.values()];
    const superadmin = { ...user('org-1', OWN_BRAND), isSuperAdmin: true };
    const override = {
      brandId: undefined,
      isOrganizationOverride: true,
      organizationId: 'org-2',
    };

    const list = await runWithTenantReadScope(override, () =>
      controller.findAll(request, superadmin),
    );
    const one = await runWithTenantReadScope(override, () =>
      controller.findOne(request, superadmin, row.id),
    );

    expect(list.data).toHaveLength(1);
    expect(one.data).toMatchObject({ id: row.id });
  });
});
