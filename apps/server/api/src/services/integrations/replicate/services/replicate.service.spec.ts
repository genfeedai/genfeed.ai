import { MissingProviderKeyException } from '@api/helpers/exceptions/missing-provider-key/missing-provider-key.exception';
import type { ProviderCreditReporter } from '@api/services/integrations/_shared/provider-credit-reporter';
import type { OpenRouterService } from '@api/services/integrations/openrouter/services/openrouter.service';
import {
  isReplicateSubmissionRejected,
  ReplicateProviderError,
} from '@api/services/integrations/replicate/errors/replicate-provider.error';
import inputSchema from '@api/services/prompt-builder/builders/replicate/fixtures/kling-v4.5-preview.input.json';
import { ReplicatePromptBuilder } from '@api/services/prompt-builder/builders/replicate-prompt.builder';
import { runtimeSettingsMock } from '@api-test/helpers/runtime-settings.mock';
import { isCloudDeployment } from '@genfeedai/config';
import { AgentFailureReason, ModelCategory } from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import Replicate from 'replicate';
import { ReplicateService } from './replicate.service';

vi.mock('@genfeedai/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/config')>()),
  isCloudDeployment: vi.fn(() => false),
}));

const predictionsCreate = vi.fn();
const predictionsGet = vi.fn();
const predictionsCancel = vi.fn();
const trainingsCreate = vi.fn();
const trainingsGet = vi.fn();
const modelsCreate = vi.fn();
const wait = vi.fn();
const constructed: Array<{ auth?: string }> = [];

// Vitest 4 requires a `function`-style constructor mock — an arrow function
// cannot be invoked with `new`.
vi.mock('replicate', () => ({
  default: vi.fn(function MockReplicate(this: unknown, options: unknown) {
    constructed.push(options as { auth?: string });
    Object.assign(this as object, {
      models: { create: modelsCreate },
      predictions: {
        cancel: predictionsCancel,
        create: predictionsCreate,
        get: predictionsGet,
      },
      trainings: { create: trainingsCreate, get: trainingsGet },
      wait,
    });
  }),
}));

const isCloudMock = vi.mocked(isCloudDeployment);

const CONFIG: Record<string, string> = {
  GENFEEDAI_WEBHOOKS_URL: 'https://hooks.test',
  REPLICATE_KEY: 'env-key',
  REPLICATE_MODELS_TRAINER: 'replicate/fast-flux-trainer:trainer-hash',
  REPLICATE_OWNER: 'acme',
  REPLICATE_TARGET_FPS: '60',
  REPLICATE_TARGET_RESOLUTION: '4k',
};

function createHarness(
  overrides: Record<string, string | undefined> = {},
  openRouterService?: Pick<OpenRouterService, 'chatCompletion'>,
) {
  const values = { ...CONFIG, ...overrides };
  const configService = asConfigService({
    get: vi.fn((key: string) => values[key]),
  });
  const loggerService = createMockLogger();
  const signals = new Map<string, string>();
  const alerts = {
    refused: (provider: string) => signals.set(provider, 'refused'),
    recovered: (provider: string) => signals.delete(provider),
  } as unknown as ProviderCreditReporter;

  return {
    signals,
    configService,
    loggerService,
    service: new ReplicateService(
      runtimeSettingsMock(configService),
      configService,
      loggerService,
      openRouterService as OpenRouterService | undefined,
      alerts,
    ),
  };
}

/** The options of a client: its key, and the fetch that sends a write once. */
const clientWith = (auth: string) => ({ auth, fetch: expect.any(Function) });

describe('ReplicateService', () => {
  it.each([undefined, '', '   '])(
    'rejects an unconfigured image provider before submission: %j',
    async (key) => {
      const { service } = createHarness({ REPLICATE_KEY: key });
      predictionsCreate.mockRejectedValue(
        new Error('Authentication token is missing'),
      );
      const onSubmissionStarted = vi.fn();
      await expect(
        service.generateTextToImage(
          'black-forest-labs/flux-schnell',
          { prompt: 'A synthetic test image' },
          undefined,
          onSubmissionStarted,
        ),
      ).rejects.toBeInstanceOf(MissingProviderKeyException);
      expect(onSubmissionStarted).not.toHaveBeenCalled();
      expect(predictionsCreate).not.toHaveBeenCalled();
    },
  );

  it('allows an organization key without a configured platform image key', async () => {
    const { service } = createHarness({ REPLICATE_KEY: undefined });
    const onSubmissionStarted = vi.fn();
    await expect(
      service.generateTextToImage(
        'black-forest-labs/flux-schnell',
        { prompt: 'A synthetic test image' },
        'organization-key',
        onSubmissionStarted,
      ),
    ).resolves.toBe('pred-1');
    expect(onSubmissionStarted).toHaveBeenCalledOnce();
    expect(predictionsCreate).toHaveBeenCalledOnce();
    expect(constructed.at(-1)).toEqual(clientWith('organization-key'));
  });

  beforeEach(() => {
    vi.clearAllMocks();
    constructed.length = 0;
    isCloudMock.mockReturnValue(false);
    predictionsCreate.mockResolvedValue({ id: 'pred-1' });
    predictionsGet.mockResolvedValue({ id: 'pred-1', status: 'succeeded' });
    predictionsCancel.mockResolvedValue({ id: 'pred-1', status: 'canceled' });
    trainingsCreate.mockResolvedValue({ id: 'train-1' });
    trainingsGet.mockResolvedValue({ id: 'train-1', status: 'succeeded' });
    modelsCreate.mockResolvedValue({});
    wait.mockImplementation(async (prediction) => prediction);
  });

  it('separates vocals and validates the pinned model background output', async () => {
    const { service } = createHarness();
    wait.mockResolvedValue({
      status: 'succeeded',
      output: {
        vocals: 'https://cdn.test/vocals.wav',
        other: 'https://cdn.test/background.wav',
      },
    });
    await expect(
      service.separateDialogue('https://cdn.test/ad.mp4', 'organization-key'),
    ).resolves.toEqual({
      backgroundUrl: 'https://cdn.test/background.wav',
      dialogueUrl: 'https://cdn.test/vocals.wav',
    });
    expect(predictionsCreate).toHaveBeenCalledWith({
      version:
        '25a173108cff36ef9f80f854c162d01df9e6528be175794b81158fa03836d953',
      input: {
        audio: 'https://cdn.test/ad.mp4',
        stem: 'vocals',
        output_format: 'wav',
      },
    });
    expect(constructed.at(-1)).toEqual(clientWith('organization-key'));
  });

  it('rejects failed or malformed background separation instead of returning a vocal stem', async () => {
    const { service } = createHarness();
    wait.mockResolvedValue({
      status: 'succeeded',
      output: { vocals: 'https://cdn.test/vocals.wav' },
    });
    await expect(
      service.separateDialogue('https://cdn.test/ad.mp4'),
    ).rejects.toThrow('background audio stem');
    wait.mockResolvedValue({
      status: 'failed',
      output: { other: 'https://cdn.test/background.wav' },
    });
    await expect(
      service.separateDialogue('https://cdn.test/ad.mp4'),
    ).rejects.toThrow('background audio stem');
  });

  it('rejects a speech stem that is not served over https', async () => {
    const { service } = createHarness();
    wait.mockResolvedValue({
      status: 'succeeded',
      output: {
        other: 'https://cdn.test/background.wav',
        vocals: 'http://cdn.test/vocals.wav',
      },
    });

    await expect(
      service.separateDialogue('https://cdn.test/ad.mp4'),
    ).rejects.toThrow('insecure dialogue URL');
  });

  describe('construction', () => {
    it('eagerly builds a client with the configured key', () => {
      createHarness();

      expect(Replicate).toHaveBeenCalledTimes(1);
      expect(constructed[0]).toEqual(clientWith('env-key'));
    });
  });

  describe('runModel', () => {
    it('sends an owner/model slug through the model field', async () => {
      const { service } = createHarness();

      await expect(
        service.runModel('black-forest-labs/flux', { prompt: 'hi' }),
      ).resolves.toBe('pred-1');

      expect(predictionsCreate).toHaveBeenCalledWith({
        input: { prompt: 'hi' },
        model: 'black-forest-labs/flux',
      });
    });

    it('prefers the immutable version when the identifier carries one', async () => {
      const { service } = createHarness();

      await service.runModel('owner/model:abc123', {});

      expect(predictionsCreate).toHaveBeenCalledWith({
        input: {},
        version: 'abc123',
      });
    });

    it('treats a bare identifier as a version id', async () => {
      const { service } = createHarness();

      await service.runModel('abc123', {});

      expect(predictionsCreate).toHaveBeenCalledWith({
        input: {},
        version: 'abc123',
      });
    });

    it('falls back to the model slug when the version segment is empty', async () => {
      const { service } = createHarness();

      await service.runModel('owner/model:', {});

      expect(predictionsCreate).toHaveBeenCalledWith({
        input: {},
        model: 'owner/model:',
      });
    });

    it('registers a completion webhook on cloud deployments with a public base URL', async () => {
      isCloudMock.mockReturnValue(true);
      const { service } = createHarness();

      await service.runModel('owner/model', {});

      expect(predictionsCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          webhook: 'https://hooks.test/v1/webhooks/replicate/callback',
          webhook_events_filter: ['completed'],
        }),
      );
    });

    it('binds a workflow continuation identity into the completion webhook', async () => {
      isCloudMock.mockReturnValue(true);
      const { service } = createHarness();

      await service.runModel('owner/model', {}, undefined, 'continuation/1');

      expect(predictionsCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          webhook:
            'https://hooks.test/v1/webhooks/replicate/callback?workflowContinuationId=continuation%2F1',
        }),
      );
    });

    it('names the waiting workflow step in the webhook of a video', async () => {
      isCloudMock.mockReturnValue(true);
      const { service } = createHarness();

      await service.generateTextToVideo(
        'owner/t2v',
        { prompt: 'x' },
        undefined,
        undefined,
        true,
        'continuation-1',
      );

      expect(predictionsCreate.mock.calls[0][0]).toMatchObject({
        webhook:
          'https://hooks.test/v1/webhooks/replicate/callback?workflowContinuationId=continuation-1',
      });
    });

    it('never registers the platform webhook for a BYOK prediction', async () => {
      isCloudMock.mockReturnValue(true);
      const { service } = createHarness();

      await service.runModel(
        'owner/model',
        {},
        'org-replicate-key',
        'continuation/1',
      );

      expect(constructed.at(-1)).toEqual(clientWith('org-replicate-key'));
      expect(predictionsCreate.mock.calls[0][0]).not.toHaveProperty('webhook');
    });

    it('omits the webhook off-cloud', async () => {
      const { service } = createHarness();

      await service.runModel('owner/model', {});

      expect(predictionsCreate.mock.calls[0][0]).not.toHaveProperty('webhook');
    });

    it('omits the webhook on local cloud (unreachable Portless host)', async () => {
      isCloudMock.mockReturnValue(true);
      const { loggerService, service } = createHarness({
        GENFEEDAI_WEBHOOKS_URL: 'https://api.genfeed.localhost',
      });

      await service.runModel('owner/model', {});

      expect(predictionsCreate.mock.calls[0][0]).not.toHaveProperty('webhook');
      expect(loggerService.warn).toHaveBeenCalledWith(
        expect.stringContaining('skipping Replicate webhook'),
        expect.objectContaining({
          webhooksBase: 'https://api.genfeed.localhost',
        }),
      );
    });

    it('builds a per-request client when an api key override is supplied', async () => {
      const { service } = createHarness();
      constructed.length = 0;

      await service.runModel('owner/model', {}, 'byok-key');

      expect(constructed).toEqual([clientWith('byok-key')]);
    });

    it('logs and rethrows a prediction failure', async () => {
      const { loggerService, service } = createHarness();
      predictionsCreate.mockRejectedValueOnce(new Error('boom'));

      await expect(service.runModel('owner/model', {})).rejects.toThrow('boom');
      expect(loggerService.error).toHaveBeenCalled();
    });

    describe('throttled requests', () => {
      afterEach(() => {
        vi.useRealTimers();
      });

      it('retries a 429 with backoff and returns the prediction once Replicate accepts it', async () => {
        vi.useFakeTimers();
        const { service } = createHarness();
        const throttled = { message: 'Throttled', response: { status: 429 } };
        predictionsCreate
          .mockRejectedValueOnce(throttled)
          .mockRejectedValueOnce(throttled);

        const result = service.runModel('owner/model', { prompt: 'hi' });
        await vi.advanceTimersByTimeAsync(3_000);

        await expect(result).resolves.toBe('pred-1');
        expect(predictionsCreate).toHaveBeenCalledTimes(3);
      });

      it('honours Retry-After and gives up with the retryable error after the last retry', async () => {
        vi.useFakeTimers();
        const { service } = createHarness();
        predictionsCreate.mockRejectedValue({
          message: 'Throttled',
          response: { headers: { 'retry-after': '3' }, status: 429 },
        });

        const failure = service
          .runModel('owner/model', {})
          .catch((error: unknown) => error);
        await vi.advanceTimersByTimeAsync(9_000);

        const error = await failure;
        expect(error).toBeInstanceOf(ReplicateProviderError);
        expect((error as ReplicateProviderError).isRetryable).toBe(true);
        expect(predictionsCreate).toHaveBeenCalledTimes(4);
      });

      it('does not retry a 402', async () => {
        const { service } = createHarness();
        predictionsCreate.mockRejectedValueOnce({
          message: 'Insufficient credit',
          response: { status: 402 },
        });

        await expect(
          service.runModel('owner/model', {}),
        ).rejects.toBeInstanceOf(ReplicateProviderError);
        expect(predictionsCreate).toHaveBeenCalledTimes(1);
      });
    });

    it('maps a 402 response to a non-retryable insufficient-credit error', async () => {
      const { loggerService, service } = createHarness();
      predictionsCreate.mockRejectedValueOnce({
        message: 'Insufficient credit',
        response: { status: 402 },
      });

      const failure = await service
        .runModel('owner/model', {})
        .catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(ReplicateProviderError);
      expect((failure as ReplicateProviderError).statusCode).toBe(402);
      expect((failure as ReplicateProviderError).isRetryable).toBe(false);
      expect((failure as ReplicateProviderError).reason).toBe(
        AgentFailureReason.INSUFFICIENT_CREDITS,
      );
      expect(loggerService.error).toHaveBeenCalled();
    });
  });

  describe('approved video model from https://replicate.com/kwaivgi/kling-v4.5-preview/api/schema', () => {
    const model = 'kwaivgi/kling-v4.5-preview';
    const start = 'https://cdn.test/start.jpg';
    const end = 'https://cdn.test/end.png';

    it.each([
      [3, '480p'],
      [10, '1080p'],
      [45, '1080p'],
    ] as const)(
      'submits the selected frames and native sound direction at %is %s',
      async (duration, resolution) => {
        const { service, configService } = createHarness();
        const input = new ReplicatePromptBuilder(configService).buildPrompt(
          model,
          {
            modelCategory: ModelCategory.VIDEO,
            modelInputSchema: inputSchema,
            width: 1080,
            height: 1920,
            duration,
            resolution,
            isAudioEnabled: true,
            sounds: ['waves'],
            speech: 'Come aboard.',
            references: [start],
            endFrame: end,
            prompt: 'A boat',
          },
          'A boat',
        );
        await service.generateTextToVideo(model, input);
        expect(predictionsCreate).toHaveBeenCalledWith({
          model,
          input: {
            start_image: start,
            end_image: end,
            duration,
            resolution,
            aspect_ratio: '9:16',
            prompt: 'A boat\nSound: waves\nDialogue: Come aboard.',
          },
        });
      },
    );

    it.each([
      { duration: 2 },
      { duration: 46 },
      { duration: 4.5 },
      { resolution: '720p' },
      { aspectRatio: '4:3' },
      { endFrame: end },
      { references: [start, end] },
    ])('refuses unsupported controls before dispatch %j', (params) => {
      const { configService } = createHarness();
      expect(() =>
        new ReplicatePromptBuilder(configService).buildPrompt(
          model,
          {
            modelCategory: ModelCategory.VIDEO,
            modelInputSchema: inputSchema,
            prompt: 'A boat',
            ...params,
          },
          'A boat',
        ),
      ).toThrow();
    });
  });

  describe('thin generation wrappers', () => {
    it.each([
      ['generateImageToVideo', 'owner/i2v'],
      ['generateTextToVideo', 'owner/t2v'],
      ['generateTextToImage', 'owner/t2i'],
      ['generateTextCompletion', 'owner/llm'],
    ] as const)('%s delegates to runModel', async (method, model) => {
      const { service } = createHarness();

      await expect(service[method](model, { prompt: 'x' })).resolves.toBe(
        'pred-1',
      );
      expect(predictionsCreate).toHaveBeenCalledWith({
        input: { prompt: 'x' },
        model,
      });
    });

    it('enhanceVideo passes the configured upscale settings', async () => {
      const { service } = createHarness();

      await service.enhanceVideo('https://cdn.test/a.mp4');

      expect(predictionsCreate).toHaveBeenCalledWith({
        input: {
          target_fps: '60',
          target_resolution: '4k',
          video: 'https://cdn.test/a.mp4',
        },
        model: 'topazlabs/video-upscale',
      });
    });
  });

  describe('getPrediction', () => {
    it('returns the remote prediction', async () => {
      const { service } = createHarness();

      await expect(service.getPrediction('pred-1')).resolves.toEqual({
        id: 'pred-1',
        status: 'succeeded',
      });
      expect(predictionsGet).toHaveBeenCalledWith('pred-1');
    });

    it('logs and rethrows a lookup failure', async () => {
      const { loggerService, service } = createHarness();
      predictionsGet.mockRejectedValueOnce(new Error('gone'));

      await expect(service.getPrediction('pred-1')).rejects.toThrow('gone');
      expect(loggerService.error).toHaveBeenCalled();
    });
  });

  describe('getTraining', () => {
    it('returns the authoritative training using the configured client', async () => {
      const { service } = createHarness();
      await expect(service.getTraining('train-1')).resolves.toEqual({
        id: 'train-1',
        status: 'succeeded',
      });
      expect(trainingsGet).toHaveBeenCalledExactlyOnceWith('train-1');
      expect(predictionsGet).not.toHaveBeenCalled();
      expect(constructed).toEqual([clientWith('env-key')]);
    });

    it('uses a request-local override and preserves the configured client', async () => {
      const { service } = createHarness();
      await service.getTraining('train-1', 'organization-key');
      await service.getTraining('train-1');
      expect(constructed).toEqual([
        clientWith('env-key'),
        clientWith('organization-key'),
      ]);
      expect(trainingsGet).toHaveBeenCalledTimes(2);
    });

    it('logs and rethrows an authoritative training lookup failure', async () => {
      const { loggerService, service } = createHarness();
      trainingsGet.mockRejectedValueOnce(new Error('training gone'));
      await expect(service.getTraining('train-1')).rejects.toThrow(
        'training gone',
      );
      expect(loggerService.error).toHaveBeenCalled();
    });
  });

  describe('cancelPrediction', () => {
    it('cancels the prediction on the Replicate client', async () => {
      const { service } = createHarness();

      await expect(service.cancelPrediction('pred-1')).resolves.toBeUndefined();
      expect(predictionsCancel).toHaveBeenCalledWith('pred-1');
    });

    it('logs and rethrows a cancel failure', async () => {
      const { loggerService, service } = createHarness();
      predictionsCancel.mockRejectedValueOnce(new Error('already ended'));

      await expect(service.cancelPrediction('pred-1')).rejects.toThrow(
        'already ended',
      );
      expect(loggerService.error).toHaveBeenCalled();
    });
  });

  describe('runTraining', () => {
    it('splits the configured trainer into owner, model and version', async () => {
      const { service } = createHarness();

      await expect(
        service.runTraining('acme/lora', {
          input_images: 'https://cdn.test/images.zip',
          training_steps: 1000,
          trigger_word: 'TOK',
        }),
      ).resolves.toBe('train-1');

      expect(trainingsCreate).toHaveBeenCalledWith(
        'replicate',
        'fast-flux-trainer',
        'trainer-hash',
        expect.objectContaining({ destination: 'acme/lora' }),
      );
    });

    it('honours an explicit trainer version', async () => {
      const { service } = createHarness();

      await service.runTraining(
        'acme/lora',
        { input_images: 'x', training_steps: 1, trigger_word: 'TOK' },
        'other/trainer:v9',
      );

      expect(trainingsCreate).toHaveBeenCalledWith(
        'other',
        'trainer',
        'v9',
        expect.any(Object),
      );
    });

    it('never registers the platform webhook for a BYOK training', async () => {
      isCloudMock.mockReturnValue(true);
      const { service } = createHarness();

      await service.runTraining(
        'acme/lora',
        { input_images: 'x', training_steps: 1, trigger_word: 'TOK' },
        undefined,
        'org-replicate-key',
      );

      expect(constructed.at(-1)).toEqual(clientWith('org-replicate-key'));
      expect(trainingsCreate.mock.calls[0][3]).not.toHaveProperty('webhook');
    });

    it('adds the webhook on cloud deployments', async () => {
      isCloudMock.mockReturnValue(true);
      const { service } = createHarness();

      await service.runTraining('acme/lora', {
        input_images: 'x',
        training_steps: 1,
        trigger_word: 'TOK',
      });

      expect(trainingsCreate).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(String),
        expect.any(String),
        expect.objectContaining({
          webhook: 'https://hooks.test/v1/webhooks/replicate/callback',
          webhook_events_filter: ['completed'],
        }),
      );
    });

    it('creates the destination model and retries on a 404', async () => {
      const { loggerService, service } = createHarness();
      trainingsCreate
        .mockRejectedValueOnce(
          Object.assign(new Error('nope'), { status: 404 }),
        )
        .mockResolvedValueOnce({ id: 'train-2' });

      await expect(
        service.runTraining('acme/lora', {
          input_images: 'x',
          training_steps: 1,
          trigger_word: 'TOK',
        }),
      ).resolves.toBe('train-2');

      expect(modelsCreate).toHaveBeenCalledWith('acme', 'lora', {
        hardware: 'gpu-t4',
        visibility: 'private',
      });
      expect(loggerService.warn).toHaveBeenCalled();
    });

    it('retries when the error message mentions the destination', async () => {
      const { service } = createHarness();
      trainingsCreate
        .mockRejectedValueOnce(new Error('destination does not exist'))
        .mockResolvedValueOnce({ id: 'train-2' });

      await expect(
        service.runTraining('acme/lora', {
          input_images: 'x',
          training_steps: 1,
          trigger_word: 'TOK',
        }),
      ).resolves.toBe('train-2');
    });

    it('retries when the API detail mentions the destination', async () => {
      const { service } = createHarness();
      trainingsCreate
        .mockRejectedValueOnce({ detail: 'Invalid destination' })
        .mockResolvedValueOnce({ id: 'train-2' });

      await expect(
        service.runTraining('acme/lora', {
          input_images: 'x',
          training_steps: 1,
          trigger_word: 'TOK',
        }),
      ).resolves.toBe('train-2');
    });

    it('uses configured hardware and visibility when creating the destination', async () => {
      const { service } = createHarness({
        REPLICATE_MODEL_HARDWARE: 'gpu-a100',
        REPLICATE_MODEL_VISIBILITY: 'public',
      });
      trainingsCreate
        .mockRejectedValueOnce(Object.assign(new Error('x'), { status: 404 }))
        .mockResolvedValueOnce({ id: 'train-2' });

      await service.runTraining('acme/lora', {
        input_images: 'x',
        training_steps: 1,
        trigger_word: 'TOK',
      });

      expect(modelsCreate).toHaveBeenCalledWith('acme', 'lora', {
        hardware: 'gpu-a100',
        visibility: 'public',
      });
    });

    it('rethrows an unrelated training failure without creating a model', async () => {
      const { service } = createHarness();
      trainingsCreate.mockRejectedValue(new Error('quota exceeded'));

      await expect(
        service.runTraining('acme/lora', {
          input_images: 'x',
          training_steps: 1,
          trigger_word: 'TOK',
        }),
      ).rejects.toThrow('quota exceeded');

      expect(modelsCreate).not.toHaveBeenCalled();
    });
  });

  describe('generateTextCompletionSync', () => {
    it('joins an array output into a single string', async () => {
      const { service } = createHarness();
      wait.mockResolvedValueOnce({ id: 'pred-1', output: ['Hel', 'lo'] });

      await expect(
        service.generateTextCompletionSync('owner/llm', { prompt: 'hi' }),
      ).resolves.toBe('Hello');
    });

    it('stringifies a scalar output', async () => {
      const { service } = createHarness();
      wait.mockResolvedValueOnce({ id: 'pred-1', output: 'done' });

      await expect(
        service.generateTextCompletionSync('owner/llm', {}),
      ).resolves.toBe('done');
    });

    it('returns an empty string for a null output', async () => {
      const { service } = createHarness();
      wait.mockResolvedValueOnce({ id: 'pred-1', output: null });

      await expect(
        service.generateTextCompletionSync('owner/llm', {}),
      ).resolves.toBe('');
    });

    it('never registers a webhook for the synchronous path', async () => {
      isCloudMock.mockReturnValue(true);
      const { service } = createHarness();

      await service.generateTextCompletionSync('owner/llm', {});

      expect(predictionsCreate.mock.calls[0][0]).not.toHaveProperty('webhook');
    });

    it('logs and rethrows a failure', async () => {
      const { loggerService, service } = createHarness();
      wait.mockRejectedValueOnce(new Error('timeout'));

      await expect(
        service.generateTextCompletionSync('owner/llm', {}),
      ).rejects.toThrow('timeout');
      expect(loggerService.error).toHaveBeenCalled();
    });

    it('routes OpenRouter text models through chatCompletion instead of Replicate', async () => {
      const chatCompletion = vi.fn().mockResolvedValue({
        choices: [{ message: { content: '  OpenRouter tweet  ' } }],
      });
      const { service } = createHarness({}, { chatCompletion });

      await expect(
        service.generateTextCompletionSync(
          MODEL_KEYS.OPENROUTER_XAI_GROK_4_FAST,
          {
            max_tokens: 700,
            messages: [
              { content: 'Write as the brand.', role: 'system' },
              { content: 'Write a tweet', role: 'user' },
            ],
            temperature: 0.8,
          },
        ),
      ).resolves.toBe('OpenRouter tweet');

      expect(predictionsCreate).not.toHaveBeenCalled();
      expect(chatCompletion).toHaveBeenCalledWith(
        {
          max_tokens: 700,
          messages: [
            { content: 'Write as the brand.', role: 'system' },
            { content: 'Write a tweet', role: 'user' },
          ],
          model: MODEL_KEYS.OPENROUTER_XAI_GROK_4_FAST,
          temperature: 0.8,
        },
        undefined,
      );
    });

    it('forwards an explicit reasoning opt-out to OpenRouter', async () => {
      const chatCompletion = vi.fn().mockResolvedValue({
        choices: [{ message: { content: 'done' } }],
      });
      const { service } = createHarness({}, { chatCompletion });

      await service.generateTextCompletionSync(
        MODEL_KEYS.OPENROUTER_XAI_GROK_4_FAST,
        {
          max_tokens: 500,
          messages: [{ content: 'Rewrite', role: 'user' }],
          reasoning: { enabled: false },
        },
      );

      expect(chatCompletion).toHaveBeenCalledWith(
        expect.objectContaining({ reasoning: { enabled: false } }),
        undefined,
      );
    });

    it('maps Gemini-style prompt plus system_instruction onto OpenRouter messages', async () => {
      const chatCompletion = vi.fn().mockResolvedValue({
        choices: [{ message: { content: 'mapped' } }],
      });
      const { service } = createHarness({}, { chatCompletion });

      await service.generateTextCompletionSync('x-ai/grok-4-fast', {
        prompt: 'Write a tweet',
        system_instruction: 'You are the brand voice.',
        temperature: 0.8,
      });

      expect(chatCompletion).toHaveBeenCalledWith(
        expect.objectContaining({
          messages: [
            { content: 'You are the brand voice.', role: 'system' },
            { content: 'Write a tweet', role: 'user' },
          ],
          model: 'x-ai/grok-4-fast',
          temperature: 0.8,
        }),
        undefined,
      );
    });

    it('sends image inputs to OpenRouter as multimodal user content', async () => {
      const chatCompletion = vi.fn().mockResolvedValue({
        choices: [{ message: { content: '{}' } }],
      });
      const { service } = createHarness({}, { chatCompletion });

      await service.generateTextCompletionSync('anthropic/claude-sonnet-5', {
        images: ['https://cdn.test/image.png'],
        prompt: 'Evaluate this asset',
        system_prompt: 'You are an evaluator.',
      });

      expect(chatCompletion).toHaveBeenCalledWith(
        expect.objectContaining({
          messages: [
            { content: 'You are an evaluator.', role: 'system' },
            {
              content: [
                { text: 'Evaluate this asset', type: 'text' },
                {
                  image_url: { url: 'https://cdn.test/image.png' },
                  type: 'image_url',
                },
              ],
              role: 'user',
            },
          ],
        }),
        undefined,
      );
    });

    it('keeps multimodal chat messages and attaches media to the last user turn', async () => {
      const chatCompletion = vi.fn().mockResolvedValue({
        choices: [{ message: { content: 'ok' } }],
      });
      const { service } = createHarness({}, { chatCompletion });
      const imagePart = {
        image_url: { url: 'https://cdn.test/reference.png' },
        type: 'image_url',
      };

      await service.generateTextCompletionSync('anthropic/claude-sonnet-5', {
        images: ['https://cdn.test/asset.png'],
        messages: [
          { content: 'System rules.', role: 'system' },
          {
            content: [{ text: 'Compare these.', type: 'text' }, imagePart],
            role: 'user',
          },
        ],
      });

      expect(chatCompletion.mock.calls[0][0].messages).toEqual([
        { content: 'System rules.', role: 'system' },
        {
          content: [
            { text: 'Compare these.', type: 'text' },
            imagePart,
            {
              image_url: { url: 'https://cdn.test/asset.png' },
              type: 'image_url',
            },
          ],
          role: 'user',
        },
      ]);
    });

    it('never sends video to a text model', async () => {
      const chatCompletion = vi.fn();
      const { service } = createHarness({}, { chatCompletion });

      await expect(
        service.generateTextCompletionSync('anthropic/claude-sonnet-5', {
          prompt: 'Evaluate this asset',
          videos: ['https://cdn.test/video.mp4'],
        }),
      ).rejects.toThrow('cannot read video');
      expect(chatCompletion).not.toHaveBeenCalled();
    });

    it('rejects media inputs it cannot send instead of completing without them', async () => {
      const chatCompletion = vi.fn();
      const { service } = createHarness({}, { chatCompletion });

      await expect(
        service.generateTextCompletionSync('anthropic/claude-sonnet-5', {
          images: [{ url: 'https://cdn.test/image.png' }],
          prompt: 'Evaluate this asset',
        }),
      ).rejects.toThrow('images');
      expect(chatCompletion).not.toHaveBeenCalled();
    });

    it('throws when an OpenRouter model is requested without OpenRouter configured', async () => {
      const { service } = createHarness();

      await expect(
        service.generateTextCompletionSync(
          MODEL_KEYS.OPENROUTER_XAI_GROK_4_FAST,
          { prompt: 'Write a tweet' },
        ),
      ).rejects.toThrow('OpenRouter is not configured for text generation');
      expect(predictionsCreate).not.toHaveBeenCalled();
    });

    it('routes the product text default and Gemini Flash through OpenRouter', async () => {
      const chatCompletion = vi.fn().mockResolvedValue({
        choices: [{ message: { content: 'done' } }],
      });
      const { service } = createHarness({}, { chatCompletion });

      await service.generateTextCompletionSync(
        MODEL_KEYS.REPLICATE_GOOGLE_GEMINI_2_5_FLASH,
        { prompt: 'Write a caption' },
      );
      await service.generateTextCompletionSync('anthropic/claude-sonnet-5', {
        prompt: 'Write a reply',
      });

      expect(predictionsCreate).not.toHaveBeenCalled();
      expect(chatCompletion).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          model: MODEL_KEYS.REPLICATE_GOOGLE_GEMINI_2_5_FLASH,
        }),
        undefined,
      );
      expect(chatCompletion).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ model: 'anthropic/claude-sonnet-5' }),
        undefined,
      );
    });
  });

  describe('generateTextCompletionWithUsage', () => {
    it('returns the usage OpenRouter reported with the text', async () => {
      const usage = {
        completion_tokens: 40,
        cost: 0.0012,
        prompt_tokens: 300,
      };
      const chatCompletion = vi.fn().mockResolvedValue({
        choices: [{ message: { content: '  Billed tweet  ' } }],
        usage,
      });
      const { service } = createHarness({}, { chatCompletion });

      await expect(
        service.generateTextCompletionWithUsage(
          MODEL_KEYS.OPENROUTER_XAI_GROK_4_FAST,
          { prompt: 'Write a tweet' },
        ),
      ).resolves.toEqual({ text: 'Billed tweet', usage });
    });

    it('reports no usage for a Replicate prediction', async () => {
      const { service } = createHarness();
      wait.mockResolvedValueOnce({ id: 'pred-1', output: 'done' });

      await expect(
        service.generateTextCompletionWithUsage('owner/llm', {}),
      ).resolves.toEqual({ text: 'done' });
    });
  });

  describe('getAspectRatio', () => {
    it('defaults to landscape when a dimension is missing', () => {
      const { service } = createHarness();

      expect(service.getAspectRatio()).toBe('16:9');
      expect(service.getAspectRatio(1024, 0)).toBe('16:9');
    });

    it('uses the exact lookup table when available', () => {
      const { service } = createHarness();

      expect(service.getAspectRatio(1024, 1024)).toBe('1:1');
      expect(service.getAspectRatio(1920, 1080)).toBe('16:9');
      expect(service.getAspectRatio(1024, 2048)).toBe('1:2');
    });

    it.each([
      [800, 800, '1:1'],
      [3200, 1800, '16:9'],
      [1800, 3200, '9:16'],
      [800, 600, '4:3'],
      [600, 800, '3:4'],
      [3000, 1500, '2:1'],
    ])('maps %ix%i to %s', (width, height, expected) => {
      const { service } = createHarness();

      expect(service.getAspectRatio(width, height)).toBe(expected);
    });

    // The computed 9:16 test (0.5625 +/- 0.1 => [0.4625, 0.6625]) fully
    // contains the computed 1:2 test (0.5 +/- 0.1 => [0.4, 0.6]) and runs
    // first, so a computed 1:2 is unreachable. Only the exact lookup table
    // entry (1024x2048) can ever produce '1:2'.
    it('resolves a computed 1:2 ratio as 9:16', () => {
      const { service } = createHarness();

      expect(service.getAspectRatio(1500, 3000)).toBe('9:16');
    });

    it('falls back to orientation for an unusual ratio', () => {
      const { service } = createHarness();

      expect(service.getAspectRatio(1000, 300)).toBe('16:9');
      expect(service.getAspectRatio(300, 1000)).toBe('9:16');
    });
  });

  describe('parseReplicateInput', () => {
    it('passes ordinary params through untouched', () => {
      const { service } = createHarness();

      expect(
        service.parseReplicateInput('other/model', { prompt: 'x' }),
      ).toEqual({ prompt: 'x' });
    });

    it('maps outputs to num_outputs for owned models', () => {
      const { service } = createHarness();

      expect(
        service.parseReplicateInput('acme/trained', {
          outputs: 4,
          prompt: 'x',
        }),
      ).toEqual({ num_outputs: 4, outputs: 4, prompt: 'x' });
    });

    it('does not add num_outputs for a foreign model', () => {
      const { service } = createHarness();

      expect(
        service.parseReplicateInput('other/model', { outputs: 4 }),
      ).not.toHaveProperty('num_outputs');
    });

    it('does not add num_outputs when outputs is absent', () => {
      const { service } = createHarness();

      expect(
        service.parseReplicateInput('acme/trained', { prompt: 'x' }),
      ).not.toHaveProperty('num_outputs');
    });

    it('wraps a Google model prompt as JSON with elements', () => {
      const { service } = createHarness();

      const input = service.parseReplicateInput('google/imagen', {
        prompt: 'a cat',
      });

      expect(JSON.parse(String(input.prompt))).toEqual({
        elements: {},
        prompt: 'a cat',
      });
    });

    it('carries speech into the elements block for VEO-3', () => {
      const { service } = createHarness();

      const input = service.parseReplicateInput('google/veo-3', {
        prompt: 'a cat',
        speech: '  hello  ',
      });

      expect(JSON.parse(String(input.prompt))).toEqual({
        elements: { speech: 'hello' },
        prompt: 'a cat',
      });
    });

    it('omits blank speech for VEO-3-fast', () => {
      const { service } = createHarness();

      const input = service.parseReplicateInput('google/veo-3-fast', {
        prompt: 'a cat',
        speech: '   ',
      });

      expect(JSON.parse(String(input.prompt)).elements).toEqual({});
    });
  });

  describe('transcribeWords', () => {
    const audio = { data: Buffer.from('speech'), filename: 'video-1.mp3' };

    it('sends the audio inline to WhisperX and returns its timed words', async () => {
      const { service } = createHarness();
      wait.mockResolvedValueOnce({
        id: 'pred-words',
        output: {
          detected_language: 'en',
          segments: [
            { end: 1, words: [{ end: 0.9, start: 0.2, word: 'Hello' }] },
          ],
        },
        status: 'succeeded',
      });

      await expect(service.transcribeWords(audio)).resolves.toEqual([
        { endSeconds: 0.9, startSeconds: 0.2, text: 'Hello' },
      ]);
      expect(predictionsCreate).toHaveBeenCalledWith({
        input: {
          align_output: true,
          audio_file: `data:audio/mpeg;base64,${audio.data.toString('base64')}`,
        },
        version:
          '655845d6190ef70573c669245f245892cd039df4b880a1e3a65852c09252f5cc',
      });
    });

    it('fails with the language when WhisperX could not align it', async () => {
      const { service } = createHarness();
      wait.mockResolvedValueOnce({
        id: 'pred-words',
        output: {
          detected_language: 'mt',
          segments: [{ end: 1, start: 0, text: 'Bongu' }],
        },
        status: 'succeeded',
      });
      await expect(service.transcribeWords(audio)).rejects.toThrow(
        'no word times (language mt)',
      );
    });

    it('fails when the prediction does', async () => {
      const { service } = createHarness();
      wait.mockResolvedValueOnce({ id: 'pred-words', status: 'failed' });
      await expect(service.transcribeWords(audio)).rejects.toThrow(
        'did not finish (status failed)',
      );
    });
  });

  describe('transcribeAudio', () => {
    it('reads the WhisperX lines and detected language', async () => {
      const { service } = createHarness();
      wait.mockResolvedValueOnce({
        id: 'pred-whisper',
        output: {
          detected_language: 'en',
          segments: [{ start: 0, end: 3.5, text: 'Actual source transcript' }],
        },
        status: 'succeeded',
      });
      await expect(
        service.transcribeAudio({
          audio: { type: 'url', url: 'https://cdn.test/source.mp3' },
        }),
      ).resolves.toMatchObject({
        text: 'Actual source transcript',
        language: 'en',
        duration: 3.5,
      });
      expect(predictionsCreate.mock.calls[0][0]).not.toHaveProperty('model');
    });

    it('sends a url input straight through', async () => {
      const { service } = createHarness();
      wait.mockResolvedValueOnce({
        id: 'pred-1',
        status: 'succeeded',
        output: {
          detected_language: 'en',
          segments: [{ end: 1, start: 0, text: 'hello there' }],
        },
      });

      const result = await service.transcribeAudio({
        audio: { type: 'url', url: 'https://cdn.test/a.mp3' },
      });

      expect(predictionsCreate).toHaveBeenCalledWith({
        input: { align_output: true, audio_file: 'https://cdn.test/a.mp3' },
        version:
          '655845d6190ef70573c669245f245892cd039df4b880a1e3a65852c09252f5cc',
      });
      expect(result).toEqual({
        duration: 1,
        language: 'en',
        segments: [{ end: 1, start: 0, text: 'hello there' }],
        text: 'hello there',
      });
    });

    it('encodes a buffer as a data URI using the filename mime type', async () => {
      const { service } = createHarness();
      wait.mockResolvedValueOnce({
        id: 'pred-1',
        status: 'succeeded',
        output: {},
      });

      await service.transcribeAudio({
        audio: {
          data: Buffer.from('abc'),
          filename: 'clip.WAV',
          type: 'buffer',
        },
      });

      expect(predictionsCreate.mock.calls[0][0].input.audio_file).toBe(
        `data:audio/wav;base64,${Buffer.from('abc').toString('base64')}`,
      );
    });

    it('defaults to audio/mpeg for an unknown extension', async () => {
      const { service } = createHarness();
      wait.mockResolvedValueOnce({
        id: 'pred-1',
        status: 'succeeded',
        output: {},
      });

      await service.transcribeAudio({
        audio: {
          data: Buffer.from('abc'),
          filename: 'clip.xyz',
          type: 'buffer',
        },
      });

      expect(predictionsCreate.mock.calls[0][0].input.audio_file).toContain(
        'data:audio/mpeg;base64,',
      );
    });

    it('rejects a buffer request with no data', async () => {
      const { service } = createHarness();

      await expect(
        service.transcribeAudio({ audio: { type: 'buffer' } }),
      ).rejects.toThrow('Buffer data is required for buffer type');
    });

    it('rejects a url request with no url', async () => {
      const { service } = createHarness();

      await expect(
        service.transcribeAudio({ audio: { type: 'url' } }),
      ).rejects.toThrow('URL is required for url type');
    });

    it('forwards an explicit language and prompt', async () => {
      const { service } = createHarness();
      wait.mockResolvedValueOnce({
        id: 'pred-1',
        status: 'succeeded',
        output: {},
      });

      await service.transcribeAudio({
        audio: { type: 'url', url: 'https://cdn.test/a.mp3' },
        language: 'fr',
        prompt: 'context',
      });

      expect(predictionsCreate.mock.calls[0][0].input).toEqual({
        align_output: true,
        audio_file: 'https://cdn.test/a.mp3',
        initial_prompt: 'context',
        language: 'fr',
      });
    });

    it('omits the language parameter when set to auto', async () => {
      const { service } = createHarness();
      wait.mockResolvedValueOnce({
        id: 'pred-1',
        status: 'succeeded',
        output: {},
      });

      await service.transcribeAudio({
        audio: { type: 'url', url: 'https://cdn.test/a.mp3' },
        language: 'auto',
      });

      expect(predictionsCreate.mock.calls[0][0].input).not.toHaveProperty(
        'language',
      );
    });

    it('derives the duration from the last segment', async () => {
      const { service } = createHarness();
      wait.mockResolvedValueOnce({
        id: 'pred-1',
        status: 'succeeded',
        output: {
          segments: [
            { end: 2, start: 0, text: 'a' },
            { end: 7.5, start: 2, text: 'b' },
          ],
        },
      });

      const result = await service.transcribeAudio({
        audio: { type: 'url', url: 'https://cdn.test/a.mp3' },
      });

      expect(result.duration).toBe(7.5);
      expect(result.segments).toHaveLength(2);
    });

    it('keeps the source spacing and the full length when lines are cut', async () => {
      const { service } = createHarness();
      const output = {
        detected_language: 'ja',
        segments: [
          {
            end: 30,
            start: 0,
            text: '今日は。元気',
            words: [...'今日は。元気'].map((word, index) => ({
              end: index + 1,
              start: index,
              word,
            })),
          },
        ],
      };
      wait.mockResolvedValue({ id: 'pred-1', output, status: 'succeeded' });
      const audio = { type: 'url' as const, url: 'https://cdn.test/a.mp3' };

      const lines = await service.transcribeAudio({ audio });
      expect(lines).toMatchObject({ duration: 30, text: '今日は。元気' });
      expect(lines.segments).toHaveLength(2);

      const passages = await service.transcribeAudio({
        audio,
        segmentation: 'passages',
      });
      expect(passages.segments).toEqual([
        { end: 30, start: 0, text: '今日は。元気' },
      ]);
    });

    it('defaults missing transcript fields', async () => {
      const { service } = createHarness();
      wait.mockResolvedValueOnce({
        id: 'pred-1',
        status: 'succeeded',
        output: {},
      });

      const result = await service.transcribeAudio({
        audio: { type: 'url', url: 'https://cdn.test/a.mp3' },
      });

      expect(result.language).toBe('unknown');
      expect(result.text).toBe('');
    });

    it('logs and rethrows a transcription failure', async () => {
      const { loggerService, service } = createHarness();
      predictionsCreate.mockRejectedValueOnce(new Error('whisper down'));

      await expect(
        service.transcribeAudio({
          audio: { type: 'url', url: 'https://cdn.test/a.mp3' },
        }),
      ).rejects.toThrow('whisper down');
      expect(loggerService.error).toHaveBeenCalled();
    });
  });

  describe('quota circuit breaker', () => {
    it('records only a confirmed platform refusal, excluding BYOK and short-circuited attempts', async () => {
      const { signals, service } = createHarness();
      const run = (key?: string) =>
        service.runModel('black-forest-labs/flux-schnell', {}, key);
      predictionsCreate.mockRejectedValue({ response: { status: 402 } });
      const customerError = await run('customer-key').catch((error) => error);
      expect(customerError).toMatchObject({ statusCode: 402 });
      expect(customerError.providerBalance).toBeUndefined();
      expect(isReplicateSubmissionRejected(customerError)).toBe(true);
      expect(signals.size).toBe(0);
      await expect(run()).rejects.toMatchObject({ statusCode: 402 });
      expect(signals.get('replicate')).toBe('refused');
      signals.clear();
      await expect(run()).rejects.toMatchObject({ circuitBroken: true });
      expect(signals.size).toBe(0);
    });
    it('trips on platform 402 insufficient credit, short-circuits subsequent platform calls, and still allows BYOK calls', async () => {
      const { loggerService, service } = createHarness();
      predictionsCreate.mockReset();
      predictionsCreate.mockRejectedValueOnce({
        message: 'Insufficient credit',
        response: { status: 402 },
      });

      await expect(
        service.runModel('black-forest-labs/flux-schnell', { prompt: 'one' }),
      ).rejects.toMatchObject({
        circuitBroken: false,
        isRetryable: false,
        name: 'ReplicateProviderError',
        reason: AgentFailureReason.INSUFFICIENT_CREDITS,
        statusCode: 402,
      });
      expect(predictionsCreate).toHaveBeenCalledTimes(1);
      expect(loggerService.error).toHaveBeenCalledTimes(1);

      await expect(
        service.runModel('black-forest-labs/flux-schnell', { prompt: 'two' }),
      ).rejects.toMatchObject({
        circuitBroken: true,
        isRetryable: false,
        name: 'ReplicateProviderError',
        reason: AgentFailureReason.INSUFFICIENT_CREDITS,
        statusCode: 402,
      });
      expect(predictionsCreate).toHaveBeenCalledTimes(1);
      expect(loggerService.error).toHaveBeenCalledTimes(1);
      expect(loggerService.warn).toHaveBeenCalledTimes(1);

      predictionsCreate.mockResolvedValueOnce({ id: 'byok-pred-1' });
      await expect(
        service.runModel(
          'black-forest-labs/flux-schnell',
          { prompt: 'three' },
          'customer-byok-key',
        ),
      ).resolves.toBe('byok-pred-1');
      expect(predictionsCreate).toHaveBeenCalledTimes(2);
    });
  });
});
