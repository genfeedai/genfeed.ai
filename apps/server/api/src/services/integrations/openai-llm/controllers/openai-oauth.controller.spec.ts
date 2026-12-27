import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { MembersService } from '@api/collections/members/services/members.service';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { ByokService } from '@api/services/byok/byok.service';
import { OpenAiOAuthController } from '@api/services/integrations/openai-llm/controllers/openai-oauth.controller';
import { OpenAiOAuthService } from '@api/services/integrations/openai-llm/services/openai-oauth.service';
import { ApiKeyScope, ByokProvider, MemberRole } from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { LoggerService } from '@libs/logger/logger.service';
import {
  ForbiddenException,
  HttpException,
  HttpStatus,
  type INestApplication,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { NextFunction, Request, Response } from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('OpenAiOAuthController', () => {
  let app: INestApplication;
  let controller: OpenAiOAuthController;
  let memberRole: MemberRole;
  let requestUser: User;
  let openAiOAuthService: {
    buildByokEntry: ReturnType<typeof vi.fn>;
    exchangeCodeForTokens: ReturnType<typeof vi.fn>;
    generateAuthUrl: ReturnType<typeof vi.fn>;
  };
  let byokService: {
    assertByokEntitled: ReturnType<typeof vi.fn>;
    saveOAuthKey: ReturnType<typeof vi.fn>;
  };

  const orgId = testId('org');
  const userId = testId('user');

  const mockUser = {
    organizationId: orgId,
    userId: userId,
  } as unknown as User;

  beforeEach(async () => {
    memberRole = MemberRole.OWNER;
    requestUser = mockUser;
    const module: TestingModule = await Test.createTestingModule({
      controllers: [OpenAiOAuthController],
      providers: [
        RolesGuard,
        {
          provide: MembersService,
          useValue: {
            findOne: vi
              .fn()
              .mockImplementation(async () => ({ role: { key: memberRole } })),
          },
        },
        {
          provide: LoggerService,
          useValue: {
            debug: vi.fn(),
            error: vi.fn(),
            log: vi.fn(),
            warn: vi.fn(),
          },
        },
        {
          provide: OpenAiOAuthService,
          useValue: {
            buildByokEntry: vi.fn().mockReturnValue({
              accessToken: 'encrypted-token',
              authMode: 'oauth',
            }),
            exchangeCodeForTokens: vi.fn().mockResolvedValue({
              accountId: 'acct-123',
              organizationId: orgId,
              tokens: {
                access_token: 'openai-access-token',
                refresh_token: 'openai-refresh-token',
              },
            }),
            generateAuthUrl: vi
              .fn()
              .mockReturnValue(
                'https://platform.openai.com/oauth/authorize?...',
              ),
          },
        },
        {
          provide: ByokService,
          useValue: {
            assertByokEntitled: vi.fn().mockResolvedValue(undefined),
            saveOAuthKey: vi.fn().mockResolvedValue(undefined),
          },
        },
      ],
    }).compile();

    controller = module.get(OpenAiOAuthController);
    openAiOAuthService = module.get(OpenAiOAuthService);
    byokService = module.get(ByokService);
    app = module.createNestApplication();
    app.use(
      (req: Request & { user?: User }, _res: Response, next: NextFunction) => {
        req.user = requestUser;
        next();
      },
    );
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    vi.clearAllMocks();
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('who may connect the workspace account', () => {
    const connect = () =>
      request(app.getHttpServer()).post('/services/openai/connect');
    const verify = () =>
      request(app.getHttpServer())
        .post('/services/openai/verify')
        .send({ code: 'auth-code-123', state: 'some-state' });

    it.each([MemberRole.OWNER, MemberRole.ADMIN])(
      'lets an %s connect and verify',
      async (role) => {
        memberRole = role;

        await connect().expect(HttpStatus.CREATED);
        await verify().expect(HttpStatus.OK);
        expect(byokService.saveOAuthKey).toHaveBeenCalledOnce();
      },
    );

    it.each([MemberRole.CREATOR, MemberRole.ANALYTICS])(
      'refuses a member with the %s role',
      async (role) => {
        memberRole = role;

        await connect().expect(HttpStatus.FORBIDDEN);
        await verify().expect(HttpStatus.FORBIDDEN);
        expect(openAiOAuthService.generateAuthUrl).not.toHaveBeenCalled();
        expect(openAiOAuthService.exchangeCodeForTokens).not.toHaveBeenCalled();
        expect(byokService.saveOAuthKey).not.toHaveBeenCalled();
      },
    );

    it('refuses an admin-scoped key of an ordinary member', async () => {
      memberRole = MemberRole.CREATOR;
      requestUser = {
        ...mockUser,
        isApiKey: true,
        scopes: [ApiKeyScope.ADMIN],
      };

      await connect().expect(HttpStatus.FORBIDDEN);
      await verify().expect(HttpStatus.FORBIDDEN);
      expect(byokService.saveOAuthKey).not.toHaveBeenCalled();
    });
  });

  describe('connect', () => {
    it('should generate an auth URL with org and user context', async () => {
      const result = await controller.connect(mockUser);

      expect(openAiOAuthService.generateAuthUrl).toHaveBeenCalledWith(
        orgId,
        userId,
      );
      expect(result).toEqual({
        data: { url: 'https://platform.openai.com/oauth/authorize?...' },
      });
    });

    it('does not start the OAuth flow without a BYOK entitlement', async () => {
      byokService.assertByokEntitled.mockRejectedValueOnce(
        new ForbiddenException('BYOK requires a paid subscription'),
      );

      await expect(controller.connect(mockUser)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(byokService.assertByokEntitled).toHaveBeenCalledWith(orgId);
      expect(openAiOAuthService.generateAuthUrl).not.toHaveBeenCalled();
    });

    it('should propagate errors from generateAuthUrl', async () => {
      openAiOAuthService.generateAuthUrl.mockImplementation(() => {
        throw new Error('Config missing');
      });

      await expect(controller.connect(mockUser)).rejects.toThrow(
        'Config missing',
      );
    });
  });

  describe('verify', () => {
    it('should exchange code, build BYOK entry, and save OAuth key', async () => {
      const body = { code: 'auth-code-123', state: 'some-state' };
      const result = await controller.verify(mockUser, body);

      expect(openAiOAuthService.exchangeCodeForTokens).toHaveBeenCalledWith(
        'auth-code-123',
        'some-state',
      );
      expect(openAiOAuthService.buildByokEntry).toHaveBeenCalledWith(
        {
          access_token: 'openai-access-token',
          refresh_token: 'openai-refresh-token',
        },
        'acct-123',
      );
      expect(byokService.saveOAuthKey).toHaveBeenCalledWith(
        orgId,
        ByokProvider.OPENAI,
        { accessToken: 'encrypted-token', authMode: 'oauth' },
      );
      expect(result).toEqual({
        data: {
          accountId: 'acct-123',
          authMode: 'oauth',
          isConnected: true,
          provider: 'openai',
        },
      });
    });

    it('should throw BAD_REQUEST when code is missing', async () => {
      const body = { code: '', state: 'some-state' };

      await expect(controller.verify(mockUser, body)).rejects.toThrow(
        HttpException,
      );
    });

    it('should throw BAD_REQUEST when state is missing', async () => {
      const body = { code: 'auth-code', state: '' };

      await expect(controller.verify(mockUser, body)).rejects.toThrow(
        HttpException,
      );
    });

    it('should throw FORBIDDEN when organization does not match', async () => {
      openAiOAuthService.exchangeCodeForTokens.mockResolvedValue({
        accountId: 'acct-123',
        organizationId: 'different-org-id',
        tokens: { access_token: 'token' },
      });

      const body = { code: 'auth-code', state: 'state' };

      await expect(controller.verify(mockUser, body)).rejects.toThrow(
        expect.objectContaining({
          status: HttpStatus.FORBIDDEN,
        }),
      );
    });

    it('should propagate errors from exchangeCodeForTokens', async () => {
      openAiOAuthService.exchangeCodeForTokens.mockRejectedValue(
        new Error('Token exchange failed'),
      );

      const body = { code: 'bad-code', state: 'state' };

      await expect(controller.verify(mockUser, body)).rejects.toThrow(
        'Token exchange failed',
      );
    });
  });
});
