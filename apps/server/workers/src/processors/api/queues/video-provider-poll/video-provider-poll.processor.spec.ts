import { GenerationBillingService } from '@api/collections/credits/services/generation-billing.service';
import { INGREDIENT_PROCESSING_TIMEOUT_ERROR } from '@api/collections/ingredients/constants/processing-timeout.constants';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import {
  type StoredMediaFinalizationObserver,
  WebhooksService,
} from '@api/endpoints/webhooks/webhooks.service';
import { VideoProviderPollQueueService } from '@api/queues/video-provider-poll/video-provider-poll-queue.service';
import { ByokService } from '@api/services/byok/byok.service';
import { byokCredentialId } from '@api/services/byok/byok-credential-id.util';
import { BeatApiService } from '@api/services/integrations/beatapi/beatapi.service';
import { FalService } from '@api/services/integrations/fal/services/fal.service';
import { FliqService } from '@api/services/integrations/fliq/fliq.service';
import { HeyGenService } from '@api/services/integrations/heygen/services/heygen.service';
import { KlingAIService } from '@api/services/integrations/klingai/services/klingai.service';
import { ByokProvider, IngredientStatus } from '@genfeedai/contracts';
import type { IFileMetadata } from '@genfeedai/contracts/interfaces';
import {
  type PolledVideoProvider,
  VIDEO_PROVIDER_POLL_MAX_ATTEMPTS,
  type VideoProviderPollJobData,
  type VideoProviderRequestState,
} from '@genfeedai/contracts/queue';
import { LoggerService } from '@libs/logger/logger.service';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { VideoProviderPollProcessor } from './video-provider-poll.processor';

/** What our file service measures on the stored render. */
const STORED_VIDEO = {
  duration: 5.04,
  height: 1080,
  width: 1920,
} as IFileMetadata;

async function harness(
  request: VideoProviderRequestState,
  provider: PolledVideoProvider = 'fal',
  readError?: Error,
  byok: Partial<ByokService> = {
    lookupApiKey: async () => ({ apiKey: 'org-owned-test-key' }),
  },
) {
  const state = {
    status: IngredientStatus.PROCESSING,
    generationError: '',
    modelUsed: 'video-model',
    generationProvider: null as unknown,
    held: 270,
    available: 0,
    charged: 0,
    videoUrl: '',
    credential: '',
  };
  const scheduled: VideoProviderPollJobData[] = [];
  const proofs: unknown[] = [];
  const ledger = { error: undefined as Error | undefined };
  const reader = {
    readVideoRequest: async (_id: string, key?: string) => {
      if (readError) throw readError;
      state.credential = key ?? 'platform';
      return request;
    },
  };
  const module = await Test.createTestingModule({
    providers: [
      VideoProviderPollProcessor,
      {
        provide: LoggerService,
        useValue: { error: () => undefined, warn: () => undefined },
      },
      {
        provide: IngredientsService,
        useValue: {
          findOneSelect: async (where: { organizationId: string }) =>
            where.organizationId === 'org-1' ? state : null,
        },
      },
      {
        provide: VideoProviderPollQueueService,
        useValue: {
          schedule: async (data: VideoProviderPollJobData) => {
            scheduled.push(data);
            return 'next';
          },
        },
      },
      {
        provide: GenerationBillingService,
        useValue: {
          recordProviderCompletion: async (proof: unknown) => {
            if (ledger.error) throw ledger.error;
            // The hold settles on finalization, so later proof is worthless.
            if (state.held > 0) proofs.push(proof);
          },
        },
      },
      {
        provide: ByokService,
        useValue: byok,
      },
      ...[
        FalService,
        FliqService,
        BeatApiService,
        HeyGenService,
        KlingAIService,
      ].map((provide) => ({ provide, useValue: reader })),
      {
        provide: WebhooksService,
        useValue: {
          processMediaForIngredient: async (
            _id: string,
            _category: string,
            url: string,
            _externalId: string,
            observer?: StoredMediaFinalizationObserver,
          ) => {
            await observer?.beforeFinalize(STORED_VIDEO);
            state.status = IngredientStatus.GENERATED;
            state.videoUrl = url;
            state.charged += state.held;
            state.held = 0;
          },
          handleFailedGenerationForIngredient: async (
            _id: string,
            reason: string,
          ) => {
            state.status = IngredientStatus.FAILED;
            state.generationError = reason;
            state.available += state.held;
            state.held = 0;
          },
        },
      },
    ],
  }).compile();
  const processor = module.get(VideoProviderPollProcessor);
  const data: VideoProviderPollJobData = {
    provider,
    externalId: 'accepted-task',
    ingredientId: 'ingredient-1',
    organizationId: 'org-1',
    attempt: 1,
    isByok: false,
  };
  return {
    state,
    ledger,
    proofs,
    scheduled,
    run: (overrides: Partial<VideoProviderPollJobData> = {}) =>
      processor.process({ data: { ...data, ...overrides } }),
    close: () => module.close(),
  };
}

/** The real key service over an organization whose stored key can change. */
async function fliqByokHarness(request: VideoProviderRequestState) {
  const entry = (apiKey: string) => ({
    apiKey: EncryptionUtil.encrypt(apiKey),
    isEnabled: true,
    provider: ByokProvider.FLIQ,
  });
  const submitted = entry('submitting-key');
  const organization = {
    byokKeys: { [ByokProvider.FLIQ]: submitted } as Record<string, unknown>,
    paid: true,
    readError: undefined as Error | undefined,
  };
  const access = async () => !organization.paid;
  const byok = new ByokService(
    {
      findOne: async () => {
        if (organization.readError) throw organization.readError;
        return { byokKeys: organization.byokKeys };
      },
    } as never,
    { isSubscriptionGated: access, isSubscriptionGatedStrict: access } as never,
    {} as never,
    { error: () => undefined, log: () => undefined } as never,
    {} as never,
    {} as never,
  );
  const h = await harness(request, 'fliq', undefined, byok);
  h.state.generationProvider = {
    provider: 'fliq',
    credentialId: byokCredentialId('org-1', ByokProvider.FLIQ, submitted),
  };
  return {
    ...h,
    organization,
    replaceKey: () => {
      organization.byokKeys = { [ByokProvider.FLIQ]: entry('new-key') };
    },
    removeKey: () => {
      organization.byokKeys = {};
    },
  };
}

describe('durable provider video completion', () => {
  it('retries the same accepted task after a transient provider read error', async () => {
    const h = await harness(
      { state: 'pending' },
      'fal',
      new Error('provider unreachable'),
    );
    await h.run();
    expect(h.scheduled).toEqual([
      expect.objectContaining({ attempt: 2, externalId: 'accepted-task' }),
    ]);
    expect(h.state).toMatchObject({
      status: IngredientStatus.PROCESSING,
      held: 270,
      available: 0,
    });
    await h.close();
  });
  it('proves a fal video from the stored file, as fal returns only its URL', async () => {
    const h = await harness({
      state: 'completed',
      videoUrl: 'https://cdn.test/render.mp4',
    });
    await h.run();
    expect(h.proofs).toEqual([
      {
        externalId: 'accepted-task',
        ingredientId: 'ingredient-1',
        modelKey: 'video-model',
        organizationId: 'org-1',
        provider: 'fal',
        quantities: { duration: 5.04, height: 1080, width: 1920 },
      },
    ]);
    expect(h.state.videoUrl).toBe('https://cdn.test/render.mp4');
    await h.close();
  });
  it('still stores the fal video when its proof cannot be saved', async () => {
    const h = await harness({
      state: 'completed',
      videoUrl: 'https://cdn.test/render.mp4',
    });
    h.ledger.error = new Error('ledger unavailable');
    await h.run();
    expect(h.state).toMatchObject({
      status: IngredientStatus.GENERATED,
      videoUrl: 'https://cdn.test/render.mp4',
    });
    await h.close();
  });
  it.each<PolledVideoProvider>(['fal', 'heygen', 'fliq', 'beatapi', 'klingai'])(
    'stores a completed %s output and charges once despite duplicate delivery',
    async (provider) => {
      const h = await harness(
        { state: 'completed', videoUrl: 'https://cdn.test/render.mp4' },
        provider,
      );
      await h.run();
      await h.run();
      expect(h.state).toMatchObject({
        status: IngredientStatus.GENERATED,
        videoUrl: 'https://cdn.test/render.mp4',
        held: 0,
        charged: 270,
      });
      await h.close();
    },
  );
  it.each<PolledVideoProvider>(['fal', 'heygen', 'fliq', 'beatapi', 'klingai'])(
    'releases the %s hold exactly once on confirmed failure',
    async (provider) => {
      const h = await harness(
        { state: 'failed', reason: 'Provider canceled the task' },
        provider,
      );
      await h.run();
      await h.run();
      expect(h.state).toMatchObject({
        status: IngredientStatus.FAILED,
        generationError: 'Provider canceled the task',
        held: 0,
        charged: 0,
        available: 270,
      });
      await h.close();
    },
  );
  it('keeps credits reserved at the local polling ceiling while the provider still runs', async () => {
    const h = await harness({ state: 'pending' });
    await h.run({ attempt: VIDEO_PROVIDER_POLL_MAX_ATTEMPTS });
    expect(h.state).toMatchObject({
      status: IngredientStatus.PROCESSING,
      held: 270,
      available: 0,
      charged: 0,
    });
    expect(h.scheduled).toEqual([]);
    await h.close();
  });
  it('retries the same accepted task while it is pending', async () => {
    const h = await harness({ state: 'pending' });
    await h.run({ attempt: 4 });
    expect(h.scheduled).toMatchObject([
      { externalId: 'accepted-task', attempt: 5, ingredientId: 'ingredient-1' },
    ]);
    expect(h.state.held).toBe(270);
    await h.close();
  });
  it.each(['completed', 'failed'])(
    'recovers a provider %s outcome after the local timeout sweep',
    async (outcome) => {
      const request: VideoProviderRequestState =
        outcome === 'completed'
          ? { state: 'completed', videoUrl: 'https://cdn.test/late.mp4' }
          : { state: 'failed', reason: 'Provider timeout' };
      const h = await harness(request);
      h.state.status = IngredientStatus.FAILED;
      h.state.generationError = INGREDIENT_PROCESSING_TIMEOUT_ERROR;
      await h.run();
      expect(h.state.held).toBe(0);
      expect(h.state.status).toBe(
        outcome === 'completed'
          ? IngredientStatus.GENERATED
          : IngredientStatus.FAILED,
      );
      expect(h.state.videoUrl).toBe(
        outcome === 'completed' ? 'https://cdn.test/late.mp4' : '',
      );
      await h.close();
    },
  );
  it('uses the same organization-owned credential for a BYOK task', async () => {
    const h = await harness({
      state: 'completed',
      videoUrl: 'https://cdn.test/byok.mp4',
    });
    await h.run({ isByok: true });
    expect(h.state.credential).toBe('org-owned-test-key');
    await h.close();
  });
  it('does not process a task belonging to another organization', async () => {
    const h = await harness({ state: 'failed', reason: 'not ours' });
    await h.run({ organizationId: 'org-other' });
    expect(h.state).toMatchObject({
      held: 270,
      available: 0,
      status: IngredientStatus.PROCESSING,
    });
    await h.close();
  });
});

describe('Fliq videos paid with an organization key', () => {
  const completed: VideoProviderRequestState = {
    state: 'completed',
    videoUrl: 'https://cdn.test/fliq.mp4',
  };

  it('reads the task with the key that submitted it', async () => {
    const h = await fliqByokHarness(completed);
    await h.run({ isByok: true });
    expect(h.state).toMatchObject({
      credential: 'submitting-key',
      status: IngredientStatus.GENERATED,
      videoUrl: 'https://cdn.test/fliq.mp4',
    });
    await h.close();
  });

  it('polls again while Fliq is still rendering', async () => {
    const h = await fliqByokHarness({ state: 'pending' });
    await h.run({ isByok: true });
    expect(h.state).toMatchObject({
      credential: 'submitting-key',
      status: IngredientStatus.PROCESSING,
    });
    expect(h.scheduled).toMatchObject([{ attempt: 2, isByok: true }]);
    await h.close();
  });

  it('finishes an accepted video after paid access lapses', async () => {
    const h = await fliqByokHarness(completed);
    h.organization.paid = false;
    await h.run({ isByok: true });
    expect(h.state).toMatchObject({
      credential: 'submitting-key',
      status: IngredientStatus.GENERATED,
      videoUrl: 'https://cdn.test/fliq.mp4',
    });
    await h.close();
  });

  it.each([
    ['replaced', 'processing'],
    ['removed', 'processing'],
    ['replaced', 'timed out'],
    ['removed', 'timed out'],
  ])('ends the video when its key was %s while %s', async (change, phase) => {
    const h = await fliqByokHarness(completed);
    if (phase === 'timed out') {
      h.state.status = IngredientStatus.FAILED;
      h.state.generationError = INGREDIENT_PROCESSING_TIMEOUT_ERROR;
    }
    if (change === 'replaced') h.replaceKey();
    else h.removeKey();
    await h.run({ isByok: true });
    expect(h.state).toMatchObject({
      credential: '',
      status: IngredientStatus.FAILED,
      generationError:
        'The Fliq key that started this video is no longer available',
      held: 0,
      charged: 0,
    });
    expect(h.scheduled).toEqual([]);
    await h.close();
  });

  it('retries without failing the video when the key lookup errors', async () => {
    const h = await fliqByokHarness(completed);
    h.organization.readError = new Error('database unavailable');
    await h.run({ isByok: true });
    expect(h.state).toMatchObject({
      credential: '',
      status: IngredientStatus.PROCESSING,
      held: 270,
    });
    expect(h.scheduled).toMatchObject([{ attempt: 2 }]);
    await h.close();
  });
});
