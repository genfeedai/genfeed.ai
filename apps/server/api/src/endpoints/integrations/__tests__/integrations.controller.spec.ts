import { InternalIntegrationsController } from '@api/endpoints/integrations/integrations.controller';
import { IntegrationsService } from '@api/endpoints/integrations/integrations.service';
import { AdminApiKeyGuard } from '@api/helpers/guards/admin-api-key/admin-api-key.guard';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { IntegrationPlatform, IntegrationStatus } from '@genfeedai/contracts';
import type { OrgIntegration } from '@genfeedai/prisma';
import { testId } from '@helpers/testing/test-id.helper';
import { Test, TestingModule } from '@nestjs/testing';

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
    it.each([
      IntegrationPlatform.TELEGRAM,
      IntegrationPlatform.SLACK,
      IntegrationPlatform.DISCORD,
    ])(
      'returns the %s integrations with their decrypted tokens',
      async (platform) => {
        const integrations = [{ ...mockIntegrationWithToken, platform }];
        service.findByPlatform.mockImplementation(async (requested) =>
          requested === platform ? integrations : [],
        );

        const result = await controller.getByPlatform(platform);

        expect(result).toEqual(integrations);
        expect(result[0].botToken).toBe('decrypted-token');
      },
    );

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
