import { FileQueueService } from '@api/services/files-microservice/queue/file-queue.service';
import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { MediaUrlService } from '@api/services/media-urls/media-url.service';
import { WhisperService } from '@api/services/whisper/whisper.service';
import { MAX_FILE_SIZE } from '@genfeedai/contracts/constants';
import { ConfigService } from '@libs/config/config.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import { LoggerService } from '@libs/logger/logger.service';
import { safeFetch } from '@libs/security/destination-guard';
import { Test, TestingModule } from '@nestjs/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@libs/security/destination-guard', () => ({ safeFetch: vi.fn() }));
const safeFetchMock = vi.mocked(safeFetch);

type UploadedAudioFile = {
  buffer: Buffer;
  originalname?: string;
};

type Download = { guard: unknown; hasDeadline: boolean; url: string };

describe('WhisperService', () => {
  let service: WhisperService;
  let isIssuerEnabled = false;
  let cdnUrl = 'https://cdn.genfeed.ai';
  let ingredientsEndpoint = 'https://api.test.com';
  const mediaIssuer = { issueServerPublish: vi.fn() };
  let replicateMock: Record<string, ReturnType<typeof vi.fn>>;
  let fileQueueMock: Record<string, ReturnType<typeof vi.fn>>;
  let logger: LoggerService;
  let mediaUrlMock: {
    buildUrl: ReturnType<typeof vi.fn>;
    buildUrlFromAbsolute: ReturnType<typeof vi.fn>;
  };
  let conversions: Record<string, unknown>[];
  const audioSettings = {
    audioBitrate: '128k',
    audioCodec: 'libmp3lame',
    format: 'mp3',
  };
  let downloads: Download[];
  let transcriptions: Record<string, unknown>[];
  let loggedErrors: unknown[][];
  const recordDownload = (url: string, init?: RequestInit, guard?: unknown) => {
    downloads.push({
      guard,
      hasDeadline: init?.signal instanceof AbortSignal,
      url,
    });
  };

  beforeEach(async () => {
    isIssuerEnabled = false;
    cdnUrl = 'https://cdn.genfeed.ai';
    ingredientsEndpoint = 'https://api.test.com';
    conversions = [];
    downloads = [];
    transcriptions = [];
    loggedErrors = [];
    safeFetchMock.mockReset().mockImplementation(async (url, init, guard) => {
      recordDownload(String(url), init, guard);
      return new Response(Buffer.from('video-data'));
    });
    mediaIssuer.issueServerPublish.mockReset();
    replicateMock = {
      transcribeAudio: vi.fn(async (input: Record<string, unknown>) => {
        transcriptions.push(input);
        return {
          duration: 5,
          language: 'en',
          segments: [{ end: 5, start: 0, text: 'Hello world' }],
          text: 'Hello world',
        };
      }),
    };
    fileQueueMock = {
      processVideo: vi.fn(async (job: { params: Record<string, unknown> }) => {
        conversions.push(job.params);
        return { jobId: 'job-123' };
      }),
      waitForJob: vi.fn().mockResolvedValue({
        s3Key: 'ingredients/audio/whisper-1',
        success: true,
        url: 'https://cdn.genfeed.ai/ingredients/audio/whisper-1',
      }),
    };
    logger = createMockLogger({
      error: (...args: unknown[]) => loggedErrors.push(args),
    });
    mediaUrlMock = {
      buildUrl: vi.fn(
        (key: string) => `https://cdn.genfeed.ai/${key}?Signature=signed`,
      ),
      buildUrlFromAbsolute: vi.fn((url: string) => url),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        { provide: AuthorizedMediaUrlService, useValue: mediaIssuer },
        WhisperService,
        {
          provide: ConfigService,
          useValue: {
            get: vi.fn().mockReturnValue('test-endpoint'),
            get isAuthorizedMediaDeliveryEnabled() {
              return isIssuerEnabled;
            },
            get cdnUrl() {
              return cdnUrl;
            },
            get ingredientsEndpoint() {
              return ingredientsEndpoint;
            },
          },
        },
        { provide: LoggerService, useValue: logger },
        { provide: FileQueueService, useValue: fileQueueMock },
        { provide: ReplicateService, useValue: replicateMock },
        { provide: MediaUrlService, useValue: mediaUrlMock },
      ],
    }).compile();

    service = module.get<WhisperService>(WhisperService);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('transcribeAudio', () => {
    it('should transcribe audio from a file buffer', async () => {
      const file = {
        buffer: Buffer.from('audio-data'),
        originalname: 'test.mp3',
      } as UploadedAudioFile;

      const result = await service.transcribeAudio(file);
      expect(result).toBe('Hello world');
      expect(transcriptions).toEqual([
        {
          audio: {
            data: file.buffer,
            filename: 'test.mp3',
            type: 'buffer',
          },
        },
      ]);
    });

    it('should use default filename when originalname is empty', async () => {
      const file = {
        buffer: Buffer.from('audio-data'),
        originalname: '',
      } as UploadedAudioFile;

      await service.transcribeAudio(file);
      expect(transcriptions).toEqual([
        {
          audio: {
            data: file.buffer,
            filename: 'audio.mp3',
            type: 'buffer',
          },
        },
      ]);
    });

    it('should propagate errors from replicate service', async () => {
      replicateMock.transcribeAudio.mockRejectedValue(
        new Error('Replicate API error'),
      );

      const file = {
        buffer: Buffer.from('audio-data'),
        originalname: 'test.mp3',
      } as UploadedAudioFile;

      await expect(service.transcribeAudio(file)).rejects.toThrow(
        'Replicate API error',
      );
      expect(loggedErrors).toHaveLength(1);
    });
  });

  describe('transcribeUrl', () => {
    it('should transcribe audio from a URL', async () => {
      const result = await service.transcribeUrl(
        'https://example.com/audio.mp3',
      );
      expect(result).toEqual({
        duration: 5,
        language: 'en',
        segments: [{ end: 5, start: 0, text: 'Hello world' }],
        srt: expect.stringContaining('Hello world'),
        text: 'Hello world',
      });
    });

    it('should generate SRT with segments', async () => {
      replicateMock.transcribeAudio.mockResolvedValue({
        duration: 10,
        language: 'en',
        segments: [
          { end: 5, start: 0, text: 'Hello' },
          { end: 10, start: 5, text: 'World' },
        ],
        text: 'Hello World',
      });

      const result = await service.transcribeUrl(
        'https://example.com/audio.mp3',
      );
      expect(result.srt).toContain('1\n00:00:00,000 --> 00:00:05,000\nHello');
      expect(result.srt).toContain('2\n00:00:05,000 --> 00:00:10,000\nWorld');
    });

    it('keeps only the timed text of the speech model response', async () => {
      replicateMock.transcribeAudio.mockResolvedValue({
        duration: 5,
        language: 'en',
        segments: [
          {
            avg_logprob: -0.2,
            end: 5,
            id: 0,
            seek: 0,
            start: 0,
            text: 'Hello',
            tokens: [1, 2],
            words: [{ end: 5, probability: 0.9, start: 0, word: 'Hello' }],
          },
        ],
        text: 'Hello',
      });

      const result = await service.transcribeUrl(
        'https://example.com/audio.mp3',
      );
      expect(result.segments).toEqual([
        {
          end: 5,
          start: 0,
          text: 'Hello',
          words: [{ end: 5, start: 0, word: 'Hello' }],
        },
      ]);
    });

    it('should fallback to single SRT entry when no segments', async () => {
      replicateMock.transcribeAudio.mockResolvedValue({
        duration: 3,
        language: 'en',
        segments: [],
        text: 'Short clip',
      });

      const result = await service.transcribeUrl(
        'https://example.com/audio.mp3',
      );
      expect(result.srt).toBe('1\n00:00:00,000 --> 00:00:03,000\nShort clip');
    });

    it('should pass language parameter', async () => {
      await service.transcribeUrl('https://example.com/audio.mp3', 'fr');
      expect(transcriptions).toEqual([
        expect.objectContaining({ language: 'fr' }),
      ]);
    });

    it('should propagate HTTP errors', async () => {
      safeFetchMock.mockRejectedValue(new Error('Network error'));

      await expect(
        service.transcribeUrl('https://example.com/audio.mp3'),
      ).rejects.toThrow('Network error');
    });
  });

  it('times the words of a stored video from its extracted audio', async () => {
    const words = [{ endSeconds: 0.5, startSeconds: 0, text: 'Hello' }];
    replicateMock.transcribeWords = vi.fn().mockResolvedValue(words);

    await expect(
      service.transcribeVideoWords(
        'video-1',
        { s3Key: 'ingredients/avatars/video-1.mp4' },
        'org-1',
      ),
    ).resolves.toEqual(words);
    expect(conversions).toEqual([
      {
        ...audioSettings,
        s3Key: 'ingredients/avatars/video-1.mp4',
      },
    ]);
    expect(replicateMock.transcribeWords).toHaveBeenCalledWith({
      data: Buffer.from('video-data'),
      filename: 'video-1.mp3',
    });
  });

  describe('generateCaptions', () => {
    it('converts a fresh organization-bound grant instead of a supplied source when activated', async () => {
      isIssuerEnabled = true;
      mediaIssuer.issueServerPublish.mockImplementation(
        async (organizationId: string, ids: string[]) =>
          new Map(
            ids.map((id) => [
              id,
              `https://cdn.genfeed.ai/opaque-original?Signature=${organizationId}`,
            ]),
          ),
      );
      mediaUrlMock.buildUrlFromAbsolute.mockImplementation(
        (url: string) => `${url}&resigned=true`,
      );
      await service.generateCaptions(
        'ingredient-123',
        { s3Key: 'foreign/caller-key.mp4' },
        'org-1',
      );
      // The issued grant is used exactly as issued: not re-signed, and never
      // the caller-supplied key.
      expect(conversions).toEqual([
        {
          ...audioSettings,
          inputPath: 'https://cdn.genfeed.ai/opaque-original?Signature=org-1',
        },
      ]);
    });

    it('requires organization proof and never falls back to an ID-derived URL when activated', async () => {
      isIssuerEnabled = true;
      await expect(service.generateCaptions('ingredient-123')).rejects.toThrow(
        'organization-bound',
      );
      mediaIssuer.issueServerPublish.mockResolvedValue(new Map());
      await expect(
        service.generateCaptions('ingredient-123', undefined, 'org-1'),
      ).rejects.toThrow('unavailable');
      expect(conversions).toEqual([]);
      expect(downloads).toEqual([]);
    });

    it('uses the same single-entry SRT fallback when no segments exist', async () => {
      replicateMock.transcribeAudio.mockResolvedValue({
        duration: 3,
        language: 'en',
        segments: [],
        text: 'Short clip',
      });

      await expect(service.generateCaptions('ingredient-123')).resolves.toBe(
        '1\n00:00:00,000 --> 00:00:03,000\nShort clip',
      );
    });

    it.each([
      [403, 'Media download is unavailable (HTTP 403)'],
      [404, 'Media download is unavailable (HTTP 404)'],
      [502, 'Media download is unavailable (HTTP 502)'],
    ])(
      'names HTTP %i when the media URL refuses the download',
      async (status, message) => {
        safeFetchMock.mockResolvedValue(new Response('denied', { status }));

        await expect(
          service.transcribeUrl('https://example.com/audio.mp3'),
        ).rejects.toThrow(message);
      },
    );

    it('gives the files service the stored key of the video', async () => {
      await service.generateCaptions('ingredient-123', {
        s3Key: 'ingredients/videos/ingredient-123.mp4',
      });

      expect(conversions).toEqual([
        { ...audioSettings, s3Key: 'ingredients/videos/ingredient-123.mp4' },
      ]);
    });

    it('gives the files service the signed URL of a video without a key', async () => {
      mediaUrlMock.buildUrlFromAbsolute.mockImplementation(
        (url: string) => `${url}?Signature=signed`,
      );

      await service.generateCaptions('ingredient-123', {
        metadata: { result: 'https://cdn.genfeed.ai/videos/external.mp4' },
      });

      expect(conversions).toEqual([
        {
          ...audioSettings,
          inputPath:
            'https://cdn.genfeed.ai/videos/external.mp4?Signature=signed',
        },
      ]);
    });

    it('gives the files service the ingredient URL when no source is known', async () => {
      await service.generateCaptions('ingredient-123');

      expect(conversions).toEqual([
        {
          ...audioSettings,
          inputPath: 'https://api.test.com/videos/ingredient-123',
        },
      ]);
    });

    it('reads the converted audio through a signed URL', async () => {
      await service.generateCaptions('ingredient-123');

      expect(downloads).toEqual([
        {
          guard: {
            allowPrivateNetwork: true,
            allowedOrigins: ['https://cdn.genfeed.ai'],
          },
          hasDeadline: true,
          url: 'https://cdn.genfeed.ai/ingredients/audio/whisper-1?Signature=signed',
        },
      ]);
      expect(transcriptions).toEqual([
        {
          audio: {
            data: Buffer.from('video-data'),
            filename: 'ingredient-123.mp3',
            type: 'buffer',
          },
        },
      ]);
    });

    it('does not transcribe when the conversion fails', async () => {
      fileQueueMock.waitForJob.mockRejectedValue(
        new Error('Media download failed (404)'),
      );

      await expect(service.generateCaptions('ingredient-123')).rejects.toThrow(
        'Caption generation failed: Media download failed (404)',
      );
      expect(transcriptions).toEqual([]);
    });
  });

  describe('guarded media download boundary', () => {
    it('uses the canonical guarded transport for untrusted transcription media', async () => {
      const audioUrl = 'https://external.example/audio.mp3?token=opaque';
      await service.transcribeUrl(audioUrl);
      expect(downloads).toEqual([
        {
          guard: { allowPrivateNetwork: false },
          hasDeadline: true,
          url: audioUrl,
        },
      ]);
    });

    it('does not grant external media the configured CDN private-network exception', async () => {
      await service.transcribeUrl('http://127.0.0.1:3010/private.mp3');
      expect(downloads).toEqual([
        {
          guard: { allowPrivateNetwork: false },
          hasDeadline: true,
          url: 'http://127.0.0.1:3010/private.mp3',
        },
      ]);
    });

    it('preserves configured private CDN delivery without allowing a different port', async () => {
      cdnUrl = 'http://127.0.0.1:9000';
      await service.transcribeUrl(`${cdnUrl}/audio.mp3`);
      await service.transcribeUrl('http://127.0.0.1:9001/audio.mp3');
      expect(downloads).toEqual([
        {
          guard: { allowPrivateNetwork: true, allowedOrigins: [cdnUrl] },
          hasDeadline: true,
          url: `${cdnUrl}/audio.mp3`,
        },
        {
          guard: { allowPrivateNetwork: false },
          hasDeadline: true,
          url: 'http://127.0.0.1:9001/audio.mp3',
        },
      ]);
    });

    it('does not transcribe when the converted audio is blocked', async () => {
      safeFetchMock.mockRejectedValue(new Error('Blocked converted audio'));
      await expect(service.generateCaptions('ingredient-123')).rejects.toThrow(
        'Blocked converted audio',
      );
      expect(transcriptions).toEqual([]);
    });

    it('preserves read errors while attempting cancellation and releasing the reader', async () => {
      const reader = {
        cancel: vi.fn().mockRejectedValue(new Error('cancel failure')),
        read: vi.fn().mockRejectedValue(new Error('stream interrupted')),
        releaseLock: vi.fn(),
      };
      safeFetchMock.mockResolvedValue({
        ok: true,
        headers: new Headers(),
        body: { getReader: () => reader },
      } as unknown as Response);
      await expect(
        service.transcribeUrl('https://external.example/audio.mp3'),
      ).rejects.toThrow('stream interrupted');
      expect(reader.cancel).toHaveBeenCalledOnce();
      expect(reader.releaseLock).toHaveBeenCalledOnce();
      expect(transcriptions).toEqual([]);
    });

    it('rejects declared oversized media before transcription and cancels its body', async () => {
      const cancel = vi.fn();
      const body = new ReadableStream({ cancel });
      safeFetchMock.mockResolvedValue(
        new Response(body, {
          headers: { 'content-length': String(MAX_FILE_SIZE + 1) },
        }),
      );
      await expect(
        service.transcribeUrl('https://external.example/audio.mp3'),
      ).rejects.toThrow('size limit');
      expect(cancel).toHaveBeenCalledOnce();
      expect(transcriptions).toEqual([]);
    });

    it('bounds streamed media without trusting content-length and releases its reader', async () => {
      const reader = {
        cancel: vi.fn().mockResolvedValue(undefined),
        read: vi.fn().mockResolvedValue({
          done: false,
          value: { byteLength: MAX_FILE_SIZE + 1 },
        }),
        releaseLock: vi.fn(),
      };
      safeFetchMock.mockResolvedValue({
        ok: true,
        headers: new Headers(),
        body: { getReader: () => reader },
      } as unknown as Response);
      await expect(
        service.transcribeUrl('https://external.example/audio.mp3'),
      ).rejects.toThrow('size limit');
      expect(reader.cancel).toHaveBeenCalledOnce();
      expect(reader.releaseLock).toHaveBeenCalledOnce();
      expect(transcriptions).toEqual([]);
    });

    it('retains its deadline while consuming a stalled response body', async () => {
      vi.useFakeTimers();
      let cancel: ReturnType<typeof vi.fn> | undefined;
      safeFetchMock.mockImplementation(async (_url, init) => {
        cancel = vi.fn().mockResolvedValue(undefined);
        const reader = {
          cancel,
          releaseLock: vi.fn(),
          read: () =>
            new Promise((_resolve, reject) => {
              init?.signal?.addEventListener(
                'abort',
                () => reject(new Error('body aborted')),
                { once: true },
              );
            }),
        };
        return {
          ok: true,
          headers: new Headers(),
          body: { getReader: () => reader },
        } as unknown as Response;
      });
      const failure = expect(
        service.transcribeUrl('https://external.example/audio.mp3'),
      ).rejects.toThrow('timeout');
      await vi.advanceTimersByTimeAsync(60_001);
      await failure;
      expect(cancel).toHaveBeenCalledOnce();
      expect(transcriptions).toEqual([]);
    });

    it('times out stalled response headers before any provider call', async () => {
      vi.useFakeTimers();
      safeFetchMock.mockImplementation(
        (_url, init) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener(
              'abort',
              () => reject(new Error('media timeout')),
              { once: true },
            );
          }),
      );
      const failure = expect(
        service.transcribeUrl('https://external.example/audio.mp3'),
      ).rejects.toThrow('timeout');
      await vi.advanceTimersByTimeAsync(60_001);
      await failure;
      expect(transcriptions).toEqual([]);
    });
  });
});
