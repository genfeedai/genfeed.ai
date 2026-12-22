import { ConfigService } from '@files/config/config.service';
import { YoutubeService } from '@files/services/youtube/youtube.service';
import { PostStatus } from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { Test, type TestingModule } from '@nestjs/testing';
import type { Mock, Mocked } from 'vitest';

vi.mock('google-auth-library', () => ({
  OAuth2Client: vi.fn().mockImplementation(function OAuth2Mock() {
    return {
      on: vi.fn(),
      setCredentials: vi.fn(),
    };
  }),
}));

vi.mock('@googleapis/youtube', () => ({
  youtube: vi.fn().mockReturnValue({
    videos: {
      insert: vi.fn(),
    },
  }),
}));

const axiosMock = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('axios', () => ({ default: axiosMock, get: axiosMock.get }));

// Mock fs
const fsMock = vi.hoisted(() => ({
  createReadStream: vi.fn(),
  createWriteStream: vi.fn(),
  existsSync: vi.fn(),
  mkdirSync: vi.fn(),
  readdirSync: vi.fn(),
  rmdirSync: vi.fn(),
  unlinkSync: vi.fn(),
}));
vi.mock('fs', () => fsMock);
vi.mock('node:fs', () => fsMock);

import * as fs from 'node:fs';
import { youtube } from '@googleapis/youtube';
import axios from 'axios';
import { OAuth2Client } from 'google-auth-library';

function createMockOAuth2Client() {
  return {
    on: vi.fn(),
    setCredentials: vi.fn(),
  };
}

function createMockYoutubeAPI() {
  return {
    videos: {
      insert: vi.fn().mockResolvedValue({
        data: { id: 'youtube-video-id-123' },
      }),
    },
  };
}

describe('YoutubeService', () => {
  let service: YoutubeService;
  let mockConfigService: Mocked<ConfigService>;
  let mockYoutubeAPI: ReturnType<typeof createMockYoutubeAPI>;
  let mockOAuth2Client: ReturnType<typeof createMockOAuth2Client>;

  const mockCredential = {
    accessToken: 'test-access-token',
    clientId: 'test-client-id',
    clientSecret: 'test-client-secret',
    redirectUri: 'http://localhost/callback',
    refreshToken: 'test-refresh-token',
  };

  const mockUploadParams = {
    credential: mockCredential,
    description: 'Test video description',
    ingredientId: 'ingredient-123',
    status: PostStatus.PUBLIC,
    tags: ['test', 'video'],
    title: 'Test Video Title',
  };

  beforeEach(async () => {
    // Reset mocks
    mockOAuth2Client = createMockOAuth2Client();

    mockYoutubeAPI = createMockYoutubeAPI();

    vi.mocked(OAuth2Client).mockImplementation(function oauth2Mock() {
      return mockOAuth2Client;
    });
    (youtube as Mock).mockReturnValue(mockYoutubeAPI);

    mockConfigService = {
      ingredientsEndpoint: 'https://api.example.com/ingredients',
    } as unknown as Mocked<ConfigService>;

    // Mock fs functions
    (fs.existsSync as Mock).mockReturnValue(false);
    (fs.mkdirSync as Mock).mockImplementation(() => {
      /* noop */
    });
    (fs.createWriteStream as Mock).mockReturnValue({
      on: vi.fn().mockImplementation((event, callback) => {
        if (event === 'finish') {
          setImmediate(callback);
        }
        return this;
      }),
    });
    (fs.createReadStream as Mock).mockReturnValue('mock-read-stream');
    (fs.unlinkSync as Mock).mockImplementation(() => {
      /* noop */
    });
    (fs.readdirSync as Mock).mockReturnValue([]);
    (fs.rmdirSync as Mock).mockImplementation(() => {
      /* noop */
    });

    // Mock axios
    const mockPipe = vi.fn();
    (axios.get as Mock).mockResolvedValue({
      data: {
        pipe: mockPipe,
      },
    });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        YoutubeService,
        {
          provide: ConfigService,
          useValue: mockConfigService,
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
      ],
    }).compile();

    service = module.get<YoutubeService>(YoutubeService);

    vi.clearAllMocks();

    // Re-setup mocks after clearAllMocks
    vi.mocked(OAuth2Client).mockImplementation(function oauth2Mock() {
      return mockOAuth2Client;
    });
    (youtube as Mock).mockReturnValue(mockYoutubeAPI);
    (fs.existsSync as Mock).mockReturnValue(false);
    (fs.readdirSync as Mock).mockReturnValue([]);
    mockYoutubeAPI.videos.insert.mockResolvedValue({
      data: { id: 'youtube-video-id-123' },
    });
  });

  describe('initialization', () => {
    it('should be defined', () => {
      expect(service).toBeDefined();
    });
  });

  describe('uploadVideo', () => {
    beforeEach(() => {
      // Mock the write stream to properly resolve
      const mockWriter = { on: vi.fn() };
      mockWriter.on.mockImplementation(
        (event: string, callback: () => void) => {
          if (event === 'finish') {
            setImmediate(callback);
          }
          return mockWriter;
        },
      );
      (fs.createWriteStream as Mock).mockReturnValue(mockWriter);

      const mockDataStream = {
        pipe: vi.fn().mockReturnValue(mockWriter),
      };
      (axios.get as Mock).mockResolvedValue({
        data: mockDataStream,
      });
    });

    it('uploads each concurrent video with its own account client', async () => {
      const uploads: Array<[string, string | null | undefined]> = [];
      vi.mocked(OAuth2Client).mockImplementation(function oauth2Mock() {
        const client: {
          on: Mock;
          setCredentials: Mock;
          token?: string | null;
        } = {
          on: vi.fn(),
          setCredentials: vi.fn((tokens: { access_token?: string | null }) => {
            client.token = tokens.access_token;
          }),
        };
        return client;
      });
      (youtube as Mock).mockImplementation(
        ({ auth }: { auth: { token?: string | null } }) => ({
          videos: {
            insert: vi.fn(
              async (params: {
                requestBody: { snippet: { title: string } };
              }) => {
                uploads.push([params.requestBody.snippet.title, auth.token]);
                return { data: { id: `id-${auth.token}` } };
              },
            ),
          },
        }),
      );

      const ids = await Promise.all([
        service.uploadVideo({
          ...mockUploadParams,
          credential: { ...mockCredential, accessToken: 'token-a' },
          title: 'video-a',
        }),
        service.uploadVideo({
          ...mockUploadParams,
          credential: { ...mockCredential, accessToken: 'token-b' },
          title: 'video-b',
        }),
      ]);

      expect(ids).toEqual(['id-token-a', 'id-token-b']);
      expect(uploads.sort()).toEqual([
        ['video-a', 'token-a'],
        ['video-b', 'token-b'],
      ]);
    });

    it('should initialize OAuth2 client with credentials', async () => {
      await service.uploadVideo(mockUploadParams);

      expect(OAuth2Client).toHaveBeenCalledWith(
        mockCredential.clientId,
        mockCredential.clientSecret,
        mockCredential.redirectUri,
      );

      expect(mockOAuth2Client.setCredentials).toHaveBeenCalledWith({
        access_token: mockCredential.accessToken,
        refresh_token: mockCredential.refreshToken,
      });
    });

    it('should register token refresh handler', async () => {
      await service.uploadVideo(mockUploadParams);

      expect(mockOAuth2Client.on).toHaveBeenCalledWith(
        'tokens',
        expect.any(Function),
      );
    });

    it('should download video from ingredients endpoint', async () => {
      await service.uploadVideo(mockUploadParams);

      expect(axios.get).toHaveBeenCalledWith(
        'https://api.example.com/ingredients/videos/ingredient-123',
        { responseType: 'stream' },
      );
    });

    it('should create output directory if it does not exist', async () => {
      (fs.existsSync as Mock).mockReturnValue(false);

      await service.uploadVideo(mockUploadParams);

      expect(fs.mkdirSync).toHaveBeenCalledWith(
        expect.stringContaining('youtube'),
        { recursive: true },
      );
    });

    it('should upload video with PUBLIC privacy status', async () => {
      await service.uploadVideo({
        ...mockUploadParams,
        status: PostStatus.PUBLIC,
      });

      expect(mockYoutubeAPI.videos.insert).toHaveBeenCalledWith(
        expect.objectContaining({
          requestBody: expect.objectContaining({
            status: { privacyStatus: 'public' },
          }),
        }),
        {},
      );
    });

    it('should upload video with PRIVATE privacy status', async () => {
      await service.uploadVideo({
        ...mockUploadParams,
        status: PostStatus.PRIVATE,
      });

      expect(mockYoutubeAPI.videos.insert).toHaveBeenCalledWith(
        expect.objectContaining({
          requestBody: expect.objectContaining({
            status: { privacyStatus: 'private' },
          }),
        }),
        {},
      );
    });

    it('should upload video with UNLISTED privacy status', async () => {
      await service.uploadVideo({
        ...mockUploadParams,
        status: PostStatus.UNLISTED,
      });

      expect(mockYoutubeAPI.videos.insert).toHaveBeenCalledWith(
        expect.objectContaining({
          requestBody: expect.objectContaining({
            status: { privacyStatus: 'unlisted' },
          }),
        }),
        {},
      );
    });

    it('should schedule video for future publication', async () => {
      const futureDate = new Date(Date.now() + 86400000); // Tomorrow

      await service.uploadVideo({
        ...mockUploadParams,
        scheduledDate: futureDate,
      });

      expect(mockYoutubeAPI.videos.insert).toHaveBeenCalledWith(
        expect.objectContaining({
          requestBody: expect.objectContaining({
            status: {
              privacyStatus: 'private',
              publishAt: futureDate.toISOString(),
            },
          }),
        }),
        {},
      );
    });

    it('sends the AI label and the audience declaration with an immediate upload', async () => {
      await service.uploadVideo({
        ...mockUploadParams,
        containsSyntheticMedia: true,
        selfDeclaredMadeForKids: false,
        status: PostStatus.PUBLIC,
      });

      expect(mockYoutubeAPI.videos.insert).toHaveBeenCalledWith(
        expect.objectContaining({
          requestBody: expect.objectContaining({
            status: {
              containsSyntheticMedia: true,
              privacyStatus: 'public',
              selfDeclaredMadeForKids: false,
            },
          }),
        }),
        {},
      );
    });

    it('sends the AI label with an upload scheduled for later', async () => {
      const futureDate = new Date(Date.now() + 86400000);

      await service.uploadVideo({
        ...mockUploadParams,
        containsSyntheticMedia: true,
        scheduledDate: futureDate,
      });

      expect(mockYoutubeAPI.videos.insert).toHaveBeenCalledWith(
        expect.objectContaining({
          requestBody: expect.objectContaining({
            status: {
              containsSyntheticMedia: true,
              privacyStatus: 'private',
              publishAt: futureDate.toISOString(),
            },
          }),
        }),
        {},
      );
    });

    it('should use public status for SCHEDULED with past date', async () => {
      const pastDate = new Date(Date.now() - 86400000); // Yesterday

      await service.uploadVideo({
        ...mockUploadParams,
        scheduledDate: pastDate,
        status: PostStatus.SCHEDULED,
      });

      expect(mockYoutubeAPI.videos.insert).toHaveBeenCalledWith(
        expect.objectContaining({
          requestBody: expect.objectContaining({
            status: { privacyStatus: 'public' },
          }),
        }),
        {},
      );
    });

    it('should default to private for unknown status', async () => {
      await service.uploadVideo({
        ...mockUploadParams,
        status: 'unknown-status' as PostStatus,
      });

      expect(mockYoutubeAPI.videos.insert).toHaveBeenCalledWith(
        expect.objectContaining({
          requestBody: expect.objectContaining({
            status: { privacyStatus: 'private' },
          }),
        }),
        {},
      );
    });

    it('should include video metadata in upload', async () => {
      await service.uploadVideo(mockUploadParams);

      expect(mockYoutubeAPI.videos.insert).toHaveBeenCalledWith(
        expect.objectContaining({
          part: ['snippet', 'status'],
          requestBody: expect.objectContaining({
            snippet: {
              description: 'Test video description',
              tags: ['test', 'video'],
              title: 'Test Video Title',
            },
          }),
        }),
        {},
      );
    });

    it('should use default title if not provided', async () => {
      await service.uploadVideo({
        ...mockUploadParams,
        title: '',
      });

      expect(mockYoutubeAPI.videos.insert).toHaveBeenCalledWith(
        expect.objectContaining({
          requestBody: expect.objectContaining({
            snippet: expect.objectContaining({
              title: 'Genfeed.ai Video',
            }),
          }),
        }),
        {},
      );
    });

    it('should return YouTube video ID on success', async () => {
      const result = await service.uploadVideo(mockUploadParams);

      expect(result).toBe('youtube-video-id-123');
    });

    it('should clean up local file after upload', async () => {
      (fs.existsSync as Mock)
        .mockReturnValueOnce(false) // Directory check
        .mockReturnValueOnce(true) // File cleanup check
        .mockReturnValueOnce(true); // Directory cleanup check

      await service.uploadVideo(mockUploadParams);

      expect(fs.unlinkSync).toHaveBeenCalled();
    });

    it('should remove empty directory after cleanup', async () => {
      (fs.existsSync as Mock)
        .mockReturnValueOnce(false) // Directory creation
        .mockReturnValueOnce(true) // File cleanup
        .mockReturnValueOnce(true); // Directory cleanup
      (fs.readdirSync as Mock).mockReturnValue([]);

      await service.uploadVideo(mockUploadParams);

      expect(fs.rmdirSync).toHaveBeenCalled();
    });

    it('removes the downloaded video when the upload fails', async () => {
      (fs.existsSync as Mock).mockReturnValue(true);
      (fs.readdirSync as Mock).mockReturnValue([]);
      mockYoutubeAPI.videos.insert.mockRejectedValue(new Error('quota'));

      await expect(service.uploadVideo(mockUploadParams)).rejects.toThrow(
        'quota',
      );

      expect(fs.unlinkSync).toHaveBeenCalledWith(
        expect.stringMatching(/youtube\/.+\/video\.mp4$/),
      );
    });

    it('should throw error if upload fails without video ID', async () => {
      mockYoutubeAPI.videos.insert.mockResolvedValue({
        data: { id: undefined },
      });

      await expect(service.uploadVideo(mockUploadParams)).rejects.toThrow(
        'Failed to upload video to YouTube',
      );
    });

    it('should throw error on API failure', async () => {
      const apiError = new Error('YouTube API error');
      mockYoutubeAPI.videos.insert.mockRejectedValue(apiError);

      await expect(service.uploadVideo(mockUploadParams)).rejects.toThrow(
        'YouTube API error',
      );
    });

    it('should throw error on download failure', async () => {
      (axios.get as Mock).mockRejectedValue(new Error('Download failed'));

      await expect(service.uploadVideo(mockUploadParams)).rejects.toThrow(
        'Download failed',
      );
    });

    it('should handle empty tags array', async () => {
      await service.uploadVideo({
        ...mockUploadParams,
        tags: [],
      });

      expect(mockYoutubeAPI.videos.insert).toHaveBeenCalledWith(
        expect.objectContaining({
          requestBody: expect.objectContaining({
            snippet: expect.objectContaining({
              tags: [],
            }),
          }),
        }),
        {},
      );
    });
  });

  it('uses a fresh exact-key capability for an enabled YouTube upload', async () => {
    const key = 'ingredients/videos/raw%2Fsource?#.mp4';
    const sign = vi
      .fn()
      .mockResolvedValue('https://s3.example/source?Signature=fresh');
    Object.defineProperty(service, 'configService', {
      value: { isAuthorizedMediaDeliveryEnabled: true },
    });
    Object.defineProperty(service, 's3Service', {
      value: { getPresignedDownloadUrlForStoredKey: sign },
    });
    await service.uploadVideo({ ...mockUploadParams, sourceStorageKey: key });
    expect(sign).toHaveBeenCalledWith(key, 300);
    expect(axios.get).toHaveBeenCalledWith(
      'https://s3.example/source?Signature=fresh',
      expect.objectContaining({ responseType: 'stream' }),
    );
  });

  it('rejects an enabled upload without a canonical key before downloading', async () => {
    Object.defineProperty(service, 'configService', {
      value: { isAuthorizedMediaDeliveryEnabled: true },
    });
    await expect(service.uploadVideo(mockUploadParams)).rejects.toThrow(
      'stored key',
    );
    expect(axios.get).not.toHaveBeenCalled();
    expect(mockYoutubeAPI.videos.insert).not.toHaveBeenCalled();
  });
});
