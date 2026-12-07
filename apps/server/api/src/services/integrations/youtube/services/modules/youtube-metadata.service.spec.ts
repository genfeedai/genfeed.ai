import { CredentialRefreshTargetMissingException } from '@api/collections/credentials/credential-refresh-rejected.exception';
import { YoutubeAuthService } from '@api/services/integrations/youtube/services/modules/youtube-auth.service';
import { YoutubeMetadataService } from '@api/services/integrations/youtube/services/modules/youtube-metadata.service';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Test, TestingModule } from '@nestjs/testing';

const mockVideosList = vi.fn();
const mockVideosUpdate = vi.fn();
const mockChannelsList = vi.fn();
const mockPlaylistItemsList = vi.fn();
const mockPlaylistsList = vi.fn();

vi.mock('@googleapis/youtube', () => ({
  youtube: () => ({
    channels: { list: mockChannelsList },
    playlistItems: { list: mockPlaylistItemsList },
    playlists: { list: mockPlaylistsList },
    videos: { list: mockVideosList, update: mockVideosUpdate },
  }),
}));

describe('YoutubeMetadataService', () => {
  let service: YoutubeMetadataService;
  let authService: { refreshToken: ReturnType<typeof vi.fn> };
  let loggerService: {
    error: ReturnType<typeof vi.fn>;
    log: ReturnType<typeof vi.fn>;
    warn: ReturnType<typeof vi.fn>;
  };

  const mockAuth = { credentials: { access_token: 'test-token' } };

  beforeEach(async () => {
    vi.clearAllMocks();

    authService = {
      refreshToken: vi.fn().mockResolvedValue(mockAuth),
    };

    loggerService = {
      error: vi.fn(),
      log: vi.fn(),
      warn: vi.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        YoutubeMetadataService,
        { provide: LoggerService, useValue: loggerService },
        { provide: YoutubeAuthService, useValue: authService },
        {
          provide: ConfigService,
          useValue: { get: vi.fn().mockReturnValue('test-api-key') },
        },
      ],
    }).compile();

    service = module.get<YoutubeMetadataService>(YoutubeMetadataService);
  });

  describe('listOwnedPlaylists', () => {
    it('reads the connected channel playlists as that channel and pages through them', async () => {
      mockPlaylistsList
        .mockResolvedValueOnce({
          data: {
            items: [
              {
                contentDetails: { itemCount: 4 },
                id: 'PL1',
                snippet: { title: ' Demos ' },
                status: { privacyStatus: 'public' },
              },
            ],
            nextPageToken: 'page-2',
          },
        })
        .mockResolvedValueOnce({
          data: { items: [{ id: 'PL2', snippet: {}, status: {} }] },
        });

      const playlists = await service.listOwnedPlaylists(
        'org-1',
        'brand-1',
        'credential-1',
      );

      expect(authService.refreshToken).toHaveBeenCalledWith(
        'org-1',
        'brand-1',
        'credential-1',
      );
      expect(mockPlaylistsList).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ auth: mockAuth, mine: true }),
      );
      expect(mockPlaylistsList).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ pageToken: 'page-2' }),
      );
      expect(playlists).toEqual([
        { id: 'PL1', itemCount: 4, privacyStatus: 'public', title: 'Demos' },
        { id: 'PL2', title: 'PL2' },
      ]);
    });

    it('throws a YouTube failure instead of answering an empty list', async () => {
      mockPlaylistsList.mockRejectedValueOnce(new Error('forbidden'));

      await expect(
        service.listOwnedPlaylists('org-1', 'brand-1', 'credential-1'),
      ).rejects.toThrow('forbidden');
    });
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should return video metadata for a valid video', async () => {
    mockVideosList.mockResolvedValueOnce({
      data: {
        items: [
          {
            contentDetails: {
              duration: 'PT10M30S',
            },
            snippet: {
              categoryId: '22',
              description: 'A great video',
              publishedAt: '2024-01-15T10:00:00Z',
              tags: ['ai', 'tech'],
              title: 'Test Video',
            },
            statistics: {
              likeCount: '200',
              viewCount: '5000',
            },
          },
        ],
      },
    });

    const result = await service.getVideoMetadata('vid-123');

    expect(result).toEqual({
      categoryId: '22',
      description: 'A great video',
      duration: 630,
      id: 'vid-123',
      likeCount: 200,
      publishedAt: new Date('2024-01-15T10:00:00Z'),
      tags: ['ai', 'tech'],
      title: 'Test Video',
      viewCount: 5000,
    });
  });

  it('reads a video as the connected channel and reports whether a key is set', async () => {
    mockVideosList.mockResolvedValueOnce({
      data: {
        items: [
          {
            snippet: {
              channelId: 'channel-1',
              publishedAt: '2024-01-15T10:00:00Z',
              title: 'Unlisted video',
            },
          },
        ],
      },
    });

    const result = await service.getVideoMetadataAsChannel(
      'org-1',
      'brand-1',
      'vid-owned',
      'cred-1',
    );

    expect(result).toMatchObject({
      channelId: 'channel-1',
      id: 'vid-owned',
      publishedAt: new Date('2024-01-15T10:00:00Z'),
      title: 'Unlisted video',
    });
    expect(service.isApiKeyConfigured()).toBe(true);
  });

  it('returns null for a video the channel cannot see and rejects when the channel cannot authenticate', async () => {
    mockVideosList.mockResolvedValueOnce({ data: { items: [] } });
    await expect(
      service.getVideoMetadataAsChannel('org-1', 'brand-1', 'vid-x'),
    ).resolves.toBeNull();

    authService.refreshToken.mockRejectedValueOnce(new Error('revoked'));
    await expect(
      service.getVideoMetadataAsChannel('org-1', 'brand-1', 'vid-x'),
    ).rejects.toThrow('revoked');
  });

  it('should return null when video is not found', async () => {
    mockVideosList.mockResolvedValueOnce({
      data: { items: [] },
    });

    const result = await service.getVideoMetadata('nonexistent');
    expect(result).toBeNull();
    expect(loggerService.warn).toHaveBeenCalled();
  });

  it('should return null on API error', async () => {
    mockVideosList.mockRejectedValueOnce(new Error('API error'));

    const result = await service.getVideoMetadata('vid-err');
    expect(result).toBeNull();
    expect(loggerService.error).toHaveBeenCalled();
  });

  it('treats a permission-denied read as unreadable, not as a service fault', async () => {
    mockVideosList.mockRejectedValueOnce(
      Object.assign(new Error('The caller does not have permission'), {
        errors: [{ reason: 'forbidden' }],
        status: 403,
      }),
    );

    const result = await service.getVideoMetadata('vid-denied');

    expect(result).toBeNull();
    expect(loggerService.error).not.toHaveBeenCalled();
    expect(loggerService.warn).toHaveBeenCalled();
  });

  it('keeps a quota failure as an error', async () => {
    mockVideosList.mockRejectedValueOnce(
      Object.assign(new Error('quota'), {
        errors: [{ reason: 'quotaExceeded' }],
        status: 403,
      }),
    );

    expect(await service.getVideoMetadata('vid-quota')).toBeNull();
    expect(loggerService.error).toHaveBeenCalled();
  });

  it('should handle missing optional fields gracefully', async () => {
    mockVideosList.mockResolvedValueOnce({
      data: {
        items: [
          {
            contentDetails: {},
            snippet: {},
            statistics: {},
          },
        ],
      },
    });

    const result = await service.getVideoMetadata('vid-sparse');

    expect(result).toEqual({
      categoryId: undefined,
      description: undefined,
      duration: 0,
      id: 'vid-sparse',
      likeCount: undefined,
      publishedAt: undefined,
      tags: undefined,
      title: undefined,
      viewCount: undefined,
    });
  });

  it('should parse hours-only duration correctly', async () => {
    mockVideosList.mockResolvedValueOnce({
      data: {
        items: [
          {
            contentDetails: { duration: 'PT2H' },
            snippet: { title: 'Long Video' },
            statistics: { viewCount: '100' },
          },
        ],
      },
    });

    const result = await service.getVideoMetadata('vid-long');
    expect(result?.duration).toBe(7200);
  });

  it('should return video status with privacy and upload status', async () => {
    mockVideosList.mockResolvedValueOnce({
      data: {
        items: [
          {
            status: {
              privacyStatus: 'public',
              publishAt: null,
              uploadStatus: 'processed',
            },
          },
        ],
      },
    });

    const result = await service.getVideoStatus(
      'org-1',
      'brand-1',
      'vid-status',
    );

    expect(result).toEqual({
      privacyStatus: 'public',
      publishAt: undefined,
      uploadStatus: 'processed',
    });
    expect(authService.refreshToken).toHaveBeenCalledWith(
      'org-1',
      'brand-1',
      undefined,
    );
  });

  it('should throw when video not found in getVideoStatus', async () => {
    mockVideosList.mockResolvedValueOnce({
      data: { items: [] },
    });

    await expect(
      service.getVideoStatus('org-1', 'brand-1', 'vid-missing'),
    ).rejects.toThrow('Video not found or status not available');
  });

  it('should throw when video status object is null', async () => {
    mockVideosList.mockResolvedValueOnce({
      data: {
        items: [{ status: null }],
      },
    });

    await expect(
      service.getVideoStatus('org-1', 'brand-1', 'vid-nostatus'),
    ).rejects.toThrow('Video not found or status not available');
  });

  it('should rethrow API errors from getVideoStatus', async () => {
    mockVideosList.mockRejectedValueOnce(new Error('Forbidden'));

    await expect(
      service.getVideoStatus('org-1', 'brand-1', 'vid-err'),
    ).rejects.toThrow('Forbidden');
    expect(loggerService.error).toHaveBeenCalled();
  });

  it('warns instead of reporting an error when the channel has no connected credential', async () => {
    authService.refreshToken.mockRejectedValueOnce(
      new CredentialRefreshTargetMissingException(
        'Youtube credential not found',
      ),
    );

    await expect(
      service.getVideoStatus('org-1', 'brand-1', 'vid-gone'),
    ).rejects.toBeInstanceOf(CredentialRefreshTargetMissingException);
    expect(loggerService.warn).toHaveBeenCalled();
    expect(loggerService.error).not.toHaveBeenCalled();
  });

  it('should return publishAt when set on a scheduled video', async () => {
    mockVideosList.mockResolvedValueOnce({
      data: {
        items: [
          {
            status: {
              privacyStatus: 'private',
              publishAt: '2025-06-01T12:00:00Z',
              uploadStatus: 'processed',
            },
          },
        ],
      },
    });

    const result = await service.getVideoStatus(
      'org-1',
      'brand-1',
      'vid-sched',
    );
    expect(result.publishAt).toBe('2025-06-01T12:00:00Z');
    expect(result.privacyStatus).toBe('private');
  });

  it('should handle zero-second duration (PT0S)', async () => {
    mockVideosList.mockResolvedValueOnce({
      data: {
        items: [
          {
            contentDetails: { duration: 'PT0S' },
            snippet: { title: 'Zero' },
            statistics: { viewCount: '0' },
          },
        ],
      },
    });

    const result = await service.getVideoMetadata('vid-zero');
    expect(result?.duration).toBe(0);
  });
  describe('updateVideoText', () => {
    it('sends the stored snippet back with only the title and description changed', async () => {
      mockVideosList.mockResolvedValue({
        data: {
          items: [
            {
              snippet: {
                categoryId: '22',
                defaultAudioLanguage: 'fr',
                defaultLanguage: 'fr',
                description: 'old description',
                tags: ['one', 'two'],
                title: 'old title',
              },
            },
          ],
        },
      });
      mockVideosUpdate.mockResolvedValue({ data: {} });

      await service.updateVideoText(
        'org',
        'brand',
        'video-1',
        { description: 'new description', title: 'new title' },
        'credential',
      );

      expect(mockVideosUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          part: ['snippet'],
          requestBody: {
            id: 'video-1',
            snippet: {
              categoryId: '22',
              defaultAudioLanguage: 'fr',
              defaultLanguage: 'fr',
              description: 'new description',
              tags: ['one', 'two'],
              title: 'new title',
            },
          },
        }),
      );
    });

    it('does not update a video the channel cannot see', async () => {
      mockVideosList.mockResolvedValue({ data: { items: [] } });

      await expect(
        service.updateVideoText('org', 'brand', 'video-1', {
          description: 'd',
          title: 't',
        }),
      ).rejects.toThrow('YouTube video not found');
      expect(mockVideosUpdate).not.toHaveBeenCalled();
    });

    it('rejects when YouTube refuses the update', async () => {
      mockVideosList.mockResolvedValue({
        data: { items: [{ snippet: { categoryId: '22' } }] },
      });
      mockVideosUpdate.mockRejectedValue(new Error('403 forbidden'));

      await expect(
        service.updateVideoText('org', 'brand', 'video-1', {
          description: 'd',
          title: 't',
        }),
      ).rejects.toThrow('403 forbidden');
    });
  });

  describe('listPublishVerificationPage', () => {
    const startedAt = new Date('2026-10-03T10:00:00Z');

    function readPage(cursor?: string) {
      return service.listPublishVerificationPage(
        'org-1',
        'brand-1',
        'credential-1',
        'UC-channel',
        startedAt,
        cursor,
      );
    }

    beforeEach(() => {
      mockChannelsList.mockResolvedValue({
        data: {
          items: [
            {
              contentDetails: { relatedPlaylists: { uploads: 'UU-uploads' } },
              id: 'UC-channel',
            },
          ],
        },
      });
    });

    it('lists the uploads since the attempt with their title, description and state', async () => {
      mockPlaylistItemsList.mockResolvedValue({
        data: {
          items: [
            {
              contentDetails: { videoId: 'abc' },
              snippet: { publishedAt: '2026-10-03T10:00:03Z' },
            },
            {
              contentDetails: { videoId: 'old' },
              snippet: { publishedAt: '2026-10-03T09:00:00Z' },
            },
          ],
          nextPageToken: 'CAUQAA',
        },
      });
      mockVideosList.mockResolvedValue({
        data: {
          items: [
            {
              id: 'abc',
              snippet: { description: 'About it', title: 'My video' },
              status: { privacyStatus: 'private', uploadStatus: 'processed' },
            },
          ],
        },
      });

      const page = await readPage('CAQQAA');

      expect(page).toEqual({
        items: [
          {
            createdAt: new Date('2026-10-03T10:00:03Z'),
            hasMedia: true,
            id: 'abc',
            isReply: false,
            mediaCount: 1,
            mediaKind: 'video',
            status: 'processed',
            text: 'About it',
            title: 'My video',
            visibility: 'private',
          },
        ],
        nextCursor: 'CAUQAA',
      });
      expect(mockPlaylistItemsList).toHaveBeenCalledWith(
        expect.objectContaining({
          pageToken: 'CAQQAA',
          playlistId: 'UU-uploads',
        }),
        expect.objectContaining({ maxRedirects: 0 }),
      );
      expect(mockVideosList).toHaveBeenCalledWith(
        expect.objectContaining({ id: ['abc'] }),
        expect.anything(),
      );
    });

    it('skips the video lookup when nothing was uploaded since the attempt', async () => {
      mockPlaylistItemsList.mockResolvedValue({ data: { items: [] } });

      expect(await readPage()).toEqual({ items: [], nextCursor: null });
      expect(mockVideosList).not.toHaveBeenCalled();
    });

    it("stays unknown when the channel is no longer the credential's", async () => {
      mockChannelsList.mockResolvedValue({
        data: {
          items: [
            {
              contentDetails: { relatedPlaylists: { uploads: 'UU-other' } },
              id: 'UC-other',
            },
          ],
        },
      });

      await expect(readPage()).rejects.toThrow('unavailable or changed');
      expect(mockPlaylistItemsList).not.toHaveBeenCalled();
    });
  });
});
