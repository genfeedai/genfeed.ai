import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { ActivitiesController } from '@api/collections/activities/controllers/activities.controller';
import { ActivitiesQueryDto } from '@api/collections/activities/dto/activities-query.dto';
import type { BulkUpdateActivitiesDto } from '@api/collections/activities/dto/bulk-update-activities.dto';
import type { UpdateActivityDto } from '@api/collections/activities/dto/update-activity.dto';
import { ActivitiesService } from '@api/collections/activities/services/activities.service';
import {
  activity,
  charge,
  chargeRow,
  generationRow,
  paidFor,
  type Row,
  table,
  video,
} from '@api/collections/activities/utils/activity-feed.fixture';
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
  serializeSingle: (_request: unknown, _serializer: unknown, data: unknown) =>
    data,
}));

const rows = [
  row('allowed-brand', 'brand-a', 'Post'),
  row('hidden-brand', 'brand-b', 'Post'),
  row('other-hidden-brand', 'brand-c', 'Ingredient'),
  row('credit-ledger', null, 'CreditTransaction'),
  row('org-level', null, 'Organization'),
  row('other-org', 'brand-a', 'Post', { organizationId: 'org-2' }),
];

function row(
  id: string,
  brandId: string | null,
  entityModel: string,
  extra: Row = {},
): Row {
  return {
    ...activity(id, 'post-published', { entityModel }),
    brandId,
    ...extra,
  };
}

const listed = (where: Row) => table(rows).findMany({ where });

// Behaves like the activities table for the filters this route can set.
const activitiesService = {
  attachDisplayContext: async (docs: Row[]) => docs,
  collapsePostActivities: async (docs: Row[]) => docs,
  countUnread: async (where: Row) => (await listed(where)).length,
  findAll: async ({ where }: { where: Row }) => ({ docs: await listed(where) }),
  foldGenerationCharges: async (docs: Row[]) => docs,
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

function controllerFor(
  role: MemberRole,
  brandIds: string[],
  service: unknown = activitiesService,
) {
  return new ActivitiesController(
    createMockLogger(),
    service as ActivitiesService,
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
  )) as unknown as { docs: Row[] };
  return result.docs.map(({ id }) => id);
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

  it('shows a charge alone when the row that stands for it is in a brand the member cannot access', async () => {
    const folded = row('charge', 'brand-a', 'CreditTransaction', {
      foldedIntoId: 'hidden-brand',
    });
    rows.push(folded);
    try {
      expect(
        await idsListedFor(
          controllerFor(MemberRole.CREATOR, ['brand-a']),
          member,
        ),
      ).toEqual(['allowed-brand', 'charge']);
      expect(
        await idsListedFor(controllerFor(MemberRole.ADMIN, []), member),
      ).not.toContain('charge');
    } finally {
      rows.pop();
    }
  });
});

describe('charges behind a generation a restricted member can see', () => {
  const generation = 'generation-video-1';

  const READ = { data: { isRead: true }, isRead: true };

  function activityRows(state: Row = READ): Row[] {
    const folded = { foldedIntoId: generation };
    return [
      { ...generationRow(video('video-1'), state) },
      { ...chargeRow('tx-own', { ...state, ...folded }) },
      { ...chargeRow('tx-brandless', { ...folded, brandId: null }) },
    ];
  }

  /** A read video whose own-brand charge is read, and its brandless one not. */
  function feedFor(
    role: MemberRole,
    brandIds: string[],
    activities = activityRows(),
  ) {
    const asset = video('video-1');
    const client = {
      $executeRaw: async () => 0,
      $transaction: async (work: (tx: unknown) => unknown): Promise<unknown> =>
        await work(client),
      activity: table(activities),
      creditTransaction: table([
        charge('tx-own', 70, paidFor('video-1')),
        charge('tx-brandless', 8, { ...paidFor('video-1'), brandId: null }),
      ]),
      ingredient: table([asset]),
    };
    const service = new ActivitiesService(
      asPrismaService(client),
      createMockLogger(),
    );
    vi.spyOn(service, 'attachDisplayContext').mockImplementation(
      async (docs) => docs,
    );
    return controllerFor(role, brandIds, service);
  }

  async function read(controller: ActivitiesController) {
    const { docs } = (await controller.findAll(
      {} as Request,
      query(),
      member,
    )) as unknown as { docs: Row[] };
    const { unreadCount } = await controller.unreadCount(
      {} as Request,
      query(),
      member,
    );
    const [row] = docs;
    return {
      chargeIds: row?.foldedActivityIds,
      credits: JSON.parse(String(row?.value)).credits,
      isRead: row?.isRead,
      unreadCount,
    };
  }

  it('keeps a charge of no brand out of their row, badge and search', async () => {
    const controller = feedFor(MemberRole.CREATOR, ['brand-1']);

    expect(await read(controller)).toEqual({
      chargeIds: ['charge-tx-own'],
      credits: 78,
      isRead: true,
      unreadCount: 0,
    });
    expect(
      await idsListedFor(controller, member, { search: 'tx-brandless' }),
    ).toEqual([]);
    expect(
      await idsListedFor(controller, member, { search: 'tx-own' }),
    ).toEqual([generation]);
  });

  it('shows all of it to an organization admin', async () => {
    const controller = feedFor(MemberRole.ADMIN, []);

    expect(await read(controller)).toEqual({
      chargeIds: ['charge-tx-own', 'charge-tx-brandless'],
      credits: 78,
      isRead: false,
      unreadCount: 1,
    });
    expect(
      await idsListedFor(controller, member, { search: 'tx-brandless' }),
    ).toEqual([generation]);
  });

  const markRead = {
    'one row': (controller: ActivitiesController) =>
      controller.update(
        {} as Request,
        generation,
        { isRead: true } as UpdateActivityDto,
        member,
      ),
    'several rows': (controller: ActivitiesController) =>
      controller.bulkUpdate(
        {} as Request,
        { ids: [generation], isRead: true } as BulkUpdateActivitiesDto,
        member,
      ),
  };

  it.each(Object.entries(markRead))(
    'leaves a charge they cannot read unread when they mark %s read',
    async (_name, mark) => {
      const activities = activityRows({});
      const controller = feedFor(MemberRole.CREATOR, ['brand-1'], activities);

      await mark(controller);

      expect(activities.map(({ data }) => (data as Row).isRead)).toEqual([
        true,
        true,
        undefined,
      ]);
      expect(
        await controller.unreadCount({} as Request, query(), member),
      ).toEqual({ unreadCount: 0 });
    },
  );

  it.each(Object.entries(markRead))(
    'marks every charge read when an organization admin marks %s read',
    async (_name, mark) => {
      const activities = activityRows({});

      await mark(feedFor(MemberRole.ADMIN, [], activities));

      expect(activities.map(({ data }) => (data as Row).isRead)).toEqual([
        true,
        true,
        true,
      ]);
    },
  );
});
