import { BetterAuthGuard } from '@api/auth/better-auth/guards/better-auth.guard';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { ImagesRelationshipsController } from '@api/collections/images/controllers/relationships/images-relationships.controller';
import { ImagesQueryDto } from '@api/collections/images/dto/images-query.dto';
import { ImagesService } from '@api/collections/images/services/images.service';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { tenantReadQuery } from '@api-test/helpers/tenant-read.fixture';
import { testId } from '@helpers/testing/test-id.helper';
import { LoggerService } from '@libs/logger/logger.service';
import { Test, TestingModule } from '@nestjs/testing';
import type { Request } from 'express';

describe('ImagesRelationshipsController', () => {
  let controller: ImagesRelationshipsController;
  let imagesService: ImagesService;

  const imageId = testId('image');

  const mockUser = {
    brandId: testId('brand'),
    id: testId('user'),
    organizationId: testId('org'),
    userId: testId('user'),
  } as unknown as User;

  const mockImage = {
    id: imageId,
    category: 'image',
  };

  const mockRequest = {
    originalUrl: '/api/images',
    params: {},
    query: {},
  } as unknown as Request;

  const mockServices = {
    imagesService: {
      findAll: vi.fn().mockResolvedValue({
        docs: [mockImage],
        limit: 10,
        page: 1,
        pages: 1,
        total: 1,
      }),
    },
    loggerService: { error: vi.fn(), log: vi.fn(), warn: vi.fn() },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [ImagesRelationshipsController],
      providers: [
        { provide: ImagesService, useValue: mockServices.imagesService },
        { provide: LoggerService, useValue: mockServices.loggerService },
      ],
    })
      .overrideGuard(BetterAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<ImagesRelationshipsController>(
      ImagesRelationshipsController,
    );
    imagesService = module.get<ImagesService>(ImagesService);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('findChildren', () => {
    it('should return child images', async () => {
      const result = await controller.findChildren(
        mockRequest,
        mockUser,
        imageId,
        tenantReadQuery(ImagesQueryDto),
      );

      expect(imagesService.findAll).toHaveBeenCalled();
      expect(result).toBeDefined();
    });

    it('should filter by canonical parentId in aggregate pipeline', async () => {
      await controller.findChildren(
        mockRequest,
        mockUser,
        imageId,
        tenantReadQuery(ImagesQueryDto),
      );

      const callArgs = (imagesService.findAll as ReturnType<typeof vi.fn>).mock
        .calls[0];
      const query = callArgs[0] as { where: Record<string, unknown> };
      expect(query.where.parentId).toEqual(imageId);
      expect(query.where).not.toHaveProperty('parent');
    });

    it('should include isDeleted filter in pipeline', async () => {
      await controller.findChildren(
        mockRequest,
        mockUser,
        imageId,
        tenantReadQuery(ImagesQueryDto),
      );

      const callArgs = (imagesService.findAll as ReturnType<typeof vi.fn>).mock
        .calls[0];
      const query = callArgs[0] as { where: Record<string, unknown> };
      expect(query.where.isDeleted).toBe(false);
    });

    it('should include orderBy stage in pipeline', async () => {
      await controller.findChildren(
        mockRequest,
        mockUser,
        imageId,
        tenantReadQuery(ImagesQueryDto),
      );

      const callArgs = (imagesService.findAll as ReturnType<typeof vi.fn>).mock
        .calls[0];
      const query = callArgs[0] as { orderBy?: Record<string, unknown> };
      expect(query.orderBy).toBeDefined();
    });

    it('should pass pagination options to findAll', async () => {
      await controller.findChildren(
        mockRequest,
        mockUser,
        imageId,
        tenantReadQuery(ImagesQueryDto),
      );

      const callArgs = (imagesService.findAll as ReturnType<typeof vi.fn>).mock
        .calls[0];
      const options = callArgs[1] as Record<string, unknown>;
      expect(options).toHaveProperty('customLabels');
    });

    it('lists only brands inside the key limit', async () => {
      await controller.findChildren(
        mockRequest,
        { ...mockUser, allowedBrandIds: ['brand-1'] },
        imageId,
        tenantReadQuery(ImagesQueryDto),
      );

      expect(vi.mocked(imagesService.findAll).mock.calls[0]?.[0]).toMatchObject(
        { where: { brandId: { in: ['brand-1'] } } },
      );
    });
  });
});
