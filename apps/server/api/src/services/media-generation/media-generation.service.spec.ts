import { ReplicateImageGenerationProviderAdapter } from '@api/collections/images/services/providers/replicate-image-generation-provider.adapter';
import { ProviderGenerationFailedError } from '@api/collections/ingredients/errors/provider-generation-failed.error';
import { ReplicateVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/replicate-video-generation-provider.adapter';
import { eventImageInput } from '@api/events/event-look-generation';
import type { ElevenLabsService } from '@api/services/integrations/elevenlabs/services/elevenlabs.service';
import { FalOutOfCreditError } from '@api/services/integrations/fal/errors/fal-out-of-credit.error';
import type { FalService } from '@api/services/integrations/fal/services/fal.service';
import { ReplicateProviderError } from '@api/services/integrations/replicate/errors/replicate-provider.error';
import { MediaGenerationService } from '@api/services/media-generation/media-generation.service';
import { createMediaGenerationService } from '@api/services/media-generation/media-generation.testing';
import type { MediaGenerationJob } from '@api/services/media-generation/media-generation.types';
import { createReplicateServiceMock } from '@api/services/media-generation/replicate-service.testing';
import { AgentFailureReason } from '@genfeedai/contracts';
import {
  MODEL_KEYS,
  MODEL_OUTPUT_CAPABILITIES,
} from '@genfeedai/contracts/constants';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

vi.mock('@genfeedai/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/config')>()),
  canReceiveProviderWebhooks: () => true,
  isCloudDeployment: () => true,
}));
vi.mock('@libs/security/bounded-download', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@libs/security/bounded-download')>()),
  downloadBounded: async (url: string) => ({ data: Buffer.from(url) }),
}));

const ONE_AT_A_TIME = MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_3;
const CLIP_MODEL = MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH;
const BATCH_MODEL = Object.keys(MODEL_OUTPUT_CAPABILITIES).find(
  (model) =>
    model.startsWith('bytedance/seedream') &&
    MODEL_OUTPUT_CAPABILITIES[model]?.isBatchSupported,
) as string;

const throttled = () =>
  new ReplicateProviderError(AgentFailureReason.RATE_LIMITED, 'slow down', {
    isRetryable: true,
    statusCode: 429,
  });

describe('MediaGenerationService', () => {
  const replicate = createReplicateServiceMock();
  const { state } = replicate;
  const media = createMediaGenerationService(replicate.service);
  const { throttleWaitMs } = MediaGenerationService;
  let submitted: string[];

  const job = (
    overrides: Partial<MediaGenerationJob> = {},
  ): MediaGenerationJob => ({
    input: { prompt: 'a family by the tree' },
    model: ONE_AT_A_TIME,
    onSubmitted: async (id) => {
      submitted.push(id);
    },
    requestId: 'order-1',
    ...overrides,
  });

  beforeAll(() => {
    MediaGenerationService.throttleWaitMs = 1;
  });
  afterAll(() => {
    MediaGenerationService.throttleWaitMs = throttleWaitMs;
  });
  beforeEach(() => {
    replicate.reset();
    submitted = [];
  });

  describe('when the Replicate account has no credit', () => {
    const noCredit = () =>
      new ReplicateProviderError(
        AgentFailureReason.INSUFFICIENT_CREDITS,
        'no credit',
        { isRetryable: false, statusCode: 402 },
      );
    const submittedToFal: Array<{
      endpoint: string;
      input: Record<string, unknown>;
    }> = [];
    type FalAnswer = Awaited<ReturnType<FalService['readQueuedMedia']>>;
    let answers: FalAnswer[];
    let isFalConfigured: boolean;
    let falRefusal: Error | null;
    const withFal = createMediaGenerationService(replicate.service, undefined, {
      isConfigured: () => isFalConfigured,
      readQueuedMedia: async (externalId, _key, kind) =>
        answers.shift() ?? {
          asset: { url: `https://fal.test/${kind}/${externalId}` },
          state: 'completed',
        },
      submitQueuedMedia: async (endpoint, input) => {
        if (falRefusal) throw falRefusal;
        submittedToFal.push({ endpoint, input });
        return `fal-request:${endpoint}:job-${submittedToFal.length}`;
      },
    });
    const { falPollMs } = MediaGenerationService;
    const clip = (duration: number) =>
      job({
        input: {
          duration,
          prompt: 'they wave',
          start_image: 'https://cdn.test/scene.jpg',
        },
        model: CLIP_MODEL,
      });

    beforeAll(() => {
      MediaGenerationService.falPollMs = 1;
    });
    afterAll(() => {
      MediaGenerationService.falPollMs = falPollMs;
    });
    beforeEach(() => {
      submittedToFal.length = 0;
      answers = [];
      isFalConfigured = true;
      falRefusal = null;
      state.submitErrors = [noCredit()];
    });

    it('leaves no job behind when fal has no credit either, so a retry submits once', async () => {
      falRefusal = new FalOutOfCreditError({ isCustomerKey: false });
      await expect(withFal.generateVideo(clip(5))).rejects.toBe(falRefusal);
      expect(submitted).toHaveLength(0);

      falRefusal = null;
      state.submitErrors = [noCredit()];
      await withFal.generateVideo(clip(5));
      expect(submittedToFal).toHaveLength(1);
      expect(submitted).toHaveLength(1);
    });

    it.each([
      [MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_3, 'google/nano-banana-3/edit'],
      [
        MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_PRO,
        'fal-ai/nano-banana-pro/edit',
      ],
    ])(
      'draws a %s picture with the same model at fal',
      async (model, endpoint) => {
        answers = [{ state: 'pending' }];
        const data = await withFal.generateImage(
          job({
            input: eventImageInput({
              aspectRatio: '9:16',
              prompt: 'a family by the tree',
              sourceUrls: ['https://cdn.test/poster.jpg'],
            }),
            model,
          }),
        );

        expect(submittedToFal).toEqual([
          {
            endpoint,
            input: {
              aspect_ratio: '9:16',
              image_urls: ['https://cdn.test/poster.jpg'],
              output_format: 'jpeg',
              prompt: 'a family by the tree',
              resolution: '2K',
            },
          },
        ]);
        expect(submitted).toEqual([`fal-request:${endpoint}:job-1`]);
        expect(data.toString()).toBe(`https://fal.test/image/${submitted[0]}`);
      },
    );

    it('animates the scene with the same model at fal', async () => {
      const data = await withFal.generateVideo(clip(6));

      expect(submittedToFal).toEqual([
        {
          endpoint: 'kling/v4/flash/image-to-video',
          input: {
            duration: 6,
            prompt: 'they wave',
            start_image_url: 'https://cdn.test/scene.jpg',
          },
        },
      ]);
      expect(data.toString()).toBe(`https://fal.test/video/${submitted[0]}`);
    });

    it('waits for a job fal already has instead of paying for another', async () => {
      const resumeExternalId = 'fal-request:google/nano-banana-3/edit:earlier';
      const data = await withFal.generateImage(job({ resumeExternalId }));

      expect(data.toString()).toBe(
        `https://fal.test/image/${resumeExternalId}`,
      );
      expect(submittedToFal).toHaveLength(0);
      expect(state.submissions).toHaveLength(0);
    });

    it('tells the caller to start over when fal ends the job without an output', async () => {
      answers = [{ reason: 'flagged', state: 'failed' }];

      const error = await withFal.generateVideo(clip(6)).catch((raw) => raw);

      expect(error).toBeInstanceOf(ProviderGenerationFailedError);
      expect(error.message).toBe('flagged');
    });

    it.each([
      ['fal has no key', () => withFal.generateImage(job()), false],
      [
        'the clip is too short for fal',
        () => withFal.generateVideo(clip(2)),
        true,
      ],
      [
        'fal has no such model',
        () => withFal.generateImage(job({ model: BATCH_MODEL })),
        true,
      ],
    ])(
      'keeps the credit error when %s',
      async (_why, generate, isConfigured) => {
        isFalConfigured = isConfigured;

        await expect(generate()).rejects.toMatchObject({ statusCode: 402 });
        expect(submittedToFal).toHaveLength(0);
      },
    );

    it('does not go to fal when Replicate may have accepted the job', async () => {
      state.submitErrors = [new Error('socket hang up')];

      await expect(withFal.generateImage(job())).rejects.toThrow('hang up');
      expect(submittedToFal).toHaveLength(0);
    });
  });

  it('reports the accepted job and returns its output', async () => {
    const data = await media.generateImage(job());

    expect(submitted).toEqual([state.submissions[0].predictionId]);
    expect(data.toString()).toBe(`https://media.test/${submitted[0]}`);
  });

  it('keeps one request to one image at a time when the model has no batch support', async () => {
    await Promise.all(
      Array.from({ length: 5 }, () => media.generateImage(job())),
    );

    expect(state.submissions).toHaveLength(5);
    expect(state.peakInFlight[ONE_AT_A_TIME]).toBe(1);
  });

  it('runs a batch model in parallel, up to the shared limit', async () => {
    await Promise.all(
      Array.from({ length: 6 }, () =>
        media.generateImage(job({ model: BATCH_MODEL })),
      ),
    );

    expect(state.submissions).toHaveLength(6);
    expect(state.peakInFlight[BATCH_MODEL]).toBe(
      media.maxParallelOutputs(BATCH_MODEL),
    );
    expect(media.maxParallelOutputs(BATCH_MODEL)).toBeGreaterThan(1);
  });

  it('does not hold one request back for another', async () => {
    await Promise.all(
      ['order-1', 'order-2'].map((requestId) =>
        media.generateImage(job({ requestId })),
      ),
    );

    expect(state.peakInFlight[ONE_AT_A_TIME]).toBe(2);
  });

  it('moves on to the next image after one fails', async () => {
    state.failWith = ({ input }) =>
      input.prompt === 'refused' ? 'flagged' : null;

    const [first, second] = await Promise.allSettled([
      media.generateImage(job({ input: { prompt: 'refused' } })),
      media.generateImage(job()),
    ]);

    expect(first).toMatchObject({
      reason: expect.any(ProviderGenerationFailedError),
      status: 'rejected',
    });
    expect(second.status).toBe('fulfilled');
  });

  it.each([
    ['image', () => media.generateImage(job())],
    ['clip', () => media.generateVideo(job({ model: CLIP_MODEL }))],
  ])(
    'waits out throttling and submits the %s once',
    async (_kind, generate) => {
      state.submitErrors = [throttled(), throttled()];

      await generate();

      expect(state.submissions).toHaveLength(1);
      expect(submitted).toHaveLength(1);
    },
  );

  it('gives up on endless throttling with a retryable error', async () => {
    state.submitErrors = Array.from({ length: 50 }, throttled);

    await expect(media.generateImage(job())).rejects.toMatchObject({
      statusCode: 429,
    });
    expect(state.submissions).toHaveLength(0);
  });

  it('keeps the job when a poll is throttled', async () => {
    const getPrediction = replicate.service.getPrediction;
    const poll = vi
      .spyOn(replicate.service, 'getPrediction')
      .mockRejectedValueOnce(throttled())
      .mockImplementation(getPrediction);

    await media.generateImage(job());
    poll.mockRestore();

    expect(state.submissions).toHaveLength(1);
  });

  it('waits for an already submitted job instead of paying for another', async () => {
    const data = await media.generateImage(
      job({ resumeExternalId: 'pred-before-restart' }),
    );

    expect(data.toString()).toBe('https://media.test/pred-before-restart');
    expect(state.submissions).toHaveLength(0);
    expect(submitted).toHaveLength(0);
  });

  it.each([
    [
      'ended without an output',
      async () => ({ output: [], status: 'succeeded' }),
    ],
    ['was canceled', async () => ({ status: 'canceled' })],
    [
      'is gone at the provider',
      async () => {
        throw new ReplicateProviderError(
          AgentFailureReason.PROVIDER_CONFIGURATION,
          'not found',
          { isRetryable: false, statusCode: 404 },
        );
      },
    ],
  ])('tells the caller to start over when the job %s', async (_why, answer) => {
    const poll = vi
      .spyOn(replicate.service, 'getPrediction')
      .mockImplementation(answer as never);

    await expect(media.generateImage(job())).rejects.toBeInstanceOf(
      ProviderGenerationFailedError,
    );
    poll.mockRestore();
  });

  it('does not tell the caller to start over when only the poll failed', async () => {
    const poll = vi
      .spyOn(replicate.service, 'getPrediction')
      .mockRejectedValue(new Error('socket hang up'));

    const error = await media.generateImage(job()).catch((raw) => raw);
    poll.mockRestore();

    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(ProviderGenerationFailedError);
  });

  it.each([
    ['an unknown model', () => media.generateImage(job({ model: 'no/such' }))],
    [
      'a video model asked for an image',
      () => media.generateImage(job({ model: CLIP_MODEL })),
    ],
    ['an image model asked for a clip', () => media.generateVideo(job())],
  ])('refuses %s before anything is submitted', async (_why, generate) => {
    await expect(generate()).rejects.toThrow('does not support model');
    expect(state.submissions).toHaveLength(0);
  });

  it('reads speech with the requested voice, model and speed', async () => {
    const heard: unknown[] = [];
    const speaker = createMediaGenerationService(replicate.service, {
      textToSpeech: (async (
        ...[voiceId, text, , , , options]: Parameters<
          ElevenLabsService['textToSpeech']
        >
      ) => {
        heard.push({ options, text, voiceId });
        return { audioBase64: Buffer.from('voice').toString('base64') };
      }) as never,
    });

    const data = await speaker.generateSpeech({
      languageCode: 'fr',
      model: 'eleven_v3',
      speed: 0.9,
      text: 'Cher Lou',
      voiceId: 'narrator',
    });

    expect(data.toString()).toBe('voice');
    expect(heard).toEqual([
      {
        options: { languageCode: 'fr', modelId: 'eleven_v3', speed: 0.9 },
        text: 'Cher Lou',
        voiceId: 'narrator',
      },
    ]);
  });

  it('keeps guest jobs off the completion webhook and signed-in jobs on it', async () => {
    await media.generateImage(job());
    await media.generateVideo(job({ model: CLIP_MODEL }));
    const images = await new ReplicateImageGenerationProviderAdapter(
      replicate.service,
    ).prepare({
      model: ONE_AT_A_TIME,
      outputs: 1,
      providerInput: { prompt: 'signed in' },
    });
    await images.generate();
    await new ReplicateVideoGenerationProviderAdapter(
      replicate.service,
    ).generate({ model: CLIP_MODEL, promptParams: { prompt: 'signed in' } });

    expect(
      state.submissions.map(
        ({ isCompletionWebhookEnabled }) => isCompletionWebhookEnabled,
      ),
    ).toEqual([false, false, true, true]);
  });
});
