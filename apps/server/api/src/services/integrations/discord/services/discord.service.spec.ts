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
});
