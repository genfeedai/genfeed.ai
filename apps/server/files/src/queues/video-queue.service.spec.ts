import { VideoQueueService } from '@files/queues/video-queue.service';
import type { VideoJobData } from '@files/shared/interfaces/job.interface';
import {
  FILE_JOB_PRIORITY as JOB_PRIORITY,
  FILE_JOB_TYPES as JOB_TYPES,
} from '@genfeedai/contracts/queue';
import type { JobsOptions, Queue } from 'bullmq';

const UUID = /^[a-f0-9]{8}-[a-f0-9-]{27}$/;
const SOURCE_INGREDIENT = `c${'a'.repeat(48)}`;

interface QueuedJob {
  data: VideoJobData;
  getState: () => Promise<string>;
  id: string;
  name: string;
  opts: JobsOptions;
  retry: (state: string) => Promise<void>;
  state: string;
}

/** A queue that keeps its jobs the way BullMQ does: a known id is not added twice. */
function createQueue() {
  const jobs = new Map<string, QueuedJob>();
  const control = {
    /** Runs instead of the retry, to stand in for a race or a lost connection. */
    onRetry: undefined as ((job: QueuedJob) => void) | undefined,
  };
  const queue = {
    add: async (name: string, data: VideoJobData, opts: JobsOptions) => {
      const id = String(opts.jobId);
      const known = jobs.get(id);
      if (known) return known;
      const job: QueuedJob = {
        data,
        getState: async () => job.state,
        id,
        name,
        opts,
        retry: async (state) => {
          if (control.onRetry) return control.onRetry(job);
          if (job.state !== state) throw new Error(`Job is not ${state}`);
          job.state = 'waiting';
        },
        state: 'waiting',
      };
      jobs.set(id, job);
      return job;
    },
    getJob: async (id: string) => jobs.get(id),
  } as unknown as Queue<VideoJobData>;
  return { control, jobs, queue };
}

function createData(overrides: Partial<VideoJobData> = {}): VideoJobData {
  return {
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    id: 'request-1',
    ingredientId: 'ingredient-1',
    metadata: { websocketUrl: '/videos/ingredient-1' },
    organizationId: 'org-1',
    params: {},
    type: JOB_TYPES.ADD_CAPTIONS,
    userId: 'user-1',
    ...overrides,
  };
}

describe('VideoQueueService', () => {
  let world: ReturnType<typeof createQueue>;
  let service: VideoQueueService;

  const jobs = () => [...world.jobs.values()];

  beforeEach(() => {
    world = createQueue();
    service = new VideoQueueService(world.queue);
  });

  it.each([
    ['addResizeJob', JOB_TYPES.RESIZE_VIDEO, 3, 2000],
    ['addChannelConversionJob', JOB_TYPES.CONVERT_FOR_CHANNEL, 2, 3000],
    ['addMergeJob', JOB_TYPES.MERGE_VIDEOS, 2, 5000],
    ['addCaptionsJob', JOB_TYPES.ADD_CAPTIONS, 3, 2000],
    ['addReverseJob', JOB_TYPES.REVERSE_VIDEO, 3, 2000],
    ['addMirrorJob', JOB_TYPES.MIRROR_VIDEO, 3, 2000],
    ['addRepostVariantJob', JOB_TYPES.REPOST_VARIANT_VIDEO, 3, 2000],
    ['addTextOverlayJob', JOB_TYPES.ADD_TEXT_OVERLAY, 3, 2000],
    ['addPortraitConversionJob', JOB_TYPES.CONVERT_TO_PORTRAIT, 3, 3000],
    ['addVideoToAudioJob', JOB_TYPES.VIDEO_TO_AUDIO, 3, 2000],
    ['addTrimJob', JOB_TYPES.TRIM_VIDEO, 3, 2000],
    ['addClipTrimJob', JOB_TYPES.CLIP_TRIM, 3, 2000],
    [
      'addExtractReferenceFramesJob',
      JOB_TYPES.EXTRACT_REFERENCE_FRAMES,
      2,
      1000,
    ],
    ['addHookRemixJob', JOB_TYPES.HOOK_REMIX, 2, 2000],
  ] as const)(
    '%s queues a %s job with %i attempts',
    async (method, name, attempts, delay) => {
      const data = createData();

      await service[method](data);

      expect(jobs()).toMatchObject([
        {
          data,
          id: expect.stringMatching(UUID),
          name,
          opts: {
            attempts,
            backoff: { delay, type: 'exponential' },
            priority: JOB_PRIORITY.NORMAL,
          },
        },
      ]);
    },
  );

  it('queues GIFs behind the other jobs, unless the caller sets a priority', async () => {
    await service.addGifConversionJob(createData());
    await service.addGifConversionJob(
      createData({ priority: JOB_PRIORITY.HIGH }),
    );

    expect(jobs()).toMatchObject([
      { name: JOB_TYPES.VIDEO_TO_GIF, opts: { priority: JOB_PRIORITY.LOW } },
      { name: JOB_TYPES.VIDEO_TO_GIF, opts: { priority: JOB_PRIORITY.HIGH } },
    ]);
  });

  it.each(['addCaptionsJob', 'addClipTrimJob', 'addVideoToAudioJob'] as const)(
    '%s queues one raw-cut step once',
    async (method) => {
      const data = createData({ id: 'raw-cut-step-clip-1' });

      await service[method](data);
      await service[method](data);

      expect(jobs()).toMatchObject([{ id: 'raw-cut-step-clip-1' }]);
    },
  );

  it.each([
    'addCaptionsJob',
    'addClipTrimJob',
    'addMergeJob',
    'addVideoToAudioJob',
  ] as const)(
    '%s queues an ordinary request again each time',
    async (method) => {
      await service[method](createData());
      await service[method](createData());

      expect(jobs()).toHaveLength(2);
    },
  );

  it.each([
    { id: 'agent-source-arbitrary' },
    { id: 'agent-source-arbitrary', ingredientId: 'arbitrary' },
    { id: `agent-source-c${'b'.repeat(48)}` },
    {
      id: `agent-source-${SOURCE_INGREDIENT}:foreign`,
      ingredientId: `${SOURCE_INGREDIENT}:foreign`,
    },
  ])('does not accept %o as an agent source', async (overrides) => {
    const data = createData({ ingredientId: SOURCE_INGREDIENT, ...overrides });

    await service.addVideoToAudioJob(data);

    expect(jobs()).toMatchObject([{ id: expect.stringMatching(UUID) }]);
  });

  it('accepts an agent source id for audio extraction only', async () => {
    const data = createData({
      id: `agent-source-${SOURCE_INGREDIENT}`,
      ingredientId: SOURCE_INGREDIENT,
    });

    await service.addCaptionsJob(data);
    await service.addVideoToAudioJob(data);

    expect(jobs()).toMatchObject([
      { id: expect.stringMatching(UUID), name: JOB_TYPES.ADD_CAPTIONS },
      { id: data.id, name: JOB_TYPES.VIDEO_TO_AUDIO },
    ]);
  });

  /** Three requests carry the id of their output, so a repeat finds its job. */
  describe.each([
    {
      data: {
        id: `agent-source-${SOURCE_INGREDIENT}`,
        ingredientId: SOURCE_INGREDIENT,
      },
      method: 'addVideoToAudioJob',
    },
    {
      data: { id: 'remix-captions-output-1', ingredientId: 'output-1' },
      method: 'addCaptionsJob',
    },
    {
      data: { id: 'stitch-output-1', ingredientId: 'output-1' },
      method: 'addMergeJob',
    },
  ] as const)('$method for $data.id', ({ data: identity, method }) => {
    const first = createData({ ...identity, params: { sourceIds: ['one'] } });
    const repeat = createData({ ...identity, params: { sourceIds: ['two'] } });

    it.each(['waiting', 'active', 'completed'])(
      'returns the %s job instead of adding a second one',
      async (state) => {
        const original = await service[method](first);
        jobs()[0].state = state;

        expect(await service[method](repeat)).toBe(original);

        expect(jobs()).toMatchObject([{ data: first, id: identity.id, state }]);
      },
    );

    it('runs a failed job again with its original request', async () => {
      const original = await service[method](first);
      jobs()[0].state = 'failed';

      expect(await service[method](repeat)).toBe(original);

      expect(jobs()).toMatchObject([
        { data: first, id: identity.id, state: 'waiting' },
      ]);
    });

    it('accepts that another request restarted the job first', async () => {
      const original = await service[method](first);
      jobs()[0].state = 'failed';
      world.control.onRetry = (job) => {
        job.state = 'active';
        throw new Error('Job is not failed');
      };

      expect(await service[method](repeat)).toBe(original);

      expect(jobs()).toMatchObject([{ id: identity.id, state: 'active' }]);
    });

    it('reports a restart that did not happen', async () => {
      await service[method](first);
      jobs()[0].state = 'failed';
      world.control.onRetry = () => {
        throw new Error('Redis unavailable');
      };

      await expect(service[method](repeat)).rejects.toThrow(
        'Redis unavailable',
      );

      expect(jobs()).toMatchObject([{ id: identity.id, state: 'failed' }]);
    });
  });
});
