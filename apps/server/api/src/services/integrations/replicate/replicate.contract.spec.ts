import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { runtimeSettingsMock } from '@api-test/helpers/runtime-settings.mock';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';

/**
 * What Replicate gets over HTTP and what we make of its answers. The service
 * and Replicate's own client are real, only the network is not. When Replicate
 * changes its API, the requests and answers below change with it.
 */

const API = 'https://api.replicate.com/v1';
const TRAINER_VERSION =
  'f463fbfc97389e10a2f443a8a84b6953b1058eafbf0c9af4d84457ff07cb04db';
const TRAINER_URL = `${API}/models/replicate/fast-flux-trainer/versions/${TRAINER_VERSION}/trainings`;
const WEBHOOK = {
  webhook: 'https://hooks.example.test/v1/webhooks/replicate/callback',
  webhook_events_filter: ['completed'],
};
const SETTINGS: Record<string, string> = {
  GENFEEDAI_WEBHOOKS_URL: 'https://hooks.example.test',
  REPLICATE_KEY: 'platform-key',
  REPLICATE_MODEL_HARDWARE: 'gpu-t4',
  REPLICATE_MODEL_VISIBILITY: 'private',
  REPLICATE_MODELS_TRAINER: `replicate/fast-flux-trainer:${TRAINER_VERSION}`,
};

/** A status with its body, or the error of a connection that broke. */
type Answer = [status: number, body: unknown] | Error;

/** Replicate, giving these answers in order. */
function createWorld(...answers: Answer[]) {
  const requests: { body?: unknown; key: string | null; to: string }[] = [];
  vi.stubGlobal('fetch', async (url: URL, init: RequestInit) => {
    requests.push({
      ...(init.body ? { body: JSON.parse(String(init.body)) } : {}),
      key: new Headers(init.headers).get('Authorization'),
      to: `${init.method} ${url}`,
    });
    const answer = answers.shift();
    if (!answer) throw new Error('Replicate was asked once too often');
    if (answer instanceof Error) throw answer;
    return Response.json(answer[1], { status: answer[0] });
  });
  const config = asConfigService({ get: (key: string) => SETTINGS[key] });
  return {
    requests,
    service: new ReplicateService(
      runtimeSettingsMock(config),
      config,
      createMockLogger(),
    ),
  };
}

describe('Replicate over HTTP', () => {
  beforeEach(() => {
    vi.stubEnv('GENFEED_CLOUD', 'true');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  describe('a prediction', () => {
    const input = { num_outputs: 1, prompt: 'a neon city' };

    it('of an official model goes to the address of that model', async () => {
      const world = createWorld([201, { id: 'pred-1', status: 'starting' }]);

      await expect(
        world.service.runModel('black-forest-labs/flux-schnell', input),
      ).resolves.toBe('pred-1');

      expect(world.requests).toEqual([
        {
          body: { input, ...WEBHOOK },
          key: 'Bearer platform-key',
          to: `POST ${API}/models/black-forest-labs/flux-schnell/predictions`,
        },
      ]);
    });

    it.each([
      ['with its model', 'owner/model:'],
      ['alone', ''],
    ])(
      'of a fixed version, stored %s, names the version',
      async (_case, prefix) => {
        const version = 'f'.repeat(64);
        const world = createWorld([201, { id: 'pred-1', status: 'starting' }]);

        await world.service.runModel(`${prefix}${version}`, input);

        expect(world.requests).toMatchObject([
          { body: { input, version }, to: `POST ${API}/predictions` },
        ]);
      },
    );

    it('with the key of a customer is not reported to us', async () => {
      const world = createWorld([201, { id: 'pred-1', status: 'starting' }]);

      await world.service.runModel('owner/model', input, 'customer-key');

      expect(world.requests).toMatchObject([
        { body: { input }, key: 'Bearer customer-key' },
      ]);
      expect(world.requests[0].body).not.toHaveProperty('webhook');
    });

    it('that Replicate refuses fails with its reason, and is sent once', async () => {
      const world = createWorld([
        422,
        { detail: 'The specified version does not exist' },
      ]);

      await expect(
        world.service.runModel('owner/model:bad', input),
      ).rejects.toMatchObject({
        isRetryable: false,
        message: expect.stringContaining(
          'The specified version does not exist',
        ),
        statusCode: 422,
      });
      expect(world.requests).toHaveLength(1);
    });

    it.each([
      ['with our key', undefined],
      ['with the key of a customer', 'customer-key'],
    ])(
      '%s is sent once when the connection breaks, as it may have started',
      async (_case, key) => {
        const world = createWorld(new TypeError('fetch failed'));

        await expect(
          world.service.runModel('owner/model', input, key),
        ).rejects.toThrow('fetch failed');

        expect(world.requests).toHaveLength(1);
      },
    );

    it('is looked up again when the connection breaks', async () => {
      const prediction = { id: 'pred-1', status: 'processing' };
      const world = createWorld(new TypeError('fetch failed'), [
        200,
        prediction,
      ]);

      await expect(world.service.getPrediction('pred-1')).resolves.toEqual(
        prediction,
      );
    });

    it('can be looked up', async () => {
      const prediction = {
        id: 'pred-1',
        output: ['https://replicate.delivery/out/0.png'],
        status: 'succeeded',
      };
      const world = createWorld([200, prediction]);

      await expect(world.service.getPrediction('pred-1')).resolves.toEqual(
        prediction,
      );
      expect(world.requests).toEqual([
        {
          key: 'Bearer platform-key',
          to: `GET ${API}/predictions/pred-1`,
        },
      ]);
    });
  });

  describe('a training', () => {
    const input = {
      input_images: 'https://example.test/training.zip',
      training_steps: 1000,
      trigger_word: 'TOK',
    };
    const request = {
      body: { destination: 'acme/portrait', input, ...WEBHOOK },
      key: 'Bearer platform-key',
      to: `POST ${TRAINER_URL}`,
    };

    it('goes to the trainer from the settings', async () => {
      const world = createWorld([201, { id: 'train-1', status: 'starting' }]);

      await expect(
        world.service.runTraining('acme/portrait', input),
      ).resolves.toBe('train-1');

      expect(world.requests).toEqual([request]);
    });

    it('creates the model it is for when that does not exist yet', async () => {
      const world = createWorld(
        [404, { detail: 'The specified training destination does not exist' }],
        [201, {}],
        [201, { id: 'train-2' }],
      );

      await expect(
        world.service.runTraining('acme/portrait', input),
      ).resolves.toBe('train-2');

      expect(world.requests).toEqual([
        request,
        {
          body: {
            hardware: 'gpu-t4',
            name: 'portrait',
            owner: 'acme',
            visibility: 'private',
          },
          key: 'Bearer platform-key',
          to: `POST ${API}/models`,
        },
        request,
      ]);
    });

    it('that Replicate refuses for another reason creates no model', async () => {
      const world = createWorld([402, { detail: 'Insufficient credit' }]);

      await expect(
        world.service.runTraining('acme/portrait', input),
      ).rejects.toThrow('Insufficient credit');
      expect(world.requests).toEqual([request]);
    });
  });
});
