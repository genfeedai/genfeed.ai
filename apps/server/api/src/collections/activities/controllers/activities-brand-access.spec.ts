import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { ActivitiesController } from '@api/collections/activities/controllers/activities.controller';
import { ActivitiesQueryDto } from '@api/collections/activities/dto/activities-query.dto';
import type { ActivitiesService } from '@api/collections/activities/services/activities.service';
import { MemberRole } from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import type { Request } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  isCloudDeployment: () => true,
}));
vi.mock('@api/helpers/utils/auth/auth.util', () => ({
  getIsSuperAdmin: () => false,
}));
vi.mock('@api/helpers/utils/response/response.util', () => ({
  serializeCollection: (
    _request: unknown,
    _serializer: unknown,
    data: unknown,
  ) => data,
}));

interface ActivityRow {
  brandId: string | null;
  entityModel: string;
  id: string;
  isDeleted: boolean;
  organizationId: string;
}

type Condition = Record<string, unknown>;

const rows: ActivityRow[] = [
  row('allowed-brand', 'brand-a', 'Post'),
  row('hidden-brand', 'brand-b', 'Post'),
  row('other-hidden-brand', 'brand-c', 'Ingredient'),
  row('credit-ledger', null, 'CreditTransaction'),
  row('org-level', null, 'Organization'),
  { ...row('other-org', 'brand-a', 'Post'), organizationId: 'org-2' },
];

function row(
  id: string,
  brandId: string | null,
  entityModel: string,
): ActivityRow {
  return {
    brandId,
    entityModel,
    id,
    isDeleted: false,
    organizationId: 'org-1',
  };
}

function matches(activity: ActivityRow, condition: Condition): boolean {
  return Object.entries(condition).every(([field, expected]) => {
    if (field === 'OR') {
      return (expected as Condition[]).some((branch) =>
        matches(activity, branch),
      );
    }
    if (field === 'AND') {
      return (expected as Condition[]).every((part) => matches(activity, part));
    }
    const actual = activity[field as keyof ActivityRow];
    if (expected && typeof expected === 'object' && 'in' in expected) {
      return (expected.in as unknown[]).includes(actual);
    }
    return actual === expected;
  });
}

// Behaves like the activities table for the filters this route can set.
const activitiesService = {
  attachDisplayContext: async (docs: ActivityRow[]) => docs,
  collapsePostActivities: async (docs: ActivityRow[]) => docs,
  foldGenerationCharges: async (docs: ActivityRow[]) => docs,
  countUnread: async (where: Condition) =>
    rows.filter((activity) => matches(activity, where)).length,
  findVisible: async ({ where }: { where: Condition }) => ({
    docs: rows.filter((activity) => matches(activity, where)),
  }),
};

function accessFor(role: MemberRole, brandIds: string[]): BrandAccessService {
  return new BrandAccessService(
    asPrismaService({
      member: {
        findFirst: vi.fn().mockResolvedValue({
          brands: brandIds.map((id) => ({ id })),
          role: { key: role },
        }),
      },
    }),
  );
}

function controllerFor(role: MemberRole, brandIds: string[]) {
  return new ActivitiesController(
    createMockLogger(),
    activitiesService as unknown as ActivitiesService,
    accessFor(role, brandIds),
  );
}

const member = {
  brandId: '',
  id: 'user-1',
  organizationId: 'org-1',
  userId: 'user-1',
} as AuthenticatedUser;

function query(fields: Partial<ActivitiesQueryDto> = {}) {
  return Object.assign(new ActivitiesQueryDto(), fields);
}

async function idsListedFor(
  controller: ActivitiesController,
  user: AuthenticatedUser,
  fields: Partial<ActivitiesQueryDto> = {},
) {
  const result = (await controller.findAll(
    {} as Request,
    query(fields),
    user,
  )) as unknown as { docs: ActivityRow[] };
  return result.docs.map((activity) => activity.id);
}

describe('activity feed brand access', () => {
  beforeEach(() => vi.clearAllMocks());

  it('hides activity from brands a restricted member cannot access in the organization feed', async () => {
    const controller = controllerFor(MemberRole.CREATOR, ['brand-a']);

    expect(await idsListedFor(controller, member)).toEqual(['allowed-brand']);
  });

  it('hides activity that belongs to no brand from a restricted member', async () => {
    const controller = controllerFor(MemberRole.CREATOR, ['brand-a']);

    expect(await idsListedFor(controller, member)).not.toContain(
      'credit-ledger',
    );
    expect(await idsListedFor(controller, member)).not.toContain('org-level');
  });

  it('returns no activity from a brand the member cannot access when they ask for it by id', async () => {
    const controller = controllerFor(MemberRole.CREATOR, ['brand-a']);

    expect(
      await idsListedFor(controller, member, { brandId: 'brand-b' }),
    ).toEqual([]);
  });

  it('does not let a stale active brand widen a restricted member to a brand they lost', async () => {
    const controller = controllerFor(MemberRole.CREATOR, ['brand-a']);

    expect(
      await idsListedFor(controller, { ...member, brandId: 'brand-b' }),
    ).toEqual([]);
  });

  it('shows a brand the member can access when they ask for it by id', async () => {
    const controller = controllerFor(MemberRole.CREATOR, ['brand-a']);

    expect(
      await idsListedFor(controller, member, { brandId: 'brand-a' }),
    ).toEqual(['allowed-brand']);
  });

  it('counts unread activity only inside the brands the member can access', async () => {
    const controller = controllerFor(MemberRole.CREATOR, ['brand-a']);

    const result = await controller.unreadCount({} as Request, query(), member);

    expect(result.unreadCount).toBe(1);
  });

  it('keeps every brand in the organization visible to an organization admin', async () => {
    const controller = controllerFor(MemberRole.ADMIN, []);

    expect(await idsListedFor(controller, member)).toEqual([
      'allowed-brand',
      'hidden-brand',
      'other-hidden-brand',
      'credit-ledger',
      'org-level',
    ]);
  });
});
