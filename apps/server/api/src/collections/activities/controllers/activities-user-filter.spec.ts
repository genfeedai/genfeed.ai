import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { ActivitiesController } from '@api/collections/activities/controllers/activities.controller';
import { ActivitiesQueryDto } from '@api/collections/activities/dto/activities-query.dto';
import type { ActivitiesService } from '@api/collections/activities/services/activities.service';
import {
  activity,
  type Row,
  table,
} from '@api/collections/activities/utils/activity-feed.fixture';
import { brandAccessFixture } from '@api/shared/testing/brand-access.fixture';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { Request } from 'express';
import { describe, expect, it, vi } from 'vitest';

const access = vi.hoisted(() => ({ isSuperAdmin: false }));

vi.mock('@api/helpers/utils/auth/auth.util', () => ({
  getIsSuperAdmin: () => access.isSuperAdmin,
}));
vi.mock('@api/helpers/utils/response/response.util', () => ({
  serializeCollection: (
    _request: unknown,
    _serializer: unknown,
    data: unknown,
  ) => data,
}));

const rows = [
  row('other-user-in-org-2', 'org-2', 'user-2'),
  row('third-user-in-org-2', 'org-2', 'user-3'),
  row('other-user-in-org-1', 'org-1', 'user-2'),
  row('caller-in-org-1', 'org-1', 'user-1'),
];

function row(id: string, organizationId: string, userId: string): Row {
  return { ...activity(id, 'post-published', {}), organizationId, userId };
}

// Behaves like the activities table for the filters this route can set.
const activitiesService = {
  attachDisplayContext: async (docs: Row[]) => docs,
  collapsePostActivities: async (docs: Row[]) => docs,
  findAll: async ({ where }: { where: Row }) => ({
    docs: await table(rows).findMany({ where }),
  }),
  foldGenerationCharges: async (docs: Row[]) => docs,
};

const controller = new ActivitiesController(
  createMockLogger(),
  activitiesService as unknown as ActivitiesService,
  brandAccessFixture(),
);
const operator = {
  brandId: '',
  id: 'operator',
  organizationId: 'org-operator',
  userId: 'operator',
} as AuthenticatedUser;
const member = {
  brandId: '',
  id: 'user-1',
  organizationId: 'org-1',
  userId: 'user-1',
} as AuthenticatedUser;

function listFor(user: AuthenticatedUser, userId: string) {
  return controller.findAll(
    {} as Request,
    Object.assign(new ActivitiesQueryDto(), { userId }),
    user,
  ) as unknown as Promise<{ docs: Row[] }>;
}

describe('activities user filter', () => {
  it("lists one user's activities across organizations for an operator", async () => {
    access.isSuperAdmin = true;

    const result = await listFor(operator, 'user-2');

    expect(result.docs.map((row) => row.id)).toEqual([
      'other-user-in-org-2',
      'other-user-in-org-1',
    ]);
  });

  it("keeps a member's list inside their organization", async () => {
    access.isSuperAdmin = false;

    const result = await listFor(member, 'user-2');

    expect(result.docs.map((row) => row.id)).toEqual([
      'other-user-in-org-1',
      'caller-in-org-1',
    ]);
  });
});
