vi.mock('@libs/utils/encryption/encryption.util', () => ({
  EncryptionUtil: { decrypt: vi.fn((val: string) => val) },
}));

import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { DiscordService } from '@api/services/integrations/discord/services/discord.service';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { HttpService } from '@nestjs/axios';
import { HttpException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { of, throwError } from 'rxjs';

describe('DiscordService', () => {
  let service: DiscordService;

  const mockConfigGet = vi.fn((key: string) => {
    const config: Record<string, string> = {
      DISCORD_CLIENT_ID: 'test-client-id',
      DISCORD_CLIENT_SECRET: 'test-client-secret',
      DISCORD_REDIRECT_URI: 'https://app.genfeed.ai/oauth/discord',
    };
    return config[key];
  });

  const mockCredentialsService = {
    create: vi.fn(),
    findOne: vi.fn(),
    patch: vi.fn(),
    patchIfUnchanged: vi.fn().mockResolvedValue(true),
    // Multi-account resolution routes through `resolveBrandAccount`; the double
    // answers with whatever `findOne` is primed to return so the existing
    // single-account cases keep describing one connected account.
    resolveBrandAccount: vi.fn((options: { credentialId?: string | null }) =>
      (mockCredentialsService.findOne as vi.Mock)(options),
    ),
  };

  const mockHttpService = {
    get: vi.fn(),
    post: vi.fn(),
  };

  const mockLoggerService = {
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DiscordService,
        {
          provide: ConfigService,
          useValue: { get: mockConfigGet },
        },
        {
          provide: CredentialsService,
          useValue: mockCredentialsService,
        },
        {
          provide: HttpService,
          useValue: mockHttpService,
        },
        {
          provide: LoggerService,
          useValue: mockLoggerService,
        },
      ],
    }).compile();

    service = module.get<DiscordService>(DiscordService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('generateAuthUrl', () => {
    it('should generate a valid Discord OAuth URL with correct params', () => {
      const url = service.generateAuthUrl('test-state');

      expect(url).toContain('https://discord.com/api/oauth2/authorize');
      expect(url).toContain('client_id=test-client-id');
      expect(url).toContain(
        'redirect_uri=' +
          encodeURIComponent('https://app.genfeed.ai/oauth/discord'),
      );
      expect(url).toContain('response_type=code');
      expect(url).toContain('scope=identify+guilds+webhook.incoming');
      expect(url).toContain('state=test-state');
    });

    it('should throw HttpException when config is missing', async () => {
      const missingConfigModule = await Test.createTestingModule({
        providers: [
          DiscordService,
          { provide: ConfigService, useValue: { get: vi.fn() } },
          { provide: CredentialsService, useValue: mockCredentialsService },
          { provide: HttpService, useValue: mockHttpService },
          { provide: LoggerService, useValue: mockLoggerService },
        ],
      }).compile();

      const svcMissingConfig =
        missingConfigModule.get<DiscordService>(DiscordService);

      expect(() => svcMissingConfig.generateAuthUrl('state')).toThrow(
        HttpException,
      );
    });
  });

  describe('exchangeCodeForToken', () => {
    it('should exchange auth code for token successfully', async () => {
      const tokenData = {
        access_token: 'discord-access-token',
        expires_in: 604800,
        refresh_token: 'discord-refresh-token',
        token_type: 'Bearer',
      };

      mockHttpService.post.mockReturnValue(of({ data: tokenData }));

      const result = await service.exchangeCodeForToken('auth-code');

      expect(result).toEqual(tokenData);
      expect(mockHttpService.post).toHaveBeenCalledWith(
        'https://discord.com/api/oauth2/token',
        expect.stringContaining('code=auth-code'),
        expect.objectContaining({
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        }),
      );
    });

    it('should throw HttpException on token exchange failure', async () => {
      const error = {
        response: { data: { error_description: 'Invalid code' } },
      };
      mockHttpService.post.mockReturnValue(throwError(() => error));

      await expect(service.exchangeCodeForToken('bad-code')).rejects.toThrow(
        HttpException,
      );
      expect(mockLoggerService.error).toHaveBeenCalled();
    });
  });

  describe('getGuildName', () => {
    it('returns the name of the matching server', async () => {
      mockHttpService.get.mockReturnValue(
        of({
          data: [
            { id: '1', name: 'Other' },
            { id: '777', name: 'Genfeed' },
          ],
        }),
      );

      expect(await service.getGuildName('access-token', '777')).toBe('Genfeed');
    });

    it('returns null when Discord does not list the server', async () => {
      mockHttpService.get.mockReturnValue(of({ data: [] }));

      expect(await service.getGuildName('access-token', '777')).toBeNull();
    });

    it('returns null when the lookup fails', async () => {
      mockHttpService.get.mockReturnValue(
        throwError(() => ({ response: { data: { message: 'nope' } } })),
      );

      expect(await service.getGuildName('access-token', '777')).toBeNull();
    });
  });

  describe('refreshToken', () => {
    const orgId = 'test-object-id';
    const brandId = 'test-object-id';

    it('should refresh token and update credential', async () => {
      const credentialId = 'test-object-id';
      const existingCredential = {
        id: credentialId,
        refreshToken: 'encrypted-refresh-token',
      };

      mockCredentialsService.findOne.mockResolvedValue(existingCredential);
      mockHttpService.post.mockReturnValue(
        of({
          data: {
            access_token: 'new-access-token',
            expires_in: 604800,
            refresh_token: 'new-refresh-token',
          },
        }),
      );
      mockCredentialsService.patch.mockResolvedValue({
        id: credentialId,
        isConnected: true,
      });

      const result = await service.refreshToken(orgId, brandId);

      expect(mockCredentialsService.patch).toHaveBeenCalledWith(
        credentialId,
        expect.objectContaining({
          accessToken: 'new-access-token',
          isConnected: true,
        }),
      );
      expect(result).toEqual({ id: credentialId, isConnected: true });
    });

    it('should throw NOT_FOUND when credential does not exist', async () => {
      mockCredentialsService.findOne.mockResolvedValue(null);

      await expect(service.refreshToken(orgId, brandId)).rejects.toThrow(
        HttpException,
      );
    });

    it('disconnects the account when Discord refuses the refresh token', async () => {
      const credentialId = 'test-object-id';
      mockCredentialsService.findOne.mockResolvedValue({
        id: credentialId,
        refreshToken: 'encrypted-token',
      });
      mockHttpService.post.mockReturnValue(
        throwError(() =>
          Object.assign(new Error('Bad Request'), {
            response: { data: { error: 'invalid_grant' }, status: 400 },
          }),
        ),
      );

      vi.useFakeTimers();
      try {
        const refresh = expect(
          service.refreshToken(orgId, brandId),
        ).rejects.toThrow(HttpException);
        await vi.runAllTimersAsync();
        await refresh;
      } finally {
        vi.useRealTimers();
      }
      expect(mockCredentialsService.patchIfUnchanged).toHaveBeenCalledWith(
        credentialId,
        orgId,
        expect.any(Date),
        { isConnected: false },
      );
    });

    it.each([
      ['a network error', new Error('Network error')],
      [
        'a 503',
        Object.assign(new Error('Unavailable'), { response: { status: 503 } }),
      ],
      [
        'a rate limit',
        Object.assign(new Error('Too Many'), { response: { status: 429 } }),
      ],
    ])('keeps the account connected on %s', async (_name, failure) => {
      mockCredentialsService.findOne.mockResolvedValue({
        id: 'test-object-id',
        refreshToken: 'encrypted-token',
      });
      mockHttpService.post.mockReturnValue(throwError(() => failure));

      await expect(service.refreshToken(orgId, brandId)).rejects.toThrow(
        HttpException,
      );
      expect(mockCredentialsService.patch).not.toHaveBeenCalled();
      expect(mockCredentialsService.patchIfUnchanged).not.toHaveBeenCalled();
    });

    it('keeps the account connected when a refresh it lost to stored a new token', async () => {
      const credentialId = 'test-object-id';
      mockCredentialsService.findOne
        .mockResolvedValueOnce({
          id: credentialId,
          refreshToken: 'encrypted-token',
        })
        .mockResolvedValue({
          id: credentialId,
          accessToken: 'fresh-access',
          isConnected: true,
          refreshToken: 'rotated-token',
        });
      mockHttpService.post.mockReturnValue(
        throwError(() =>
          Object.assign(new Error('Bad Request'), {
            response: { data: { error: 'invalid_grant' }, status: 400 },
          }),
        ),
      );

      const result = await service.refreshToken(orgId, brandId);

      expect(result).toMatchObject({ accessToken: 'fresh-access' });
      expect(mockCredentialsService.patchIfUnchanged).not.toHaveBeenCalled();
    });
  });
});
