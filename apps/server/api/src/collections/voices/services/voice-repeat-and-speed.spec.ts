import {
  BRAND,
  createVoiceWorld,
  HEYGEN,
  ORG,
  SCRIPT,
  userOf,
} from '@api/collections/voices/fixtures/voice-speech.fixture';
import { ElevenLabsSpeechBindingService } from '@api/collections/voices/services/elevenlabs-speech-binding.service';
import { VoiceActionClaimService } from '@api/collections/voices/services/voice-action-claim.service';
import { IngredientStatus } from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { testId } from '@helpers/testing/test-id.helper';
import { afterEach, describe, expect, it, vi } from 'vitest';

const FLASH = { model: MODEL_KEYS.ELEVENLABS_FLASH_V2_5 };
const CLICK = { sourceActionId: 'click-1' };
const PROVIDERS = [
  ['ElevenLabs', {}, 0],
  ['HeyGen Voice', HEYGEN, 1],
] as const;

describe.each(PROVIDERS)(
  'a voice asked for twice on %s',
  (_, provider, charges) => {
    const request = { ...provider, ...CLICK };

    it('is spoken and charged once when the first is still processing', async () => {
      const world = createVoiceWorld({ isQueueHeld: true });

      const first = await world.generate(request);
      const second = await world.generate(request);
      await world.runJobs();

      expect(second.id).toBe(first.id);
      expect(world.spoken).toEqual([SCRIPT]);
      expect(world.charged).toHaveLength(charges);
    });

    it('is spoken and charged once when both arrive together', async () => {
      const world = createVoiceWorld({ isQueueHeld: true });

      const [first, second] = await Promise.all([
        world.generate(request),
        world.generate(request),
      ]);
      await world.runJobs();

      expect(second.id).toBe(first.id);
      expect(world.spoken).toEqual([SCRIPT]);
      expect(world.charged).toHaveLength(charges);
      expect(world.voices.filter((voice) => !voice.isDeleted)).toHaveLength(1);
    });

    it('is made again after a failure, without the old job speaking too', async () => {
      const world = createVoiceWorld({ isQueueHeld: true });
      world.failure = new Error('provider down');
      const failed = await world.generate(request);
      await world.runJobs();
      world.failure = undefined;

      const retried = await world.generate(request);
      // The failed job's own retry wakes up next to the new job.
      await world.runJobs();

      expect(retried.id).not.toBe(failed.id);
      expect(world.spoken).toHaveLength(2);
      expect(world.charged).toHaveLength(charges);
      expect(world.voices).toMatchObject([
        { status: IngredientStatus.FAILED },
        { status: IngredientStatus.GENERATED },
      ]);
    });

    it('is made again, and charged once, after the server stopped halfway', async () => {
      const world = createVoiceWorld({ isQueueHeld: true });
      const stopped = await world.generate(request);
      world.isStopping = true;
      void world.runJobs();
      await vi.waitFor(() => expect(world.spoken).toHaveLength(1));
      world.isStopping = false;
      world.dropJobs();
      // What the clean-up of stuck voices writes.
      Object.assign(world.voices[0] ?? {}, { status: IngredientStatus.FAILED });

      const retried = await world.generate(request);
      await world.runJobs();

      expect(retried.id).not.toBe(stopped.id);
      expect(world.voices[1]).toMatchObject({
        status: IngredientStatus.GENERATED,
      });
      expect(world.charged).toHaveLength(charges);
    });

    it.each([
      ['script', { text: 'Another script.' }],
      ['voice', { voiceId: 'voice-2' }],
    ])(
      'is refused when the action id comes back with another %s',
      async (_field, change) => {
        const world = createVoiceWorld({ isQueueHeld: true });
        const refusal = 'already belongs to a different voice request';
        await world.generate(request);

        await expect(world.generate({ ...request, ...change })).rejects.toThrow(
          refusal,
        );
        await world.runJobs();
        await expect(world.generate({ ...request, ...change })).rejects.toThrow(
          refusal,
        );

        expect(world.spoken).toEqual([SCRIPT]);
        expect(world.voices).toHaveLength(1);
      },
    );

    it('is not spoken in another voice when its own job was lost', async () => {
      const world = createVoiceWorld({ isQueueHeld: true });
      await world.generate(request);
      world.dropJobs();

      await expect(
        world.generate({ ...request, voiceId: 'voice-2' }),
      ).rejects.toThrow('already belongs to a different voice request');

      expect(world.jobKeys()).toEqual([]);
    });

    it('refuses the slower of two different scripts that arrive together', async () => {
      const world = createVoiceWorld({ isQueueHeld: true });

      const results = await Promise.allSettled([
        world.generate(request),
        world.generate({ ...request, text: 'Another script.' }),
      ]);
      await world.runJobs();

      expect(results.map(({ status }) => status).sort()).toEqual([
        'fulfilled',
        'rejected',
      ]);
      expect(world.spoken).toHaveLength(1);
    });

    it('is its own voice in each organization', async () => {
      const world = createVoiceWorld({ isQueueHeld: true });
      const other = testId('other-org');

      const [ours, theirs] = await Promise.all([
        world.generate(request),
        world.generate(request, userOf(BRAND, other)),
      ]);

      expect(ours.id).not.toBe(theirs.id);
      expect(world.voices).toMatchObject([
        { isDeleted: false, organizationId: ORG },
        { isDeleted: false, organizationId: other },
      ]);
      expect(world.jobKeys()).toHaveLength(2);
    });

    it('is made twice when each request is its own', async () => {
      const world = createVoiceWorld({ isQueueHeld: true });

      await world.generate(provider);
      await world.generate(provider);
      await world.runJobs();

      expect(world.spoken).toEqual([SCRIPT, SCRIPT]);
    });
  },
);

describe('a repeat that queues the voice before its first request is done', () => {
  const binding = ElevenLabsSpeechBindingService.prototype;
  afterEach(() => vi.restoreAllMocks());

  it('does not reopen a provider call that has begun', async () => {
    const world = createVoiceWorld({ isQueueHeld: true });
    const save = binding.saveAccepted;
    vi.spyOn(binding, 'saveAccepted').mockImplementationOnce(async function (
      this: ElevenLabsSpeechBindingService,
      ...receipt
    ) {
      await world.generate(CLICK);
      world.isStopping = true;
      void world.runJobs();
      await vi.waitFor(() => expect(world.spoken).toHaveLength(1));
      await save.apply(this, receipt);
    });
    await world.generate(CLICK);
    world.isStopping = false;

    // The queue hands the same job out again.
    await world.runJobs();

    expect(world.spoken).toEqual([SCRIPT]);
  });

  it('is still spoken when the receipt lands after the job read the voice', async () => {
    const world = createVoiceWorld({ isQueueHeld: true });
    const { claimSubmission, saveAccepted } = binding;
    vi.spyOn(binding, 'saveAccepted').mockResolvedValueOnce(undefined);
    vi.spyOn(binding, 'claimSubmission').mockImplementationOnce(async function (
      this: ElevenLabsSpeechBindingService,
      ...claim
    ) {
      await saveAccepted.call(this, claim[0], claim[1]);
      return claimSubmission.apply(this, claim);
    });
    await world.generate(CLICK);

    await world.runJobs();

    expect(world.voices).toMatchObject([
      { status: IngredientStatus.GENERATED },
    ]);
    expect(world.spoken).toEqual([SCRIPT]);
  });
});

it('keeps a failed voice failed when its owner cannot be read', async () => {
  const voice = { status: IngredientStatus.FAILED };
  const claims = new VoiceActionClaimService(
    {
      ingredient: {
        updateMany: async ({ data }: { data: typeof voice }) => {
          Object.assign(voice, data);
          return { count: 1 };
        },
      },
      mediaGenerationDispatch: {
        updateMany: async () => {
          throw new Error('database unavailable');
        },
      },
    } as never,
    {} as never,
  );

  await expect(
    claims.start({
      ingredientId: 'voice-1',
      organizationId: ORG,
      sourceActionId: 'click-1',
    }),
  ).rejects.toThrow('database unavailable');

  expect(voice.status).toBe(IngredientStatus.FAILED);
});

it.each([
  ['a chosen speed', { ...FLASH, speed: 1.1 }, 0.9, 1.1],
  ['the normal speed', HEYGEN, 0.7, undefined],
])(
  'makes a lost job again at %s it was accepted with',
  async (_, provider, repeated, spoken) => {
    const world = createVoiceWorld({ isQueueHeld: true });
    await world.generate({ ...provider, ...CLICK });
    world.dropJobs();

    await world.generate({ ...provider, ...CLICK, speed: repeated });
    await world.runJobs();

    expect(world.speeds).toEqual([spoken]);
  },
);

it('speaks the polished script when the repeat is what reaches the queue', async () => {
  const world = createVoiceWorld({ isQueueHeld: true });
  world.polish = () => 'Welcome! Come in.';
  world.pacing = 'calm';
  const request = { ...HEYGEN, ...CLICK, isVerbatim: false };
  await world.generate(request);
  world.dropJobs();

  await world.generate(request);
  await world.runJobs();

  expect(world.spoken).toEqual(['Welcome! Come in.']);
  expect(world.speeds).toEqual([0.9]);
});

describe('the speed of a voice', () => {
  it.each([
    ['ElevenLabs', FLASH],
    ['HeyGen Voice', HEYGEN],
  ])('reaches %s and leaves the price alone', async (_, provider) => {
    const world = createVoiceWorld();
    const quote = await world.quote(provider);

    expect(await world.quote({ ...provider, speed: 1.1 })).toBe(quote);
    await world.generate({ ...provider, speed: 1.1 });

    expect(world.speeds).toEqual([1.1]);
    expect(world.charged).toEqual(quote ? [quote] : []);
  });

  it.each([
    ['above HeyGen Voice', HEYGEN, 1.3, '0.75 to 1.25'],
    ['below HeyGen Voice', HEYGEN, 0.7, '0.75 to 1.25'],
    ['above ElevenLabs', FLASH, 1.25, '0.7 to 1.2'],
    [
      'on a model that ignores it',
      { model: MODEL_KEYS.ELEVENLABS_V4 },
      1.1,
      MODEL_KEYS.ELEVENLABS_FLASH_V2_5,
    ],
  ])(
    'is refused %s, before anything is saved',
    async (_, provider, speed, hint) => {
      const world = createVoiceWorld();

      await expect(world.generate({ ...provider, speed })).rejects.toThrow(
        hint,
      );
      await expect(world.quote({ ...provider, speed })).rejects.toThrow(hint);

      expect(world.voices).toEqual([]);
      expect(world.spoken).toEqual([]);
    },
  );

  it('picks a model that can change speed when the person named none', async () => {
    const world = createVoiceWorld();

    await world.generate({ speed: 1.1 });

    expect(world.speeds).toEqual([1.1]);
    expect(world.voices[0]?.modelUsed).not.toBe(MODEL_KEYS.ELEVENLABS_V4);
  });

  it.each([
    ['is kept inside the range when written in words', HEYGEN, '2x', 1.25],
    ['follows a slow pace', FLASH, 'slow', 0.85],
    ['is left out on a model that ignores it', {}, 'slow', undefined],
    [
      'is left out, not refused, on a chosen v4 model',
      { model: MODEL_KEYS.ELEVENLABS_V4 },
      'slow',
      undefined,
    ],
    ['is left out when normal', HEYGEN, 'normal', undefined],
  ])('%s', async (_, provider, pacing, speed) => {
    const world = createVoiceWorld();

    await world.generate({ ...provider, pacing });

    expect(world.speeds).toEqual([speed]);
  });

  it('ignores a pace the enhancer guessed for a verbatim script', async () => {
    const world = createVoiceWorld();
    world.pacing = 'slow';

    await world.generate(HEYGEN);

    expect(world.speeds).toEqual([undefined]);
  });
});
