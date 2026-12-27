import { hashToken } from '@api/auth/shared/pkce.util';
import { PublicClipperToolStoreService } from '@api/services/public-clipper-tool/public-clipper-tool-store.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { RedisService } from '@libs/redis/redis.service';
import { GoneException } from '@nestjs/common';

const storedHighlightWithoutTags = {
  clip_type: 'educational',
  end_time: 40,
  id: 'moment-1',
  start_time: 10,
  summary: 'Useful moment',
  title: 'Useful moment',
  virality_score: 80,
};

const storedHighlight = {
  ...storedHighlightWithoutTags,
  tags: ['educational'],
};

const storedTranscriptSegment = {
  end: 40,
  start: 0,
  text: 'Transcript',
};

function storedSession(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    createdAt: '2026-08-26T10:00:00.000Z',
    expiresAt: '2026-08-26T12:00:00.000Z',
    highlights: [],
    id: 'session-1',
    language: 'en',
    preview: { status: 'available' },
    progress: 0,
    sourceFingerprint: 'fingerprint',
    sourceVideoUrl: 'https://www.youtube.com/watch?v=abc12345',
    status: 'queued',
    transcriptSegments: [],
    ...overrides,
  };
}

describe('PublicClipperToolStoreService', () => {
  const redis = { eval: vi.fn(), get: vi.fn() };
  const redisService = { getPublisher: vi.fn(() => redis) };
  const logger = createMockLogger();
  const previewToken = 'a'.repeat(43);
  let service: PublicClipperToolStoreService;

  beforeEach(() => {
    vi.clearAllMocks();
    redis.eval.mockResolvedValue(1);
    redis.get.mockResolvedValue(null);
    service = new PublicClipperToolStoreService(
      redisService as unknown as RedisService,
      logger,
    );
  });

  it('atomically releases the failed session and only its matching locks', async () => {
    await service.releaseFailedSession(
      previewToken,
      'source-fingerprint',
      'request-key-1',
    );

    expect(redis.eval).toHaveBeenCalledWith(
      expect.any(String),
      3,
      `public-youtube-clipper:session:${hashToken(previewToken)}`,
      'public-youtube-clipper:duplicate:source-fingerprint',
      `public-youtube-clipper:idempotency:${hashToken(
        'source-fingerprint:request-key-1',
      )}`,
      previewToken,
    );
  });

  it('keeps the original queue failure authoritative if cleanup is unavailable', async () => {
    redis.eval.mockRejectedValueOnce(new Error('redis unavailable'));

    await expect(
      service.releaseFailedSession(previewToken, 'source-fingerprint'),
    ).resolves.toBeUndefined();

    expect(logger.warn).toHaveBeenCalledWith(
      'Failed public YouTube clip reservation cleanup failed',
      expect.objectContaining({
        code: 'public_youtube_clipper_failed_reservation_cleanup_failed',
      }),
    );
  });

  it('preserves valid stored highlight and transcript arrays', async () => {
    redis.get.mockResolvedValue(
      JSON.stringify(
        storedSession({
          highlights: [storedHighlight],
          preview: {
            isVerticalJob: true,
            jobId: 'preview-job-1',
            recommendationId: 'moment-1',
            s3Key: 'previews/preview-1.mp4',
            status: 'ready',
            url: 'https://cdn.example/preview-1.mp4',
          },
          sourceArtifact: {
            contentType: 'video/mp4',
            durationSeconds: 120,
            mediaUrl: 'https://cdn.example/source.mp4',
            storageKey: 'sources/source.mp4',
          },
          transcriptSegments: [storedTranscriptSegment],
        }),
      ),
    );

    await expect(service.getSession(previewToken)).resolves.toMatchObject({
      highlights: [storedHighlight],
      preview: {
        isVerticalJob: true,
        jobId: 'preview-job-1',
        recommendationId: 'moment-1',
        s3Key: 'previews/preview-1.mp4',
        status: 'ready',
        url: 'https://cdn.example/preview-1.mp4',
      },
      sourceArtifact: {
        contentType: 'video/mp4',
        durationSeconds: 120,
        mediaUrl: 'https://cdn.example/source.mp4',
        storageKey: 'sources/source.mp4',
      },
      transcriptSegments: [storedTranscriptSegment],
    });
  });

  it.each([
    [
      'missing arrays',
      { highlights: undefined, transcriptSegments: undefined },
    ],
    ['Lua cjson empty objects', { highlights: {}, transcriptSegments: {} }],
  ])('normalizes %s to empty stored arrays', async (_label, overrides) => {
    redis.get.mockResolvedValue(JSON.stringify(storedSession(overrides)));

    await expect(service.getSession(previewToken)).resolves.toMatchObject({
      highlights: [],
      transcriptSegments: [],
    });
  });

  it.each([
    ['missing tags', undefined],
    ['Lua cjson empty-object tags', {}],
  ])('normalizes %s on a valid stored highlight', async (_label, tags) => {
    const highlight = {
      ...storedHighlightWithoutTags,
      ...(tags === undefined ? {} : { tags }),
    };
    redis.get.mockResolvedValue(
      JSON.stringify(storedSession({ highlights: [highlight] })),
    );

    await expect(service.getSession(previewToken)).resolves.toMatchObject({
      highlights: [{ ...storedHighlightWithoutTags, tags: [] }],
    });
  });

  it('normalizes missing highlight prose and preserves empty prose values', async () => {
    redis.get.mockResolvedValue(
      JSON.stringify(
        storedSession({
          highlights: [
            {
              end_time: 40,
              id: 'moment-1',
              start_time: 10,
              tags: ['', '  '],
              virality_score: 80,
            },
            {
              clip_type: '',
              end_time: 50,
              id: 'moment-2',
              start_time: 40,
              summary: '  ',
              tags: [],
              title: '',
              virality_score: 70,
            },
          ],
          transcriptSegments: [
            { end: 10, start: 0, text: '' },
            { end: 20, start: 10, text: '  ' },
          ],
        }),
      ),
    );

    await expect(service.getSession(previewToken)).resolves.toMatchObject({
      highlights: [
        {
          clip_type: '',
          summary: '',
          tags: ['', '  '],
          title: '',
        },
        {
          clip_type: '',
          summary: '  ',
          tags: [],
          title: '',
        },
      ],
      transcriptSegments: [
        { end: 10, start: 0, text: '' },
        { end: 20, start: 10, text: '  ' },
      ],
    });
  });

  it('normalizes null highlight prose without normalizing transcript text', async () => {
    redis.get.mockResolvedValue(
      JSON.stringify(
        storedSession({
          highlights: [
            {
              clip_type: null,
              end_time: 40,
              id: 'moment-1',
              start_time: 10,
              summary: null,
              tags: null,
              title: null,
              virality_score: 80,
            },
          ],
        }),
      ),
    );

    await expect(service.getSession(previewToken)).resolves.toMatchObject({
      highlights: [
        {
          clip_type: '',
          summary: '',
          tags: [],
          title: '',
        },
      ],
    });
  });

  it.each([
    ['a nonempty highlights object', { highlights: { bad: true } }],
    ['a scalar highlights value', { highlights: 'bad' }],
    [
      'a nonempty transcript array object',
      { transcriptSegments: { bad: true } },
    ],
    ['a scalar transcript value', { transcriptSegments: 1 }],
    [
      'a malformed highlight member',
      { highlights: [{ ...storedHighlight, end_time: '40' }] },
    ],
    [
      'nonempty highlight tags object',
      { highlights: [{ ...storedHighlightWithoutTags, tags: { bad: true } }] },
    ],
    [
      'scalar highlight tags',
      { highlights: [{ ...storedHighlightWithoutTags, tags: 'bad' }] },
    ],
    [
      'a malformed highlight tag member',
      { highlights: [{ ...storedHighlightWithoutTags, tags: [1] }] },
    ],
    [
      'a malformed transcript member',
      { transcriptSegments: [{ end: 40, start: 0 }] },
    ],
    [
      'a null transcript text value',
      { transcriptSegments: [{ end: 40, start: 0, text: null }] },
    ],
    ['a null highlights field', { highlights: null }],
    [
      'a null structural highlight ID',
      { highlights: [{ ...storedHighlight, id: null }] },
    ],
    ['an empty required session ID', { id: '' }],
    ['a nonnumeric progress value', { progress: null }],
    ['an unsupported session status', { status: 'unknown' }],
    ['an unsupported preview status', { preview: { status: 'unknown' } }],
    [
      'a malformed source artifact',
      { sourceArtifact: { contentType: 'video/mp4' } },
    ],
  ])('rejects %s with the bounded expired response', async (_label, patch) => {
    redis.get.mockResolvedValue(JSON.stringify(storedSession(patch)));

    try {
      await service.getSession(previewToken);
      expect.unreachable('Expected malformed stored session to be rejected');
    } catch (error) {
      expect(error).toBeInstanceOf(GoneException);
      expect((error as GoneException).getResponse()).toEqual({
        code: 'public_youtube_clipper_expired_or_claimed',
        detail: 'This free-tool session has expired or was already claimed.',
        title: 'Gone',
      });
    }
  });

  it('logs only a stable non-reportable reason for invalid sessions', async () => {
    redis.get.mockResolvedValue(
      JSON.stringify(
        storedSession({
          highlights: { leaked: 'sensitive-session-payload' },
        }),
      ),
    );

    await expect(service.getSession(previewToken)).rejects.toBeInstanceOf(
      GoneException,
    );

    expect(logger.warn).toHaveBeenCalledWith(
      'Invalid public YouTube clip session',
      {
        code: 'public_youtube_clipper_session_invalid',
        reason: 'Invalid public clip session array',
        reportToSentry: false,
      },
    );
    const logged = JSON.stringify(logger.warn.mock.calls);
    expect(logged).not.toContain(previewToken);
    expect(logged).not.toContain('sensitive-session-payload');
  });
});
