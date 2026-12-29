import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import type { UpdateMemberDto } from '@api/collections/members/dto/update-member.dto';
import { InvitationService } from '@api/collections/members/services/invitation.service';
import { MembersService } from '@api/collections/members/services/members.service';
import { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import { OrganizationsMembersController } from '@api/collections/organizations/controllers/organizations-members.controller';
import {
  ACTOR_MEMBER_ID,
  ACTOR_USER_ID,
  BRAND_ID,
  createMembersAccessWorld,
  FOREIGN_BRAND_ID,
  FOREIGN_MEMBER_ID,
  FOREIGN_ORG_ID,
  MEMBERS_ORG_ID,
  type MembersAccessWorld,
  roleIdOf,
  TARGET_MEMBER_ID,
} from '@api/collections/organizations/controllers/organizations-members-access.world.testing';
import { OrganizationsService } from '@api/collections/organizations/services/organizations.service';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { ApiKeyScope, MemberRole } from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import type { INestApplication } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import type { NextFunction, Request, Response } from 'express';
import request from 'supertest';

vi.unmock('@genfeedai/prisma');

const mutations: [string, UpdateMemberDto][] = [
  ['brandIds', { brandIds: [BRAND_ID] }],
  ['roleId', { roleId: roleIdOf(MemberRole.CREATOR) }],
  ['isActive', { isActive: false }],
  ['isDeleted', { isDeleted: true }],
];

// Authentication supplies a principal; the real controller metadata, RolesGuard
// and services decide the rest.
describe('Organization member mutations (real HTTP role guard)', () => {
  let app: INestApplication;
  let world: MembersAccessWorld;
  let principal: AuthenticatedUser;

  beforeEach(async () => {
    world = createMembersAccessWorld();
    principal = {
      brandId: BRAND_ID,
      id: ACTOR_USER_ID,
      organizationId: MEMBERS_ORG_ID,
      userId: ACTOR_USER_ID,
    };
    const { services } = world;
    const moduleRef = await Test.createTestingModule({
      controllers: [OrganizationsMembersController],
      providers: [
        RolesGuard,
        Reflector,
        { provide: BrandAccessService, useValue: services.brandAccess },
        { provide: MembersService, useValue: services.members },
        { provide: OrganizationsService, useValue: services.organizations },
        {
          provide: OrganizationSettingsService,
          useValue: services.organizationSettings,
        },
        { provide: BrandsService, useValue: services.brands },
        { provide: InvitationService, useValue: services.invitations },
        { provide: ConfigService, useValue: services.config },
        { provide: LoggerService, useValue: services.logger },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.use((req: Request, _res: Response, next: NextFunction) => {
      (req as Request & { user: AuthenticatedUser }).user = principal;
      runWithTenantContext(
        { organizationId: principal.organizationId as string },
        next,
      );
    });
    await app.init();
  });

  afterEach(async () => {
    await app?.close();
  });

  function patchMember(
    memberId: string,
    body: UpdateMemberDto,
    organizationId = MEMBERS_ORG_ID,
  ) {
    return request(app.getHttpServer())
      .patch(`/organizations/${organizationId}/members/${memberId}`)
      .send(body);
  }

  function invite(body: object, organizationId = MEMBERS_ORG_ID) {
    return request(app.getHttpServer())
      .post(`/organizations/${organizationId}/members`)
      .send({ email: 'new@example.com', ...body });
  }

  function actorBecomes(role: MemberRole) {
    world.actor.roleId = roleIdOf(role);
  }

  function expectNothingWritten(before: unknown) {
    expect(world.snapshot()).toEqual(before);
    expect(world.outbox).toEqual([]);
    expect(world.droppedAccess).toEqual([]);
  }

  describe.each([
    MemberRole.USER,
    MemberRole.CREATOR,
    MemberRole.ANALYTICS,
    MemberRole.SUPPORT,
  ])('ordinary %s member', (role) => {
    describe.each([
      ['self', ACTOR_MEMBER_ID],
      ['other', TARGET_MEMBER_ID],
    ])('%s target', (_target, memberId) => {
      it.each(mutations)('is refused a change of %s', async (_field, body) => {
        actorBecomes(role);
        const before = world.snapshot();
        const response = await patchMember(memberId, body).expect(403);
        expectNothingWritten(before);
        expect(JSON.stringify(response.body)).not.toContain(memberId);
        expect(JSON.stringify(response.body)).not.toContain(BRAND_ID);
      });
    });

    it('cannot learn whether a member exists', async () => {
      actorBecomes(role);
      await patchMember(testId('member', 99), { isActive: false }).expect(403);
    });

    it('cannot invite anybody', async () => {
      actorBecomes(role);
      const before = world.snapshot();
      await invite({ brandIds: [BRAND_ID] }).expect(403);
      expectNothingWritten(before);
    });
  });

  describe.each([MemberRole.OWNER, MemberRole.ADMIN])('%s manager', (role) => {
    beforeEach(() => actorBecomes(role));

    it('assigns a brand of the organization to a member', async () => {
      const response = await patchMember(TARGET_MEMBER_ID, {
        brandIds: [BRAND_ID, BRAND_ID],
      }).expect(200);
      expect(response.body.data.id).toBe(TARGET_MEMBER_ID);
      expect(world.brand.assignedMemberId).toBe(TARGET_MEMBER_ID);
      expect(world.droppedAccess).toEqual([world.target.userId]);
    });

    it.each([
      { scopes: [] },
      { scopes: [ApiKeyScope.VIDEOS_READ] },
      { scopes: ['*'] },
    ])(
      'is refused through an API key with scopes $scopes',
      async ({ scopes }) => {
        principal = { ...principal, isApiKey: true, scopes };
        const before = world.snapshot();
        await patchMember(TARGET_MEMBER_ID, {
          roleId: roleIdOf(MemberRole.CREATOR),
        }).expect(403);
        await invite({ brandIds: [BRAND_ID] }).expect(403);
        expectNothingWritten(before);
      },
    );

    it('may change roles through an admin-scoped API key', async () => {
      principal = { ...principal, isApiKey: true, scopes: [ApiKeyScope.ADMIN] };
      await patchMember(TARGET_MEMBER_ID, {
        roleId: roleIdOf(MemberRole.CREATOR),
      }).expect(200);
      expect(world.target).toMatchObject({
        roleId: roleIdOf(MemberRole.CREATOR),
        roleKey: MemberRole.CREATOR,
      });
    });
  });

  describe('an admin key limited to some brands', () => {
    beforeEach(() => {
      principal = {
        ...principal,
        allowedBrandIds: [BRAND_ID],
        isApiKey: true,
        scopes: [ApiKeyScope.ADMIN],
      };
    });

    it('may change a member who works in assigned brands', async () => {
      await patchMember(TARGET_MEMBER_ID, {
        roleId: roleIdOf(MemberRole.CREATOR),
      }).expect(200);
      expect(world.target.roleKey).toBe(MemberRole.CREATOR);
    });

    it('may not make somebody an admin of every brand', async () => {
      const before = world.snapshot();
      await patchMember(TARGET_MEMBER_ID, {
        roleId: roleIdOf(MemberRole.ADMIN),
      }).expect(403);
      expectNothingWritten(before);
    });

    it('may not invite an admin of every brand', async () => {
      const before = world.snapshot();
      await invite({ roleId: roleIdOf(MemberRole.ADMIN) }).expect(403);
      expectNothingWritten(before);
    });

    it('may not remove an admin of every brand', async () => {
      world.target.roleId = roleIdOf(MemberRole.ADMIN);
      const before = world.snapshot();
      await patchMember(TARGET_MEMBER_ID, { isDeleted: true }).expect(403);
      expectNothingWritten(before);
    });
  });

  it.each([
    ['missing', { userId: testId('user', 50) }],
    ['inactive', { isActive: false }],
    ['deleted', { isDeleted: true }],
    ['of another organization only', { organizationId: FOREIGN_ORG_ID }],
  ])('refuses an actor whose membership is %s', async (_state, change) => {
    Object.assign(world.actor, change);
    const before = world.snapshot();
    await patchMember(TARGET_MEMBER_ID, { isDeleted: true }).expect(403);
    await invite({ brandIds: [BRAND_ID] }).expect(403);
    expectNothingWritten(before);
  });

  it('refuses a manager who addresses another organization', async () => {
    const before = world.snapshot();
    await patchMember(
      FOREIGN_MEMBER_ID,
      { roleId: roleIdOf(MemberRole.CREATOR) },
      FOREIGN_ORG_ID,
    ).expect(403);
    await invite({ brandIds: [FOREIGN_BRAND_ID] }, FOREIGN_ORG_ID).expect(403);
    expectNothingWritten(before);
  });

  it.each(mutations)(
    'does not find a member of another organization to change %s',
    async (_field, body) => {
      const before = world.snapshot();
      await patchMember(FOREIGN_MEMBER_ID, body).expect(404);
      expectNothingWritten(before);
    },
  );

  // The guard judges the active organization only; a superadmin passes it.
  it('keeps even a superadmin to the active organization', async () => {
    principal = { ...principal, isSuperAdmin: true };
    const before = world.snapshot();
    await patchMember(
      FOREIGN_MEMBER_ID,
      { roleId: roleIdOf(MemberRole.CREATOR) },
      FOREIGN_ORG_ID,
    ).expect(404);
    await invite({ brandIds: [FOREIGN_BRAND_ID] }, FOREIGN_ORG_ID).expect(404);
    await request(app.getHttpServer())
      .get(`/organizations/${FOREIGN_ORG_ID}/members`)
      .expect(404);
    expectNothingWritten(before);
  });

  it('lists the members of the organization only', async () => {
    const response = await request(app.getHttpServer())
      .get(`/organizations/${MEMBERS_ORG_ID}/members`)
      .expect(200);

    const ids = response.body.data.map((member: { id: string }) => member.id);
    expect(ids.sort()).toEqual([ACTOR_MEMBER_ID, TARGET_MEMBER_ID].sort());
  });

  it('rejects a brand of another organization', async () => {
    const before = world.snapshot();
    await patchMember(TARGET_MEMBER_ID, {
      brandIds: [BRAND_ID, FOREIGN_BRAND_ID],
    }).expect(400);
    await invite({ brandIds: [FOREIGN_BRAND_ID] }).expect(400);
    expectNothingWritten(before);
  });

  it('rejects an unknown role before any write', async () => {
    const before = world.snapshot();
    await patchMember(TARGET_MEMBER_ID, { roleId: testId('role', 99) }).expect(
      400,
    );
    await invite({ roleId: testId('role', 99) }).expect(400);
    expectNothingWritten(before);
  });

  it('invites somebody into the organization with the chosen brands', async () => {
    await invite({ brandIds: [BRAND_ID] }).expect(201);
    expect(world.rows('invitation')).toEqual([
      expect.objectContaining({
        brandIds: [BRAND_ID],
        email: 'new@example.com',
        invitedByUserId: ACTOR_USER_ID,
        organizationId: MEMBERS_ORG_ID,
        redirectUrl: `https://app.test/login?org=${MEMBERS_ORG_ID}`,
        roleKey: MemberRole.USER,
      }),
    ]);
    expect(world.outbox).toHaveLength(1);
  });

  describe('owner membership', () => {
    function targetIsOwner() {
      world.target.roleId = roleIdOf(MemberRole.OWNER);
    }

    it('lets an owner restore a soft-deleted owner', async () => {
      actorBecomes(MemberRole.OWNER);
      targetIsOwner();
      world.target.isDeleted = true;
      await patchMember(TARGET_MEMBER_ID, { isDeleted: false }).expect(200);
      expect(world.target.isDeleted).toBe(false);
    });

    it('keeps restoring an active member harmless', async () => {
      actorBecomes(MemberRole.OWNER);
      await patchMember(TARGET_MEMBER_ID, { isDeleted: false }).expect(200);
      await patchMember(TARGET_MEMBER_ID, { isDeleted: false }).expect(200);
      expect(world.target.isDeleted).toBe(false);
    });

    it('keeps deleted members hidden from ordinary edits', async () => {
      actorBecomes(MemberRole.OWNER);
      world.target.isDeleted = true;
      const before = world.snapshot();
      await patchMember(TARGET_MEMBER_ID, { isActive: true }).expect(404);
      expectNothingWritten(before);
    });

    it('does not restore a member of another organization', async () => {
      actorBecomes(MemberRole.OWNER);
      world.foreign.isDeleted = true;
      const before = world.snapshot();
      await patchMember(FOREIGN_MEMBER_ID, { isDeleted: false }).expect(404);
      await patchMember(
        FOREIGN_MEMBER_ID,
        { isDeleted: false },
        FOREIGN_ORG_ID,
      ).expect(403);
      expectNothingWritten(before);
    });

    it.each(mutations.filter(([field]) => field !== 'brandIds'))(
      'refuses an admin changing the %s of an owner',
      async (_field, body) => {
        targetIsOwner();
        const before = world.snapshot();
        await patchMember(TARGET_MEMBER_ID, body).expect(403);
        expectNothingWritten(before);
      },
    );

    it('refuses an admin granting the owner role, to themselves or others', async () => {
      const roleId = roleIdOf(MemberRole.OWNER);
      const before = world.snapshot();
      await patchMember(ACTOR_MEMBER_ID, { roleId }).expect(403);
      await patchMember(TARGET_MEMBER_ID, { roleId }).expect(403);
      expectNothingWritten(before);
    });

    it('refuses the admin-scoped API key of an admin granting the owner role', async () => {
      principal = { ...principal, isApiKey: true, scopes: [ApiKeyScope.ADMIN] };
      const before = world.snapshot();
      await patchMember(TARGET_MEMBER_ID, {
        roleId: roleIdOf(MemberRole.OWNER),
      }).expect(403);
      expectNothingWritten(before);
    });

    it('refuses an admin restoring a soft-deleted owner', async () => {
      targetIsOwner();
      world.target.isDeleted = true;
      const before = world.snapshot();
      await patchMember(TARGET_MEMBER_ID, { isDeleted: false }).expect(403);
      expectNothingWritten(before);
    });

    it('still lets an admin assign brands to an owner', async () => {
      targetIsOwner();
      await patchMember(TARGET_MEMBER_ID, { brandIds: [BRAND_ID] }).expect(200);
      expect(world.brand.assignedMemberId).toBe(TARGET_MEMBER_ID);
    });

    it('lets an owner grant the owner role and change another owner', async () => {
      actorBecomes(MemberRole.OWNER);
      await patchMember(TARGET_MEMBER_ID, {
        roleId: roleIdOf(MemberRole.OWNER),
      }).expect(200);
      await patchMember(TARGET_MEMBER_ID, { isActive: false }).expect(200);
      expect(world.target).toMatchObject({
        isActive: false,
        roleKey: MemberRole.OWNER,
      });
    });

    it('refuses an admin inviting somebody as owner', async () => {
      const before = world.snapshot();
      await invite({ roleId: roleIdOf(MemberRole.OWNER) }).expect(403);
      expectNothingWritten(before);
    });

    it('lets an owner invite somebody as owner', async () => {
      actorBecomes(MemberRole.OWNER);
      await invite({ roleId: roleIdOf(MemberRole.OWNER) }).expect(201);
      expect(world.rows('invitation')).toEqual([
        expect.objectContaining({
          organizationId: MEMBERS_ORG_ID,
          roleKey: MemberRole.OWNER,
        }),
      ]);
    });
  });
});
