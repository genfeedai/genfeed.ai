import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { TelegramController } from '@api/services/integrations/telegram/controllers/telegram.controller';
import {
  type TelegramAuthData,
  TelegramService,
} from '@api/services/integrations/telegram/services/telegram.service';
import { delegateFindOneSelect } from '@api-test/mocks/service.mocks';
import { HttpException, HttpStatus } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';

describe('TelegramController', () => {
  let controller: TelegramController;
  let telegramService: {
    verifyAndSaveAuth: ReturnType<typeof vi.fn>;
  };
  let brandsService: {
    findOne: ReturnType<typeof vi.fn>;
    findOneSelect: ReturnType<typeof vi.fn>;
  };

  const orgId = 'cmorganization000000000000001';
  const brandId = 'cmbrand000000000000000001';
  const userId = 'cmuser0000000000000000001';
  const mockUser = {
    organizationId: orgId,
    userId: userId,
  } as unknown as AuthenticatedUser;

  const validAuthData: TelegramAuthData = {
    auth_date: Math.floor(Date.now() / 1000),
    first_name: 'John',
    hash: 'abcdef1234567890',
    id: 123456789,
    last_name: 'Doe',
    photo_url: 'https://t.me/photo.jpg',
    username: 'johndoe',
  };

  const mockCredential = {
    id: 'test-object-id',
    externalHandle: 'johndoe',
    externalId: '123456789',
    isConnected: true,
    platform: 'telegram',
  };

  beforeEach(async () => {
    telegramService = {
      verifyAndSaveAuth: vi.fn().mockResolvedValue(mockCredential),
    };
    brandsService = {
      findOne: vi
        .fn()
        .mockResolvedValue({ id: brandId, organizationId: orgId }),
      findOneSelect: delegateFindOneSelect(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [TelegramController],
      providers: [
        { provide: TelegramService, useValue: telegramService },
        { provide: BrandsService, useValue: brandsService },
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<TelegramController>(TelegramController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('verify', () => {
    it('should call verifyAndSaveAuth with correct arguments', async () => {
      await controller.verify(mockUser, { authData: validAuthData, brandId });
      expect(telegramService.verifyAndSaveAuth).toHaveBeenCalledWith(
        orgId,
        brandId,
        userId,
        validAuthData,
      );
    });

    it('only links a brand that belongs to the caller organization', async () => {
      await controller.verify(mockUser, { authData: validAuthData, brandId });
      expect(brandsService.findOne).toHaveBeenCalledWith({
        id: brandId,
        organizationId: orgId,
      });
    });

    it('rejects a brand outside the caller organization without linking', async () => {
      brandsService.findOne.mockResolvedValueOnce(null);
      await expect(
        controller.verify(mockUser, { authData: validAuthData, brandId }),
      ).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });
      expect(telegramService.verifyAndSaveAuth).not.toHaveBeenCalled();
    });

    it('should return the saved credential', async () => {
      const result = await controller.verify(mockUser, {
        authData: validAuthData,
        brandId,
      });
      expect(result).toEqual(mockCredential);
    });

    it('should propagate errors from service', async () => {
      telegramService.verifyAndSaveAuth.mockRejectedValueOnce(
        new HttpException(
          { detail: 'Invalid Signature', title: 'Unauthorized' },
          HttpStatus.UNAUTHORIZED,
        ),
      );
      await expect(
        controller.verify(mockUser, { authData: validAuthData, brandId }),
      ).rejects.toThrow(HttpException);
    });

    it('should propagate BAD_REQUEST for missing fields', async () => {
      telegramService.verifyAndSaveAuth.mockRejectedValueOnce(
        new HttpException(
          { detail: 'Missing required fields', title: 'Invalid Auth Data' },
          HttpStatus.BAD_REQUEST,
        ),
      );
      await expect(
        controller.verify(mockUser, { authData: validAuthData, brandId }),
      ).rejects.toThrow(HttpException);
    });

    it('should propagate expired auth error', async () => {
      telegramService.verifyAndSaveAuth.mockRejectedValueOnce(
        new HttpException(
          { detail: 'Auth data expired', title: 'Expired Authentication' },
          HttpStatus.BAD_REQUEST,
        ),
      );
      await expect(
        controller.verify(mockUser, { authData: validAuthData, brandId }),
      ).rejects.toThrow(HttpException);
    });

    it('should pass identity.userId as userId', async () => {
      await controller.verify(mockUser, { authData: validAuthData, brandId });
      const callArgs = telegramService.verifyAndSaveAuth.mock
        .calls[0] as unknown[];
      expect(callArgs[2]).toBe(userId);
    });
  });
});
