vi.mock('@api/helpers/utils/response/response.util', () => ({
  serializeCollection: vi.fn((_req, _serializer, data) => data.docs || data),
  serializeSingle: vi.fn((_req, _serializer, data) => data),
}));

import { BetterAuthGuard } from '@api/auth/better-auth/guards/better-auth.guard';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { OrganizationsIntegrationsController } from '@api/collections/organizations/controllers/organizations-integrations.controller';
import { CreateIntegrationDto } from '@api/endpoints/integrations/dto/create-integration.dto';
import { UpdateIntegrationDto } from '@api/endpoints/integrations/dto/update-integration.dto';
import { IntegrationsService } from '@api/endpoints/integrations/integrations.service';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { IntegrationPlatform, IntegrationStatus } from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { Test, TestingModule } from '@nestjs/testing';
import type { Request } from 'express';

describe('OrganizationsIntegrationsController', () => {
  let controller: OrganizationsIntegrationsController;
  let integrationsService: IntegrationsService;
  let mockReq: Request;

  const organizationId = testId('org');
  const integrationId = testId('integration');
  const mockUser = {
    brandId: testId('brand'),
    id: 'user_authProvider_123',
    organizationId,
    userId: testId('user'),
  } as unknown as User;

  const mockIntegration = {
    _id: integrationId,
    config: {},
    createdAt: new Date(),
    encryptedToken: 'encrypted-token',
    isDeleted: false,
    organization: organizationId,
    platform: IntegrationPlatform.DISCORD,
    status: IntegrationStatus.ACTIVE,
    updatedAt: new Date(),
  };

  const mockIntegrationsService = {
    create: vi.fn(),
    findAll: vi.fn(),
    findOne: vi.fn(),
    remove: vi.fn(),
    update: vi.fn(),
  };

  beforeEach(async () => {
    mockReq = {} as Request;

    const module: TestingModule = await Test.createTestingModule({
      controllers: [OrganizationsIntegrationsController],
      providers: [
        {
          provide: IntegrationsService,
          useValue: mockIntegrationsService,
        },
      ],
    })
      .overrideGuard(BetterAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<OrganizationsIntegrationsController>(
      OrganizationsIntegrationsController,
    );
    integrationsService = module.get<IntegrationsService>(IntegrationsService);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('create', () => {
    const createDto: CreateIntegrationDto = {
      botToken: 'bot-token-123',
      platform: IntegrationPlatform.DISCORD,
    };

    it('should create an integration and return serialized result', async () => {
      mockIntegrationsService.create.mockResolvedValue(mockIntegration);

      const result = await controller.create(
        mockReq,
        mockUser,
        organizationId,
        createDto,
      );

      expect(integrationsService.create).toHaveBeenCalledWith(
        organizationId,
        createDto,
      );
      expect(result).toEqual(mockIntegration);
    });

    it('should pass the full DTO including config to the service', async () => {
      const dtoWithConfig: CreateIntegrationDto = {
        botToken: 'bot-token-123',
        config: { webhookMode: true },
        platform: IntegrationPlatform.DISCORD,
      };
      mockIntegrationsService.create.mockResolvedValue({
        ...mockIntegration,
        config: { webhookMode: true },
      });

      await controller.create(mockReq, mockUser, organizationId, dtoWithConfig);

      expect(integrationsService.create).toHaveBeenCalledWith(
        organizationId,
        dtoWithConfig,
      );
    });

    it('should propagate errors from the service', async () => {
      mockIntegrationsService.create.mockRejectedValue(
        new Error('Platform already exists'),
      );

      await expect(
        controller.create(mockReq, mockUser, organizationId, createDto),
      ).rejects.toThrow('Platform already exists');
    });
  });

  describe('findAll', () => {
    it('should return a collection of integrations', async () => {
      const integrations = [mockIntegration];
      mockIntegrationsService.findAll.mockResolvedValue(integrations);

      const result = await controller.findAll(
        mockReq,
        mockUser,
        organizationId,
      );

      expect(integrationsService.findAll).toHaveBeenCalledWith(organizationId);
      expect(result).toBeDefined();
    });

    it('should return an empty collection when no integrations exist', async () => {
      mockIntegrationsService.findAll.mockResolvedValue([]);

      const result = await controller.findAll(
        mockReq,
        mockUser,
        organizationId,
      );

      expect(integrationsService.findAll).toHaveBeenCalledWith(organizationId);
      expect(result).toBeDefined();
    });

    it('should pass correct organizationId to the service', async () => {
      mockIntegrationsService.findAll.mockResolvedValue([]);

      await controller.findAll(mockReq, mockUser, organizationId);

      expect(integrationsService.findAll).toHaveBeenCalledWith(organizationId);
    });
  });

  describe('findOne', () => {
    it('should return a single integration', async () => {
      mockIntegrationsService.findOne.mockResolvedValue(mockIntegration);

      const result = await controller.findOne(
        mockReq,
        mockUser,
        organizationId,
        integrationId,
      );

      expect(integrationsService.findOne).toHaveBeenCalledWith(
        organizationId,
        integrationId,
      );
      expect(result).toEqual(mockIntegration);
    });

    it('should propagate not found errors from the service', async () => {
      mockIntegrationsService.findOne.mockRejectedValue(
        new Error('Integration not found'),
      );

      await expect(
        controller.findOne(mockReq, mockUser, organizationId, integrationId),
      ).rejects.toThrow('Integration not found');
    });
  });

  describe('update', () => {
    const updateDto: UpdateIntegrationDto = {
      status: IntegrationStatus.PAUSED,
    };

    it('should update an integration and return serialized result', async () => {
      const updated = {
        ...mockIntegration,
        status: IntegrationStatus.PAUSED,
      };
      mockIntegrationsService.update.mockResolvedValue(updated);

      const result = await controller.update(
        mockReq,
        mockUser,
        organizationId,
        integrationId,
        updateDto,
      );

      expect(integrationsService.update).toHaveBeenCalledWith(
        organizationId,
        integrationId,
        updateDto,
      );
      expect(result).toEqual(updated);
    });

    it('should propagate errors from the service', async () => {
      mockIntegrationsService.update.mockRejectedValue(
        new Error('Integration not found'),
      );

      await expect(
        controller.update(
          mockReq,
          mockUser,
          organizationId,
          integrationId,
          updateDto,
        ),
      ).rejects.toThrow('Integration not found');
    });
  });

  describe('remove', () => {
    it('should remove an integration and return void', async () => {
      mockIntegrationsService.remove.mockResolvedValue(undefined);

      const result = await controller.remove(
        mockUser,
        organizationId,
        integrationId,
      );

      expect(integrationsService.remove).toHaveBeenCalledWith(
        organizationId,
        integrationId,
      );
      expect(result).toBeUndefined();
    });

    it('should propagate errors from the service', async () => {
      mockIntegrationsService.remove.mockRejectedValue(
        new Error('Integration not found'),
      );

      await expect(
        controller.remove(mockUser, organizationId, integrationId),
      ).rejects.toThrow('Integration not found');
    });
  });
});
