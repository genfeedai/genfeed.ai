import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import type { MembersService } from '@api/collections/members/services/members.service';
import { OrganizationsIntegrationsController } from '@api/collections/organizations/controllers/organizations-integrations.controller';
import { SubscriptionsController } from '@api/collections/subscriptions/controllers/subscriptions.controller';
import { ROLES_KEY } from '@api/helpers/decorators/roles/roles.decorator';
import {
  RolesGuard,
  type RolesGuardRequest,
} from '@api/helpers/guards/roles/roles.guard';
import { MemberRole } from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Changing the paid plan and writing organization integrations are owner and
 * admin actions. A member with a read-only role must be refused by the guard,
 * not only by the UI.
 */
const ORGANIZATION_ID = testId('org-a');
const OWNER_ADMIN = [MemberRole.OWNER, MemberRole.ADMIN];
const OTHER_ROLES = Object.values(MemberRole).filter(
  (role) => !OWNER_ADMIN.includes(role),
);

const guardedHandlers = [
  {
    controller: SubscriptionsController,
    handler: SubscriptionsController.prototype.changePlan,
    name: 'subscription plan change',
  },
  {
    controller: SubscriptionsController,
    handler: SubscriptionsController.prototype.previewChange,
    name: 'subscription plan change preview',
  },
  {
    controller: OrganizationsIntegrationsController,
    handler: OrganizationsIntegrationsController.prototype.create,
    name: 'integration create',
  },
  {
    controller: OrganizationsIntegrationsController,
    handler: OrganizationsIntegrationsController.prototype.update,
    name: 'integration update',
  },
  {
    controller: OrganizationsIntegrationsController,
    handler: OrganizationsIntegrationsController.prototype.remove,
    name: 'integration delete',
  },
];

function request(): RolesGuardRequest {
  return {
    body: {},
    params: { organizationId: ORGANIZATION_ID },
    user: {
      organizationId: ORGANIZATION_ID,
      userId: testId('user-a'),
    } as unknown as AuthenticatedUser,
  } as unknown as RolesGuardRequest;
}

describe('plan change and organization integration writes: who may call them', () => {
  const members = { findOne: vi.fn() };
  let guard: RolesGuard;

  beforeEach(() => {
    members.findOne.mockReset();
    guard = new RolesGuard(
      new Reflector(),
      members as unknown as MembersService,
    );
  });

  const as = (role: MemberRole | null) =>
    members.findOne.mockResolvedValue(
      role === null ? null : { id: 'member-a', role: { key: role } },
    );

  it('runs the roles guard on both controllers', () => {
    expect(
      Reflect.getMetadata(GUARDS_METADATA, OrganizationsIntegrationsController),
    ).toContain(RolesGuard);
    expect(
      Reflect.getMetadata(GUARDS_METADATA, SubscriptionsController),
    ).toContain(RolesGuard);
  });

  it.each(guardedHandlers)(
    'limits the $name to owners and admins',
    ({ handler }) => {
      expect(Reflect.getMetadata(ROLES_KEY, handler)).toEqual(OWNER_ADMIN);
    },
  );

  it.each(OWNER_ADMIN)('lets an organization %s through', async (role) => {
    as(role);
    await expect(guard.assertRoles(request(), OWNER_ADMIN)).resolves.toBe(true);
  });

  it.each(OTHER_ROLES)('refuses an organization %s with 403', async (role) => {
    as(role);
    await expect(
      guard.assertRoles(request(), OWNER_ADMIN),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('refuses someone who is not a member of the organization', async () => {
    as(null);
    await expect(
      guard.assertRoles(request(), OWNER_ADMIN),
    ).rejects.toMatchObject({ status: 403 });
  });
});
