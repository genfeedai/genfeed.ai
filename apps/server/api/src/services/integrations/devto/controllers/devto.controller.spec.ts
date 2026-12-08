vi.mock('@api/helpers/utils/response/response.util', () => ({
  returnNotFound: vi.fn((type: string, id: string) => ({
    errors: [{ detail: `${type} ${id} doesn't exist` }],
  })),
  returnBadRequest: vi.fn((payload: Record<string, string>) => ({
    errors: [payload],
  })),
  returnInternalServerError: vi.fn((msg: string) => ({
    errors: [{ detail: msg }],
  })),
  serializeSingle: vi.fn(
    (_req: unknown, _serializer: unknown, data: unknown) => ({ data }),
  ),
}));

import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { DevtoController } from '@api/services/integrations/devto/controllers/devto.controller';
import { DevtoService } from '@api/services/integrations/devto/services/devto.service';
import { CredentialPlatform } from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { LoggerService } from '@libs/logger/logger.service';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import {
  BadRequestException,
  type HttpException,
  ValidationPipe,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { Request } from 'express';

const devtoOrganizationId = testId('org');
const devtoUserId = testId('user');
const devtoBrandId = testId('brand');

describe('DevtoController', () => {
  let controller: DevtoController;
  let devtoService: {
    getCurrentUser: ReturnType<typeof vi.fn>;
    updateArticle: ReturnType<typeof vi.fn>;
  };
  let brandsService: { findOne: ReturnType<typeof vi.fn> };
  let credentialsService: {
    findOne: ReturnType<typeof vi.fn>;
    createPendingForBrand: ReturnType<typeof vi.fn>;
    updateExternalProfile: ReturnType<typeof vi.fn>;
  };

  const loggerMock = {
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  } as unknown as LoggerService;

  const mockUser = {
    organizationId: devtoOrganizationId,
    userId: devtoUserId,
  } as unknown as User;

  const mockRequest = {} as unknown as Request;

  const mockBrand = {
    id: devtoBrandId,
    organizationId: devtoOrganizationId,
  };

  const mockDevtoUser = {
    id: 12_345,
    name: 'Dev Founder',
    profile_image: 'https://dev.to/avatar.png',
    username: 'devfounder',
  };

  beforeEach(async () => {
    devtoService = {
      getCurrentUser: vi.fn(),
      updateArticle: vi.fn(),
    };
    brandsService = { findOne: vi.fn() };
    credentialsService = {
      findOne: vi.fn(),
      createPendingForBrand: vi
        .fn()
        .mockResolvedValue({ id: 'pending-credential-id' }),
      updateExternalProfile: vi.fn().mockResolvedValue({
        id: 'test-object-id',
        platform: CredentialPlatform.DEV_TO,
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [DevtoController],
      providers: [
        { provide: DevtoService, useValue: devtoService },
        { provide: BrandsService, useValue: brandsService },
        { provide: CredentialsService, useValue: credentialsService },
        { provide: LoggerService, useValue: loggerMock },
      ],
    }).compile();

    controller = module.get<DevtoController>(DevtoController);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('rejects invalid connect and updateArticle payloads through ValidationPipe using controller metadata', async () => {
    const pipe = new ValidationPipe({
      forbidNonWhitelisted: true,
      transform: true,
      whitelist: true,
    });
    const connectParamTypes = Reflect.getMetadata(
      'design:paramtypes',
      DevtoController.prototype,
      'connect',
    ) as Array<new () => unknown>;
    const updateParamTypes = Reflect.getMetadata(
      'design:paramtypes',
      DevtoController.prototype,
      'updateArticle',
    ) as Array<new () => unknown>;

    await expect(
      pipe.transform(
        { apiKey: { nested: true }, brandId: 'not an id' },
        { metatype: connectParamTypes[2], type: 'body' },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      pipe.transform(
        { title: 42 },
        { metatype: updateParamTypes[2], type: 'body' },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  describe('connect', () => {
    it('should connect successfully with a valid apiKey and brandId', async () => {
      brandsService.findOne.mockResolvedValue(mockBrand);
      devtoService.getCurrentUser.mockResolvedValue(mockDevtoUser);
      const result = await controller.connect(mockRequest, mockUser, {
        apiKey: 'test-api-key',
        brandId: devtoBrandId,
      });

      expect(devtoService.getCurrentUser).toHaveBeenCalledWith('test-api-key');
      expect(credentialsService.createPendingForBrand).toHaveBeenCalledWith(
        mockBrand,
        devtoUserId,
        CredentialPlatform.DEV_TO,
        { accessToken: 'test-api-key' },
      );
      expect(credentialsService.updateExternalProfile).toHaveBeenCalledWith(
        'pending-credential-id',
        devtoOrganizationId,
        {
          handle: mockDevtoUser.username,
          id: String(mockDevtoUser.id),
          name: mockDevtoUser.name,
        },
      );
      expect(result).toHaveProperty('data');
    });

    it('should return bad request when apiKey is missing', async () => {
      const result = await controller.connect(mockRequest, mockUser, {
        apiKey: '',
        brandId: devtoBrandId,
      });

      expect(result).toHaveProperty('errors');
      expect(brandsService.findOne).not.toHaveBeenCalled();
    });

    it('should return bad request when brandId is missing', async () => {
      const result = await controller.connect(mockRequest, mockUser, {
        apiKey: 'test-api-key',
        brandId: '',
      });

      expect(result).toHaveProperty('errors');
    });

    it('should return bad request when brand is not found', async () => {
      brandsService.findOne.mockResolvedValue(null);

      const result = await controller.connect(mockRequest, mockUser, {
        apiKey: 'test-api-key',
        brandId: devtoBrandId,
      });

      expect(result).toHaveProperty('errors');
      expect(devtoService.getCurrentUser).not.toHaveBeenCalled();
    });

    it('refuses to connect a brand belonging to another organization and stores nothing', async () => {
      const otherOrganizationId = testId('org-other');
      brandsService.findOne.mockImplementation(
        (where: { id: string; organizationId: string }) =>
          Promise.resolve(
            where.id === devtoBrandId &&
              where.organizationId === devtoOrganizationId
              ? mockBrand
              : null,
          ),
      );

      const result = await controller.connect(
        mockRequest,
        { ...mockUser, organizationId: otherOrganizationId } as User,
        { apiKey: 'test-api-key', brandId: devtoBrandId },
      );

      expect(result).toHaveProperty('errors');
      expect(devtoService.getCurrentUser).not.toHaveBeenCalled();
      expect(credentialsService.createPendingForBrand).not.toHaveBeenCalled();
    });

    it.each([
      [
        'the key returns no user',
        () => devtoService.getCurrentUser.mockResolvedValue({}),
        { code: 'API_KEY_CONNECT_KEY_REJECTED', status: 400 },
      ],
      [
        'dev.to refuses the key',
        () =>
          devtoService.getCurrentUser.mockRejectedValue({
            isAxiosError: true,
            response: { status: 401 },
          }),
        { code: 'API_KEY_CONNECT_KEY_REJECTED', status: 400 },
      ],
      [
        'dev.to is down',
        () =>
          devtoService.getCurrentUser.mockRejectedValue(
            new Error('dev.to down'),
          ),
        { code: 'API_KEY_CONNECT_UNKNOWN', status: 500 },
      ],
    ])(
      'refuses the connect when %s and stores nothing',
      async (_case, arrange, expected) => {
        brandsService.findOne.mockResolvedValue(mockBrand);
        arrange();

        const failure = await controller
          .connect(mockRequest, mockUser, {
            apiKey: 'bad-key',
            brandId: devtoBrandId,
          })
          .catch((error: HttpException) => ({
            code: (error.getResponse() as { code: string }).code,
            status: error.getStatus(),
          }));

        expect(failure).toEqual(expected);
        expect(credentialsService.createPendingForBrand).not.toHaveBeenCalled();
      },
    );
  });

  describe('updateArticle', () => {
    const credentialId = testId('credential');
    const otherOrganizationId = testId('org-other');

    // Only a dev.to credential of the caller's own organization is found, and
    // the fake dev.to answers with what it was asked to change.
    const findOwnCredential = (where: {
      id: string;
      organizationId: string;
      platform: CredentialPlatform;
    }) =>
      Promise.resolve(
        where.id === credentialId &&
          where.organizationId === devtoOrganizationId &&
          where.platform === CredentialPlatform.DEV_TO
          ? {
              accessToken: EncryptionUtil.encrypt('plain-api-key'),
              id: where.id,
            }
          : null,
      );

    beforeEach(() => {
      credentialsService.findOne.mockImplementation(findOwnCredential);
      devtoService.updateArticle.mockImplementation(
        (apiKey: string, articleId: number, input: unknown) =>
          Promise.resolve({
            id: articleId,
            url: `${apiKey}|${JSON.stringify(input)}`,
          }),
      );
    });

    it('updates the article with the key of the organization credential', async () => {
      const result = await controller.updateArticle(mockUser, '999', {
        aiDisclosureLevel: 'some_ai',
        bodyMarkdown: '  New body  ',
        credentialId,
      });

      expect(result).toEqual({
        data: {
          id: 999,
          url: 'plain-api-key|{"aiDisclosureLevel":"some_ai","bodyMarkdown":"New body"}',
        },
      });
    });

    it('does not update with a credential of another organization', async () => {
      const result = await controller.updateArticle(
        { ...mockUser, organizationId: otherOrganizationId } as User,
        '999',
        { bodyMarkdown: 'New body', credentialId },
      );

      expect(result).toHaveProperty('errors');
      expect(devtoService.updateArticle).not.toHaveBeenCalled();
    });

    it.each([
      ['an article id that is not a whole number', 'abc', { credentialId }],
      ['no field to change', '999', { credentialId }],
      [
        'an AI disclosure level dev.to does not take',
        '999',
        { aiDisclosureLevel: 'mostly_ai', credentialId },
      ],
      ['no credential', '999', { bodyMarkdown: 'x', credentialId: '' }],
    ])('rejects %s', async (_name, articleId, body) => {
      const result = await controller.updateArticle(mockUser, articleId, body);

      expect(result).toHaveProperty('errors');
    });
  });
});
