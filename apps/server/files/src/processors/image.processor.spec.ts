import { ImageProcessor } from '@files/processors/image.processor';
import type { FilesPortraitBlurService } from '@files/services/files/blur/files-portrait-blur.service';
import type { FilesImageToVideoService } from '@files/services/files/image-to-video/files-image-to-video.service';
import type { FilesKenBurnsEffectService } from '@files/services/files/ken-burns/files-ken-burns-effect.service';
import type { FilesSplitScreenService } from '@files/services/files/split/files-split-screen.service';
import type { WebSocketService } from '@files/services/websocket/websocket.service';
import type { ImageJobData } from '@files/shared/interfaces/job.interface';
import { createMockLogger, type MockLogger } from '@libs/logger/logger.mock';
import type { Job } from 'bullmq';

type MockJob = {
  data: ImageJobData;
  id: string;
  name: string;
};

const createJobData = (overrides?: Partial<ImageJobData>): ImageJobData => ({
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  id: 'image-job-1',
  ingredientId: 'ingredient-1',
  metadata: { websocketUrl: '/ws/images' },
  organizationId: 'org-1',
  params: {},
  type: 'image-to-video',
  userId: 'user-1',
  ...overrides,
});

const createJob = (
  name: string,
  overrides?: Partial<ImageJobData>,
): MockJob => ({
  data: createJobData(overrides),
  id: 'job-1',
  name,
});

describe('ImageProcessor', () => {
  let processor: ImageProcessor;
  /** What the browser is told over the websocket, in order. */
  let events: unknown[][];
  let run: ReturnType<typeof createRunners>;

  function createRunners() {
    return {
      'image-to-video': vi.fn().mockResolvedValue('/tmp/image-video.mp4'),
      'ken-burns-effect': vi.fn().mockResolvedValue('/tmp/ken-burns.mp4'),
      'portrait-blur': vi.fn().mockResolvedValue('/tmp/portrait.mp4'),
      'split-screen': vi.fn().mockResolvedValue('/tmp/split.mp4'),
    };
  }

  beforeEach(() => {
    events = [];
    run = createRunners();
    processor = new ImageProcessor(
      {
        emitError: async (...args: unknown[]) => {
          events.push(['error', ...args]);
        },
        emitSuccess: async (...args: unknown[]) => {
          events.push(['success', ...args]);
        },
      } as unknown as WebSocketService,
      {
        createVideoFromImages: run['image-to-video'],
      } as unknown as FilesImageToVideoService,
      {
        applyKenBurnsEffect: run['ken-burns-effect'],
      } as unknown as FilesKenBurnsEffectService,
      {
        createSplitScreenVideo: run['split-screen'],
      } as unknown as FilesSplitScreenService,
      {
        applyPortraitBlur: run['portrait-blur'],
      } as unknown as FilesPortraitBlurService,
      createMockLogger(),
    );
  });

  const runJob = (name: string, params?: ImageJobData['params']) =>
    processor.process(
      createJob(name, params && { params }) as unknown as Job<ImageJobData>,
    );

  const cases = [
    {
      name: 'image-to-video',
      outputPath: '/tmp/image-video.mp4',
      params: {
        dimensions: { height: 1080, width: 1080 },
        images: ['frame-0.jpg'],
        isWatermarkEnabled: true,
        slideText: [{ duration: 3, voiceText: 'Hello' }],
      },
      received: [
        ['frame-0.jpg'],
        expect.objectContaining({
          dimensions: { height: 1080, width: 1080 },
          isWatermarkEnabled: true,
          slideText: [{ duration: 3, voiceText: 'Hello' }],
        }),
        'ingredient-1',
      ],
    },
    {
      name: 'ken-burns-effect',
      outputPath: '/tmp/ken-burns.mp4',
      params: {
        duration: 4,
        fontFamily: 'inter',
        inputPath: '/tmp/input.jpg',
        isClipSelected: true,
      },
      received: [
        '/tmp/input.jpg',
        4,
        'ingredient-1',
        expect.objectContaining({ fontFamily: 'inter', isClipSelected: true }),
      ],
    },
    {
      name: 'split-screen',
      outputPath: '/tmp/split.mp4',
      params: { videos: ['top.mp4', 'bottom.mp4'] },
      received: [
        ['top.mp4', 'bottom.mp4'],
        'ingredient-1',
        expect.objectContaining({
          bottomClip: 'bottom.mp4',
          topClip: 'top.mp4',
        }),
      ],
    },
    {
      name: 'portrait-blur',
      outputPath: '/tmp/portrait.mp4',
      params: {
        inputPath: '/tmp/landscape.mp4',
        inputType: 'clips',
        videoFile: 'clip-0.mp4',
      },
      received: [
        '/tmp/landscape.mp4',
        'ingredient-1',
        expect.objectContaining({
          inputType: 'clips',
          videoFile: 'clip-0.mp4',
        }),
      ],
    },
  ] as const;

  it.each(cases)(
    'runs a $name job and announces its file',
    async ({ name, outputPath, params, received }) => {
      const result = await runJob(
        name,
        params as unknown as ImageJobData['params'],
      );

      expect(run[name].mock.calls).toEqual([received]);
      expect(result).toEqual({ outputPath, success: true });
      expect(events).toEqual([
        ['success', '/ws/images', result, 'user-1', undefined],
      ]);
    },
  );

  it.each(cases)(
    'reports a failed $name job and lets the queue see the failure',
    async ({ name }) => {
      run[name].mockRejectedValue(new Error('ffmpeg failed'));

      await expect(runJob(name)).rejects.toThrow('ffmpeg failed');
      expect(events).toEqual([
        ['error', '/ws/images', 'ffmpeg failed', 'user-1', undefined],
      ]);
    },
  );

  it.each(['resize-image', 'unknown-job'])(
    'fails a queued %s job without running it',
    async (name) => {
      await expect(runJob(name)).rejects.toThrow(
        `Unknown image job type: ${name}`,
      );
      expect(events).toEqual([]);
    },
  );
});
