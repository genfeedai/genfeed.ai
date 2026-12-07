import { LinkedInService } from '@api/services/integrations/linkedin/services/linkedin.service';
import { LinkedInPostEditService } from '@api/services/integrations/linkedin/services/linkedin-post-edit.service';
import { LoggerService } from '@libs/logger/logger.service';
import { HttpService } from '@nestjs/axios';
import { Test, TestingModule } from '@nestjs/testing';
import { of, throwError } from 'rxjs';

vi.mock('@libs/utils/encryption/encryption.util', () => ({
  EncryptionUtil: { decrypt: vi.fn((val: string) => val) },
}));

describe('LinkedInPostEditService', () => {
  let service: LinkedInPostEditService;
  const linkedInService = { refreshToken: vi.fn() };
  const httpService = { post: vi.fn() };
  const loggerService = { error: vi.fn(), log: vi.fn(), warn: vi.fn() };

  beforeEach(async () => {
    vi.clearAllMocks();
    linkedInService.refreshToken.mockResolvedValue({
      accessToken: 'access-token',
      id: 'credential',
    });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LinkedInPostEditService,
        { provide: LinkedInService, useValue: linkedInService },
        { provide: HttpService, useValue: httpService },
        { provide: LoggerService, useValue: loggerService },
      ],
    }).compile();

    service = module.get(LinkedInPostEditService);
  });

  it('sets the commentary through a partial update on the encoded post URN', async () => {
    httpService.post.mockReturnValue(of({ data: '', status: 204 }));

    await service.updatePostText(
      'org',
      'brand',
      'urn:li:ugcPost:123',
      'New text (edited) #tag',
      'credential',
    );

    expect(linkedInService.refreshToken).toHaveBeenCalledWith(
      'org',
      'brand',
      'credential',
    );
    const [endpoint, body, config] = httpService.post.mock.calls[0];
    expect(endpoint).toBe(
      'https://api.linkedin.com/rest/posts/urn%3Ali%3AugcPost%3A123',
    );
    expect(body).toEqual({
      patch: { $set: { commentary: 'New text \\(edited\\) #tag' } },
    });
    expect(config.headers).toMatchObject({
      Authorization: 'Bearer access-token',
      'Linkedin-Version': '202610',
      'X-RestLi-Method': 'PARTIAL_UPDATE',
      'X-Restli-Protocol-Version': '2.0.0',
    });
  });

  it('throws when LinkedIn refuses the update', async () => {
    httpService.post.mockReturnValue(
      throwError(() => new Error('403 ACCESS_DENIED')),
    );

    await expect(
      service.updatePostText('org', 'brand', 'urn:li:share:1', 'Text'),
    ).rejects.toThrow('403 ACCESS_DENIED');
  });

  it('does not call LinkedIn without a usable credential', async () => {
    linkedInService.refreshToken.mockResolvedValue(null);

    await expect(
      service.updatePostText('org', 'brand', 'urn:li:share:1', 'Text'),
    ).rejects.toThrow('LinkedIn credential not found or invalid');
    expect(httpService.post).not.toHaveBeenCalled();
  });
});
