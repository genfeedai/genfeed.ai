import { YoutubeAuthService } from '@api/services/integrations/youtube/services/modules/youtube-auth.service';
import { YoutubePostsService } from '@api/services/integrations/youtube/services/modules/youtube-posts.service';
import { LoggerService } from '@libs/logger/logger.service';
import { HttpService } from '@nestjs/axios';
import { Test, TestingModule } from '@nestjs/testing';
import { of } from 'rxjs';

interface RecordedPostRequest {
  body: unknown;
  headers: Record<string, string> | undefined;
  url: string;
}

describe('YoutubePostsService', () => {
  let service: YoutubePostsService;
  let downloadedResponses: Array<{
    data: Buffer;
    headers: Record<string, string>;
  }>;
  let postResponses: Array<{ data: Record<string, unknown> }>;
  let recordedPosts: RecordedPostRequest[];
  let authCalls: Array<{
    brandId: string;
    credentialId?: string;
    organizationId: string;
  }>;

  const orgId = 'org-1';
  const brandId = 'brand-1';
  const channelId = 'UC_test_channel_123';

  beforeEach(async () => {
    downloadedResponses = [];
    postResponses = [];
    recordedPosts = [];
    authCalls = [];

    const httpService = {
      get: () => of(downloadedResponses.shift()),
      post: (
        url: string,
        body: unknown,
        config?: { headers?: Record<string, string> },
      ) => {
        recordedPosts.push({ body, headers: config?.headers, url });
        return of(postResponses.shift());
      },
    };
    const authService = {
      refreshToken: async (
        organizationId: string,
        targetBrandId: string,
        credentialId?: string,
      ) => {
        authCalls.push({
          brandId: targetBrandId,
          credentialId,
          organizationId,
        });
        return {
          credentials: { access_token: 'test-token' },
          getAccessToken: async () => ({ token: 'test-token' }),
        };
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        YoutubePostsService,
        { provide: HttpService, useValue: httpService },
        { provide: YoutubeAuthService, useValue: authService },
        {
          provide: LoggerService,
          useValue: { error: () => {}, log: () => {}, warn: () => {} },
        },
      ],
    }).compile();

    service = module.get<YoutubePostsService>(YoutubePostsService);
  });

  it('uploads each slide via posts.imageUpload and creates a carousel via posts.insert', async () => {
    downloadedResponses.push(
      {
        data: Buffer.from('slide-1-png'),
        headers: { 'content-type': 'image/png; charset=binary' },
      },
      {
        data: Buffer.from('slide-2-webp'),
        headers: { 'content-type': 'image/webp' },
      },
    );
    postResponses.push(
      { data: { imageUploadToken: 'tok-1' } },
      { data: { imageUploadToken: 'tok-2' } },
      { data: { id: 'UgkxCarousel789' } },
    );

    const postId = await service.publishImagePost(
      orgId,
      brandId,
      channelId,
      ['https://media.test/1.png', 'https://media.test/2.webp'],
      '<p>Carousel caption</p>',
      'cred-1',
    );

    expect(postId).toBe('UgkxCarousel789');
    expect(authCalls).toEqual([
      { brandId, credentialId: 'cred-1', organizationId: orgId },
    ]);
    expect(recordedPosts).toEqual([
      {
        body: Buffer.from('slide-1-png'),
        headers: {
          Authorization: 'Bearer test-token',
          'Content-Type': 'image/png',
        },
        url: `https://www.googleapis.com/upload/youtube/v3/posts/image?channelId=${encodeURIComponent(channelId)}`,
      },
      {
        body: Buffer.from('slide-2-webp'),
        headers: {
          Authorization: 'Bearer test-token',
          'Content-Type': 'image/webp',
        },
        url: `https://www.googleapis.com/upload/youtube/v3/posts/image?channelId=${encodeURIComponent(channelId)}`,
      },
      {
        body: {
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
        headers: {
          Authorization: 'Bearer test-token',
          'Content-Type': 'application/json',
        },
        url: 'https://www.googleapis.com/youtube/v3/posts?part=id,snippet,attachments',
      },
    ]);
  });

  it('omits snippet.textDisplay when the caption is empty', async () => {
    downloadedResponses.push({
      data: Buffer.from('img-bytes'),
      headers: { 'content-type': 'image/jpeg' },
    });
    postResponses.push(
      { data: { imageUploadToken: 'tok-1' } },
      { data: { id: 'UgkxNoCaption' } },
    );

    const postId = await service.publishImagePost(
      orgId,
      brandId,
      channelId,
      ['https://media.test/1.jpg'],
      '   ',
    );

    expect(postId).toBe('UgkxNoCaption');
    expect(recordedPosts[1]?.body).toEqual({
      attachments: {
        imageAttachments: [{ uploadToken: 'tok-1' }],
      },
      snippet: { channelId },
    });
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
    expect(authCalls).toEqual([]);
  });

  it('rejects images larger than 16 MiB before calling posts.imageUpload', async () => {
    downloadedResponses.push({
      data: Buffer.alloc(16 * 1024 * 1024 + 1),
      headers: { 'content-type': 'image/jpeg' },
    });

    await expect(
      service.publishImagePost(
        orgId,
        brandId,
        channelId,
        ['https://media.test/huge.jpg'],
        'Huge',
      ),
    ).rejects.toThrow('16 MiB');
    expect(recordedPosts).toEqual([]);
  });
});
