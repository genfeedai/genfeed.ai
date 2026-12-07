import { RedditService } from '@api/services/integrations/reddit/services/reddit.service';
import { RedditPostEditService } from '@api/services/integrations/reddit/services/reddit-post-edit.service';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { HttpService } from '@nestjs/axios';
import { Test, TestingModule } from '@nestjs/testing';
import { of, throwError } from 'rxjs';

vi.mock('@libs/utils/encryption/encryption.util', () => ({
  EncryptionUtil: { decrypt: vi.fn((val: string) => val) },
}));

describe('RedditPostEditService', () => {
  let service: RedditPostEditService;
  const redditService = { refreshToken: vi.fn() };
  const httpService = { post: vi.fn() };
  const configService = { get: vi.fn(() => 'genfeed-test') };
  const loggerService = { error: vi.fn(), log: vi.fn(), warn: vi.fn() };

  beforeEach(async () => {
    vi.clearAllMocks();
    redditService.refreshToken.mockResolvedValue({
      accessToken: 'access-token',
      id: 'credential',
    });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RedditPostEditService,
        { provide: RedditService, useValue: redditService },
        { provide: HttpService, useValue: httpService },
        { provide: ConfigService, useValue: configService },
        { provide: LoggerService, useValue: loggerService },
      ],
    }).compile();

    service = module.get(RedditPostEditService);
  });

  it('sets the body of the submission with the account it was posted from', async () => {
    httpService.post.mockReturnValue(of({ data: { json: { errors: [] } } }));

    await service.updateSelfText('org', 'brand', 'abc123', 'New text', 'cred');

    expect(redditService.refreshToken).toHaveBeenCalledWith(
      'org',
      'brand',
      'cred',
    );
    const [url, body, config] = httpService.post.mock.calls[0];
    expect(url).toBe('https://oauth.reddit.com/api/editusertext');
    const sent = new URLSearchParams(body);
    expect(sent.get('thing_id')).toBe('t3_abc123');
    expect(sent.get('text')).toBe('New text');
    expect(sent.get('api_type')).toBe('json');
    expect(config.headers.Authorization).toBe('Bearer access-token');
  });

  it('keeps a t3_ prefix as it is', async () => {
    httpService.post.mockReturnValue(of({ data: { json: { errors: [] } } }));

    await service.updateSelfText('org', 'brand', 't3_abc123', 'New text');

    const sent = new URLSearchParams(httpService.post.mock.calls[0][1]);
    expect(sent.get('thing_id')).toBe('t3_abc123');
  });

  it('throws when Reddit answers 200 with an error row', async () => {
    httpService.post.mockReturnValue(
      of({
        data: {
          json: { errors: [['NO_TEXT', 'we need something here', 'text']] },
        },
      }),
    );

    await expect(
      service.updateSelfText('org', 'brand', 'abc123', 'x'),
    ).rejects.toThrow('Reddit rejected the edit: NO_TEXT');
  });

  it('throws when Reddit refuses the token, as for an account without the edit scope', async () => {
    httpService.post.mockReturnValue(
      throwError(() => new Error('Request failed with status code 403')),
    );

    await expect(
      service.updateSelfText('org', 'brand', 'abc123', 'x'),
    ).rejects.toThrow('403');
  });

  it('throws when the credential has no access token', async () => {
    redditService.refreshToken.mockResolvedValue({ id: 'credential' });

    await expect(
      service.updateSelfText('org', 'brand', 'abc123', 'x'),
    ).rejects.toThrow('Reddit credential not found or invalid');
    expect(httpService.post).not.toHaveBeenCalled();
  });
});
