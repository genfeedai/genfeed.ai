import { BetterAuthGuard } from '@api/auth/better-auth/guards/better-auth.guard';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { OrganizationsIntegrationsController } from '@api/collections/organizations/controllers/organizations-integrations.controller';
import { CreateIntegrationDto } from '@api/endpoints/integrations/dto/create-integration.dto';
import { UpdateIntegrationDto } from '@api/endpoints/integrations/dto/update-integration.dto';
import { InternalIntegrationsController } from '@api/endpoints/integrations/integrations.controller';
import { IntegrationsService } from '@api/endpoints/integrations/integrations.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { AdminApiKeyGuard } from '@api/helpers/guards/admin-api-key/admin-api-key.guard';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { IntegrationPlatform, IntegrationStatus } from '@genfeedai/contracts';
import type { OrgIntegration } from '@genfeedai/prisma';
import { testId } from '@helpers/testing/test-id.helper';
import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { Request } from 'express';

vi.mock('@api/helpers/utils/response/response.util', () => ({
  serializeCollection: vi.fn((_, __, { docs }) => docs),
  serializeSingle: vi.fn((_, __, data) => data),
}));

const mockIntegration: OrgIntegration = {
  config: {
    allowedUserIds: ['123', '456'],
    defaultWorkflow: 'wf-1',
  },
  createdAt: new Date('2024-01-01'),
  encryptedToken: 'encrypted-token',
  id: testId('integration') as unknown as string,
  isDeleted: false,
  lastError: null,
  lastErrorMessage: null,
  organizationId: testId('org') as unknown as string,
  platform: IntegrationPlatform.TELEGRAM,
  status: IntegrationStatus.ACTIVE,
  updatedAt: new Date('2024-01-01'),
};

describe('OrganizationsIntegrationsController', () => {
  let controller: OrganizationsIntegrationsController;
  let service: vi.Mocked<IntegrationsService>;

  const mockReq = {} as Request;
  const mockUser = {
    organizationId: 'org-123',
  } as unknown as User;

  beforeEach(async () => {
    const mockService = {
      create: vi.fn(),
      findAll: vi.fn(),
      findByPlatform: vi.fn(),
      findOne: vi.fn(),
      remove: vi.fn(),
      update: vi.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [OrganizationsIntegrationsController],
      providers: [
        {
          provide: FilesClientService,
          useValue: { uploadToS3: vi.fn() },
        },
        {
          provide: IntegrationsService,
          useValue: mockService,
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
    service = module.get(IntegrationsService);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('create', () => {
    const createDto: CreateIntegrationDto = {
      botToken: 'raw-bot-token',
      config: {
        allowedUserIds: ['123', '456'],
        defaultWorkflow: 'wf-1',
      },
      platform: IntegrationPlatform.TELEGRAM,
    };

    it('should create a new integration', async () => {
      service.create.mockResolvedValue(mockIntegration);

      const result = await controller.create(
        mockReq,
        mockUser,
        'org-123',
        createDto,
      );

      expect(service.create).toHaveBeenCalledWith('org-123', createDto);
      expect(result).toEqual(mockIntegration);
    });

    it('should handle creation errors', async () => {
      const error = new BadRequestException('Integration already exists');
      service.create.mockRejectedValue(error);

      await expect(
        controller.create(mockReq, mockUser, 'org-123', createDto),
      ).rejects.toThrow('Integration already exists');
    });

    it('should validate orgId parameter', async () => {
      service.create.mockResolvedValue(mockIntegration);

      await controller.create(
        mockReq,
        {
          organizationId: 'org-456',
        } as unknown as User,
        'org-456',
        createDto,
      );

      expect(service.create).toHaveBeenCalledWith('org-456', createDto);
    });
  });

  describe('findAll', () => {
    it('should return all integrations for an organization', async () => {
      const integrations = [mockIntegration];
      service.findAll.mockResolvedValue(integrations);

      const result = await controller.findAll(mockReq, mockUser, 'org-123');

      expect(service.findAll).toHaveBeenCalledWith('org-123');
      expect(result).toEqual(integrations);
    });

    it('should return empty array when no integrations exist', async () => {
      service.findAll.mockResolvedValue([]);

      const result = await controller.findAll(mockReq, mockUser, 'org-123');

      expect(result).toEqual([]);
    });
  });

  describe('findOne', () => {
    it('should return a specific integration', async () => {
      service.findOne.mockResolvedValue(mockIntegration);

      const result = await controller.findOne(
        mockReq,
        mockUser,
        'org-123',
        'integration-456',
      );

      expect(service.findOne).toHaveBeenCalledWith(
        'org-123',
        'integration-456',
      );
      expect(result).toEqual(mockIntegration);
    });

    it('should handle not found errors', async () => {
      const error = new NotFoundException('Integration');
      service.findOne.mockRejectedValue(error);

      await expect(
        controller.findOne(mockReq, mockUser, 'org-123', 'non-existent-id'),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('update', () => {
    const updateDto: UpdateIntegrationDto = {
      config: {
        defaultWorkflow: 'new-workflow',
      },
      status: IntegrationStatus.PAUSED,
    };

    it('should update an existing integration', async () => {
      const updatedIntegration = {
        ...mockIntegration,
        config: {
          ...(mockIntegration.config as Record<string, unknown>),
          defaultWorkflow: 'new-workflow',
        },
        status: IntegrationStatus.PAUSED,
      };

      service.update.mockResolvedValue(updatedIntegration);

      const result = await controller.update(
        mockReq,
        mockUser,
        'org-123',
        'integration-456',
        updateDto,
      );

      expect(service.update).toHaveBeenCalledWith(
        'org-123',
        'integration-456',
        updateDto,
      );
      expect(result).toEqual(updatedIntegration);
    });

    it('should handle update errors', async () => {
      const error = new NotFoundException('Integration');
      service.update.mockRejectedValue(error);

      await expect(
        controller.update(
          mockReq,
          mockUser,
          'org-123',
          'non-existent-id',
          updateDto,
        ),
      ).rejects.toThrow(NotFoundException);
    });

    it('should allow partial updates', async () => {
      const partialDto: UpdateIntegrationDto = {
        status: IntegrationStatus.ERROR,
      };
      const updatedIntegration = {
        ...mockIntegration,
        status: IntegrationStatus.ERROR,
      };

      service.update.mockResolvedValue(updatedIntegration);

      const result = await controller.update(
        mockReq,
        mockUser,
        'org-123',
        'integration-456',
        partialDto,
      );

      expect(service.update).toHaveBeenCalledWith(
        'org-123',
        'integration-456',
        partialDto,
      );
      expect(result).toHaveProperty('status', IntegrationStatus.ERROR);
    });
  });

  describe('remove', () => {
    it('should remove an integration', async () => {
      service.remove.mockResolvedValue(undefined);

      await controller.remove(mockUser, 'org-123', 'integration-456');

      expect(service.remove).toHaveBeenCalledWith('org-123', 'integration-456');
    });

    it('should handle removal errors', async () => {
      const error = new NotFoundException('Integration');
      service.remove.mockRejectedValue(error);

      await expect(
        controller.remove(mockUser, 'org-123', 'non-existent-id'),
      ).rejects.toThrow(NotFoundException);
    });
  });
});

describe('InternalIntegrationsController', () => {
  let controller: InternalIntegrationsController;
  let service: vi.Mocked<IntegrationsService>;

  const mockIntegrationWithToken: OrgIntegration = {
    ...mockIntegration,
    botToken: 'decrypted-token', // Internal endpoints return decrypted tokens
  } as OrgIntegration;

  beforeEach(async () => {
    const mockService = {
      findByPlatform: vi.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [InternalIntegrationsController],
      providers: [
        {
          provide: FilesClientService,
          useValue: { uploadToS3: vi.fn() },
        },
        {
          provide: IntegrationsService,
          useValue: mockService,
        },
      ],
    })
      .overrideGuard(AdminApiKeyGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<InternalIntegrationsController>(
      InternalIntegrationsController,
    );
    service = module.get(IntegrationsService);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('getByPlatform', () => {
    it('should return integrations for telegram platform', async () => {
      const integrations = [mockIntegrationWithToken];
      service.findByPlatform.mockResolvedValue(integrations);

      const result = await controller.getByPlatform(
        IntegrationPlatform.TELEGRAM,
      );

      expect(service.findByPlatform).toHaveBeenCalledWith(
        IntegrationPlatform.TELEGRAM,
      );
      expect(result).toEqual(integrations);
      expect(result[0].botToken).toBe('decrypted-token');
    });

    it('should return integrations for slack platform', async () => {
      const slackIntegration = {
        ...mockIntegrationWithToken,
        platform: IntegrationPlatform.SLACK,
      };
      const integrations = [slackIntegration];
      service.findByPlatform.mockResolvedValue(integrations);

      const result = await controller.getByPlatform(IntegrationPlatform.SLACK);

      expect(service.findByPlatform).toHaveBeenCalledWith(
        IntegrationPlatform.SLACK,
      );
      expect(result).toEqual(integrations);
    });

    it('should return integrations for discord platform', async () => {
      const discordIntegration = {
        ...mockIntegrationWithToken,
        platform: IntegrationPlatform.DISCORD,
      };
      const integrations = [discordIntegration];
      service.findByPlatform.mockResolvedValue(integrations);

      const result = await controller.getByPlatform(
        IntegrationPlatform.DISCORD,
      );

      expect(service.findByPlatform).toHaveBeenCalledWith(
        IntegrationPlatform.DISCORD,
      );
      expect(result).toEqual(integrations);
    });

    it('should return empty array when no integrations exist for platform', async () => {
      service.findByPlatform.mockResolvedValue([]);

      const result = await controller.getByPlatform(
        IntegrationPlatform.TELEGRAM,
      );

      expect(result).toEqual([]);
    });

    it('should handle service errors', async () => {
      const error = new Error('Database error');
      service.findByPlatform.mockRejectedValue(error);

      await expect(
        controller.getByPlatform(IntegrationPlatform.TELEGRAM),
      ).rejects.toThrow('Database error');
    });
  });
});
