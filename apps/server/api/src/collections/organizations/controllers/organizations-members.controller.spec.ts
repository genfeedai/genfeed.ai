import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { brandAccessFixture } from '@api/shared/testing/brand-access.fixture';
import { delegateFindOneSelect } from '@api-test/mocks/service.mocks';

vi.mock('@api/helpers/utils/response/response.util', () => ({
  returnNotFound: vi.fn((type, id) => ({
    errors: [
      { detail: `${type} ${id} not found`, status: '404', title: 'Not Found' },
    ],
    statusCode: 404,
  })),
  serializeCollection: vi.fn((_req, _serializer, data) => data.docs || data),
  serializeSingle: vi.fn((_req, _serializer, data) => data),
}));

import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { InviteMemberDto } from '@api/collections/members/dto/invite-member.dto';
import { UpdateMemberDto } from '@api/collections/members/dto/update-member.dto';
import { InvitationService } from '@api/collections/members/services/invitation.service';
import { MembersService } from '@api/collections/members/services/members.service';
import { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import { OrganizationsMembersController } from '@api/collections/organizations/controllers/organizations-members.controller';
import { OrganizationsService } from '@api/collections/organizations/services/organizations.service';
import { RolesService } from '@api/collections/roles/services/roles.service';
import { SettingsService } from '@api/collections/settings/services/settings.service';
import { UsersService } from '@api/collections/users/services/users.service';
import { AccessBootstrapCacheService } from '@api/common/services/access-bootstrap-cache.service';
import { BetterAuthIdentityCacheService } from '@api/common/services/better-auth-identity-cache.service';
import { MembershipAccessCacheService } from '@api/common/services/membership-access-cache.service';
import { RequestContextCacheService } from '@api/common/services/request-context-cache.service';
import { UserAccessCacheService } from '@api/common/services/user-access-cache.service';
import { BaseQueryDto } from '@api/helpers/dto/base-query.dto';
import { MemberCreditsGuard } from '@api/helpers/guards/member-credits/member-credits.guard';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { tenantReadQuery } from '@api-test/helpers/tenant-read.fixture';
import { MemberRole } from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Test, TestingModule } from '@nestjs/testing';
import type { Request } from 'express';

const memberId = testId('member');
const userId = testId('user');
const organizationId = testId('org');
const roleId = testId('role');

describe('OrganizationsMembersController', () => {
  let controller: OrganizationsMembersController;
  let membersService: MembersService;
  let organizationsService: OrganizationsService;

  const mockMember = {
    id: memberId,
    createdAt: new Date(),
    isActive: true,
    isDeleted: false,
    organizationId,
    roleId,
    updatedAt: new Date(),
    userId,
  };

  const mockOrganization = {
    id: organizationId,
    isDeleted: false,
    name: 'Test Organization',
    userId,
  };

  const mockUser = {
    id: 'user_123',
    organizationId,
    userId,
  } as unknown as User;

  const mockLoggerService = {
    debug: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };

  const mockMembersService = {
    create: vi.fn(),
    findAll: vi.fn(),
    findOne: vi.fn(),
    findOneSelect: delegateFindOneSelect(),
    findMembershipRoleKey: vi.fn(),
    patch: vi.fn(),
    resolveRoleAssignment: vi.fn(),
  };

  const mockOrganizationsService = {
    findOne: vi.fn(),
    findOneSelect: delegateFindOneSelect(),
  };

  const mockOrganizationSettingsService = {};

  const mockRolesService = {
    findOne: vi.fn(),
    findOneSelect: delegateFindOneSelect(),
  };

  const mockSettingsService = {
    create: vi.fn(),
    findOne: vi.fn(),
    findOneSelect: delegateFindOneSelect(),
  };

  const mockUsersService = {
    create: vi.fn().mockResolvedValue({
      id: userId,
    }),
    findOne: vi.fn(),
    findOneSelect: delegateFindOneSelect(),
  };

  const mockConfigService = {
    get: vi.fn(),
  };

  const mockInvitationService = {
    createInvitation: vi.fn(),
  };

  const mockBrandsService = {
    findAll: vi.fn(),
    findOne: vi.fn(),
  };

  const mockRequestContextCacheService = {
    invalidateForUser: vi.fn().mockResolvedValue(undefined),
  };

  const mockAccessBootstrapCacheService = {
    invalidateForUser: vi.fn().mockResolvedValue(undefined),
  };

  const mockBetterAuthIdentityCacheService = {
    invalidateForUser: vi.fn().mockResolvedValue(undefined),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [OrganizationsMembersController],
      providers: [
        { provide: BrandAccessService, useValue: brandAccessFixture() },
        {
          provide: LoggerService,
          useValue: mockLoggerService,
        },
        {
          provide: MembersService,
          useValue: mockMembersService,
        },
        {
          provide: OrganizationsService,
          useValue: mockOrganizationsService,
        },
        {
          provide: OrganizationSettingsService,
          useValue: mockOrganizationSettingsService,
        },
        {
          provide: RolesService,
          useValue: mockRolesService,
        },
        {
          provide: SettingsService,
          useValue: mockSettingsService,
        },
        {
          provide: UsersService,
          useValue: mockUsersService,
        },
        {
          provide: ConfigService,
          useValue: mockConfigService,
        },
        {
          provide: InvitationService,
          useValue: mockInvitationService,
        },
        {
          provide: BrandsService,
          useValue: mockBrandsService,
        },
        {
          provide: RequestContextCacheService,
          useValue: mockRequestContextCacheService,
        },
        {
          provide: AccessBootstrapCacheService,
          useValue: mockAccessBootstrapCacheService,
        },
        {
          provide: BetterAuthIdentityCacheService,
          useValue: mockBetterAuthIdentityCacheService,
        },
        {
          provide: MembershipAccessCacheService,
          useValue: { invalidateForUser: vi.fn().mockResolvedValue(undefined) },
        },
        UserAccessCacheService,
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(MemberCreditsGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<OrganizationsMembersController>(
      OrganizationsMembersController,
    );
    membersService = module.get<MembersService>(MembersService);
    organizationsService =
      module.get<OrganizationsService>(OrganizationsService);
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('findAllMembers', () => {
    it('should return paginated members list', async () => {
      const mockData = {
        docs: [mockMember],
        limit: 10,
        page: 1,
        pages: 1,
        total: 1,
      };

      mockMembersService.findAll.mockResolvedValue(mockData);

      const request = {
        get: vi.fn().mockReturnValue('localhost'),
        originalUrl: '/organizations/123/members',
        protocol: 'http',
      } as unknown as Request;

      const result = await controller.findAllMembers(
        request,
        organizationId,
        tenantReadQuery(BaseQueryDto),
        mockUser,
      );

      expect(membersService.findAll).toHaveBeenCalled();
      expect(result).toBeDefined();
    });

    it('rejects a member list outside the authenticated organization', async () => {
      await expect(
        controller.findAllMembers(
          {} as Request,
          'another-organization',
          tenantReadQuery(BaseQueryDto),
          mockUser,
        ),
      ).rejects.toThrow('Organization not found');

      expect(membersService.findAll).not.toHaveBeenCalled();
    });
  });

  describe('inviteMember', () => {
    const inviteDto: InviteMemberDto = {
      email: 'test@example.com',
      firstName: 'Test',
      lastName: 'User',
    };

    it('should invite a member to organization', async () => {
      mockOrganizationsService.findOne.mockResolvedValue(mockOrganization);
      mockInvitationService.createInvitation.mockResolvedValue({
        email: inviteDto.email,
        id: 'inv_123',
        status: 'delivered',
      });

      const request = {
        seatsLimit: {
          current: 5,
          id: 'limit123',
        },
      } as unknown as Request;

      const result = await controller.inviteMember(
        request,
        organizationId,
        inviteDto,
        mockUser,
      );

      expect(organizationsService.findOne).toHaveBeenCalled();
      expect(mockInvitationService.createInvitation).toHaveBeenCalledWith(
        expect.objectContaining({
          defaultRoleKey: 'user',
          email: inviteDto.email,
          invitedByUserId: userId,
          organizationId,
          roleId: undefined,
        }),
      );
      expect(mockUsersService.findOne).not.toHaveBeenCalled();
      expect(mockUsersService.create).not.toHaveBeenCalled();
      expect(mockMembersService.create).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        email: inviteDto.email,
        id: 'inv_123',
        status: 'delivered',
      });
      expect(JSON.stringify(mockLoggerService.log.mock.calls)).not.toContain(
        inviteDto.email,
      );
    });

    it('returns the invitation with the invited brands once they belong to the organization', async () => {
      mockOrganizationsService.findOne.mockResolvedValue(mockOrganization);
      mockBrandsService.findAll.mockResolvedValue({
        docs: [{ id: 'brand_a' }, { id: 'brand_b' }],
      });
      mockInvitationService.createInvitation.mockImplementation(
        async (input: { brandIds: string[]; email: string }) => ({
          brandIds: input.brandIds,
          email: input.email,
          id: 'inv_123',
          status: 'delivered',
        }),
      );

      const result = await controller.inviteMember(
        {} as Request,
        organizationId,
        { ...inviteDto, brandIds: ['brand_a', 'brand_b', 'brand_a'] },
        mockUser,
      );

      expect(result).toMatchObject({
        brandIds: ['brand_a', 'brand_b'],
        id: 'inv_123',
      });
    });

    it('refuses an invitation that names a brand of another organization', async () => {
      mockOrganizationsService.findOne.mockResolvedValue(mockOrganization);
      mockBrandsService.findAll.mockResolvedValue({ docs: [] });

      await expect(
        controller.inviteMember(
          {} as Request,
          organizationId,
          { ...inviteDto, brandIds: ['brand_elsewhere'] },
          mockUser,
        ),
      ).rejects.toMatchObject({ status: 400 });
      expect(mockBrandsService.findAll).toHaveBeenCalledWith(
        {
          where: {
            id: { in: ['brand_elsewhere'] },
            isDeleted: false,
            organizationId,
          },
        },
        expect.anything(),
      );
      expect(mockInvitationService.createInvitation).not.toHaveBeenCalled();
    });

    describe('without any brand', () => {
      beforeEach(() => {
        vi.stubEnv('GENFEED_CLOUD', 'true');
        mockOrganizationsService.findOne.mockResolvedValue(mockOrganization);
        mockBrandsService.findOne.mockResolvedValue({ id: 'brand_a' });
        mockInvitationService.createInvitation.mockResolvedValue({
          id: 'inv_123',
        });
      });

      const invite = (dto: InviteMemberDto = inviteDto) =>
        controller.inviteMember({} as Request, organizationId, dto, mockUser);

      it('is refused for the default member role', async () => {
        await expect(invite()).rejects.toMatchObject({
          response: { detail: 'Pick at least one brand for this role' },
          status: 400,
        });
        expect(mockInvitationService.createInvitation).not.toHaveBeenCalled();
      });

      it.each([MemberRole.CREATOR, MemberRole.ANALYTICS, MemberRole.USER])(
        'is refused for the %s role',
        async (roleKey) => {
          mockMembersService.resolveRoleAssignment.mockResolvedValue({
            roleId,
            roleKey,
          });

          await expect(invite({ ...inviteDto, roleId })).rejects.toMatchObject({
            status: 400,
          });
          expect(mockInvitationService.createInvitation).not.toHaveBeenCalled();
        },
      );

      it.each([MemberRole.OWNER, MemberRole.ADMIN])(
        'is sent for the %s role, which reaches every brand',
        async (roleKey) => {
          mockMembersService.resolveRoleAssignment.mockResolvedValue({
            roleId,
            roleKey,
          });
          mockMembersService.findMembershipRoleKey.mockResolvedValue(
            MemberRole.OWNER,
          );

          await expect(invite({ ...inviteDto, roleId })).resolves.toMatchObject(
            { id: 'inv_123' },
          );
        },
      );

      it('is sent while the organization has no brand to give', async () => {
        mockBrandsService.findOne.mockResolvedValue(null);

        await expect(invite()).resolves.toMatchObject({ id: 'inv_123' });
        expect(mockBrandsService.findOne).toHaveBeenCalledWith({
          isDeleted: false,
          organizationId,
        });
      });

      it('is sent when self-hosted, where assignments are ignored', async () => {
        vi.stubEnv('GENFEED_CLOUD', 'false');

        await expect(invite()).resolves.toMatchObject({ id: 'inv_123' });
      });
    });

    it('restricts member invitations to organization owners and admins', () => {
      expect(
        Reflect.getMetadata(
          'roles',
          OrganizationsMembersController.prototype.inviteMember,
        ),
      ).toEqual([MemberRole.OWNER, MemberRole.ADMIN]);
    });
  });

  describe('updateMember', () => {
    it('restricts member mutations to organization owners and admins', () => {
      expect(
        Reflect.getMetadata(
          'roles',
          OrganizationsMembersController.prototype.updateMember,
        ),
      ).toEqual([MemberRole.OWNER, MemberRole.ADMIN]);
    });

    const updateDto: UpdateMemberDto = {
      brandIds: [],
    };

    it('should update member details', async () => {
      mockOrganizationsService.findOne.mockResolvedValue(mockOrganization);
      mockMembersService.findOne.mockResolvedValue(mockMember);
      mockBrandsService.findAll.mockResolvedValue({ docs: [] });
      mockMembersService.patch.mockResolvedValue({
        ...mockMember,
        ...updateDto,
      });

      const mockUpdateRequest = {} as Request;

      const result = await controller.updateMember(
        mockUpdateRequest,
        organizationId,
        memberId,
        updateDto,
        mockUser,
      );

      expect(membersService.patch).toHaveBeenCalledWith(
        memberId,
        { brandIds: [] },
        expect.arrayContaining([
          { path: 'role' },
          { path: 'brands', where: { organizationId, isDeleted: false } },
        ]),
      );
      expect(result).toBeDefined();
    });

    it('rejects a member update outside the authenticated organization', async () => {
      await expect(
        controller.updateMember(
          {} as Request,
          'another-organization',
          memberId,
          updateDto,
          mockUser,
        ),
      ).rejects.toThrow('Organization not found');

      expect(membersService.patch).not.toHaveBeenCalled();
    });
  });
});
