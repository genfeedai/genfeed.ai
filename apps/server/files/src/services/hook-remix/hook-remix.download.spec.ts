import { ConfigService } from '@files/config/config.service';
import { FFmpegService } from '@files/services/ffmpeg/services/ffmpeg.service';
import { HookRemixService } from '@files/services/hook-remix/hook-remix.service';
import { S3Service } from '@files/services/s3/s3.service';
import { UploadService } from '@files/services/upload/upload.service';
import { YtDlpService } from '@files/services/ytdlp/ytdlp.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Test } from '@nestjs/testing';

const safeFetchMock = vi.hoisted(() => vi.fn());
vi.mock('@libs/security/destination-guard', () => ({
  safeFetch: safeFetchMock,
}));

describe('HookRemixService CTA download limits', () => {
  it('refuses a CTA clip above the size limit', async () => {
    safeFetchMock.mockResolvedValue(
      new Response('cta-bytes', {
        headers: { 'content-length': String(3 * 1024 * 1024 * 1024) },
      }),
    );
    const moduleRef = await Test.createTestingModule({
      providers: [
        HookRemixService,
        S3Service,
        {
          provide: ConfigService,
          useValue: {
            get: () => undefined,
            isAuthorizedMediaDeliveryEnabled: false,
          },
        },
        {
          provide: YtDlpService,
          useValue: { downloadVideo: vi.fn().mockResolvedValue(undefined) },
        },
        {
          provide: FFmpegService,
          useValue: {
            concatenateVideos: vi.fn().mockResolvedValue(undefined),
            trimVideo: vi.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: UploadService,
          useValue: {
            uploadToS3: vi.fn().mockResolvedValue({ publicUrl: 'uploaded' }),
          },
        },
        {
          provide: LoggerService,
          useValue: { error: vi.fn(), log: vi.fn(), warn: vi.fn() },
        },
      ],
    }).compile();

    const result = await moduleRef.get(HookRemixService).processHookRemix({
      brandId: 'brand-1',
      ctaVideoUrl: 'https://cdn.example.com/cta.mp4',
      hookDurationSeconds: 3,
      jobId: 'job-cta-limit',
      organizationId: 'org-1',
      userId: 'user-1',
      youtubeUrl: 'https://youtube.com/watch?v=test',
    });

    expect(result).toMatchObject({ success: false });
    expect(result.error).toMatch(/size limit/);
  });
});
