import { YoutubeAuthService } from '@api/services/integrations/youtube/services/modules/youtube-auth.service';
import { YoutubePostsService } from '@api/services/integrations/youtube/services/modules/youtube-posts.service';
import { LoggerService } from '@libs/logger/logger.service';
import { HttpService } from '@nestjs/axios';
import { Test, TestingModule } from '@nestjs/testing';
import { of } from 'rxjs';

describe('YoutubePostsService', () => {
  let service: YoutubePostsService;
  let httpService: {
    get: ReturnType<typeof vi.fn>;
    post: ReturnType<typeof vi.fn>;
  };
  let authService: { refreshToken: ReturnType<typeof vi.fn> };

  const orgId = 'org-1';
  const brandId = 'brand-1';
  const channelId = 'UC_test_channel_123';

  beforeEach(async () => {
    vi.clearAllMocks();
    httpService = {
      get: vi.fn(),
      post: vi.fn(),
    };
    authService = {
      refreshToken: vi.fn().mockResolvedValue({
        credentials: { access_token: 'test-token' },
        getAccessToken: vi.fn().mockResolvedValue({ token: 'test-token' }),
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        YoutubePostsService,
        { provide: HttpService, useValue: httpService },
        { provide: YoutubeAuthService, useValue: authService },
        {
          provide: LoggerService,
          useValue: { error: vi.fn(), log: vi.fn(), warn: vi.fn() },
        },
      ],
    }).compile();

    service = module.get<YoutubePostsService>(YoutubePostsService);
  });

  it('uploads each slide via posts.imageUpload and creates a carousel via posts.insert', async () => {
    httpService.get
      .mockReturnValueOnce(
        of({
          data: Buffer.from('slide-1-png'),
          headers: { 'content-type': 'image/png; charset=binary' },
        }),
      )
      .mockReturnValueOnce(
        of({
          data: Buffer.from('slide-2-webp'),
          headers: { 'content-type': 'image/webp' },
        }),
      );
    httpService.post
      .mockReturnValueOnce(of({ data: { imageUploadToken: 'tok-1' } }))
      .mockReturnValueOnce(of({ data: { imageUploadToken: 'tok-2' } }))
      .mockReturnValueOnce(of({ data: { id: 'UgkxCarousel789' } }));

    const postId = await service.publishImagePost(
      orgId,
      brandId,
      channelId,
      ['https://media.test/1.png', 'https://media.test/2.webp'],
      '<p>Carousel caption</p>',
      'cred-1',
    );

    expect(postId).toBe('UgkxCarousel789');
    expect(authService.refreshToken).toHaveBeenCalledWith(
      orgId,
      brandId,
      'cred-1',
    );
    expect(httpService.post).toHaveBeenNthCalledWith(
      1,
      `https://youtube.googleapis.com/upload/youtube/v3/posts/image?channelId=${encodeURIComponent(channelId)}`,
      Buffer.from('slide-1-png'),
      expect.objectContaining({
        headers: {
          Authorization: 'Bearer test-token',
          'Content-Type': 'image/png',
        },
      }),
    );
    expect(httpService.post).toHaveBeenNthCalledWith(
      2,
      `https://youtube.googleapis.com/upload/youtube/v3/posts/image?channelId=${encodeURIComponent(channelId)}`,
      Buffer.from('slide-2-webp'),
      expect.objectContaining({
        headers: {
          Authorization: 'Bearer test-token',
          'Content-Type': 'image/webp',
        },
      }),
    );
    expect(httpService.post).toHaveBeenNthCalledWith(
      3,
      'https://youtube.googleapis.com/youtube/v3/posts?part=id,snippet,attachments',
      {
        attachments: {
          imageAttachments: [
            { uploadToken: 'tok-1' },
            { uploadToken: 'tok-2' },
          ],
        },
        snippet: {
          channelId,
          textDisplay: 'Carousel caption',
        },
      },
      expect.objectContaining({
        headers: {
          Authorization: 'Bearer test-token',
          'Content-Type': 'application/json',
        },
      }),
    );
  });

  it('omits snippet.textDisplay when the caption is empty', async () => {
    httpService.get.mockReturnValueOnce(
      of({
        data: Buffer.from('img-bytes'),
        headers: { 'content-type': 'image/jpeg' },
      }),
    );
    httpService.post
      .mockReturnValueOnce(of({ data: { imageUploadToken: 'tok-1' } }))
      .mockReturnValueOnce(of({ data: { id: 'UgkxNoCaption' } }));

    const postId = await service.publishImagePost(
      orgId,
      brandId,
      channelId,
      ['https://media.test/1.jpg'],
      '   ',
    );

    expect(postId).toBe('UgkxNoCaption');
    expect(httpService.post).toHaveBeenNthCalledWith(
      2,
      'https://youtube.googleapis.com/youtube/v3/posts?part=id,snippet,attachments',
      {
        attachments: {
          imageAttachments: [{ uploadToken: 'tok-1' }],
        },
        snippet: { channelId },
      },
      expect.any(Object),
    );
  });

  it('rejects empty or >10 image arrays before any API call', async () => {
    await expect(
      service.publishImagePost(orgId, brandId, channelId, [], 'None'),
    ).rejects.toThrow('between 1 and 10 images');

    const eleven = Array.from(
      { length: 11 },
      (_, i) => `https://media.test/${i}.jpg`,
    );
    await expect(
      service.publishImagePost(orgId, brandId, channelId, eleven, 'Too many'),
    ).rejects.toThrow('between 1 and 10 images');
    expect(authService.refreshToken).not.toHaveBeenCalled();
  });

  it('rejects images larger than 16 MiB before calling posts.imageUpload', async () => {
    httpService.get.mockReturnValueOnce(
      of({
        data: Buffer.alloc(16 * 1024 * 1024 + 1),
        headers: { 'content-type': 'image/jpeg' },
      }),
    );

    await expect(
      service.publishImagePost(
        orgId,
        brandId,
        channelId,
        ['https://media.test/huge.jpg'],
        'Huge',
      ),
    ).rejects.toThrow('16 MiB');
    expect(httpService.post).not.toHaveBeenCalled();
  });
});
