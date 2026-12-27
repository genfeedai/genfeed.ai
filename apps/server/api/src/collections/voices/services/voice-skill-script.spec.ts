import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import type { GenerateVoiceDto } from '@api/collections/voices/dto/generate-voice.dto';
import { ElevenLabsSpeechBindingService } from '@api/collections/voices/services/elevenlabs-speech-binding.service';
import { SpeechModelService } from '@api/collections/voices/services/speech-model.service';
import { VoiceCreditsService } from '@api/collections/voices/services/voice-credits.service';
import { VoiceGenerationService } from '@api/collections/voices/services/voice-generation.service';
import { VoicePromptPreparationService } from '@api/collections/voices/services/voice-prompt-preparation.service';
import { testModelCreditQuote } from '@api/helpers/utils/credits/model-billable-quote.fixture';
import { testMediaTaskModel } from '@api/services/router/media-task-model.fixture';
import { IngredientStatus, VoiceProvider } from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { REVIEWED_RATE_SHEET_ENTRIES } from '@genfeedai/pricing';
import { testId } from '@helpers/testing/test-id.helper';
import { createMockLogger } from '@libs/logger/logger.mock';
import { describe, expect, it } from 'vitest';

const ORG = testId('org');
const BRAND = testId('brand');
const SCRIPT = 'Welcome to our new store. Come in and say hello.';
const HEYGEN = {
  model: MODEL_KEYS.HEYGEN_VOICE,
  voiceProvider: VoiceProvider.HEYGEN,
};

const userOf = (brandId?: string) =>
  ({
    brandId,
    id: 'auth-user-1',
    organizationId: ORG,
    userId: testId('user'),
  }) as unknown as User;

/** Speech from request to charge; only providers, tables and the queue are fake. */
function createWorld() {
  const voices: Array<Record<string, unknown>> = [];
  const spoken: string[] = [];
  const charged: number[] = [];
  const world = { polish: (script: string, _skills?: string[]) => script };
  const logger = createMockLogger();
  const voicesService = {
    findOne: async ({ id }: { id: string }) =>
      voices.find((voice) => voice.id === id) ?? null,
    patchAll: async ({ id }: { id: string }, change: object) => {
      Object.assign(voices.find((voice) => voice.id === id) ?? {}, change);
    },
    prisma: {
      ingredient: { updateMany: async () => ({ count: 1 }) },
      metadata: { updateMany: async () => ({ count: 1 }) },
    },
  };
  let runJob: ((job: { input: unknown }) => Promise<unknown>) | undefined;
  const say = (text: string) => {
    spoken.push(text);
    return { audioUrl: 'https://files.example/voice.wav', duration: 3 };
  };
  const service = new VoiceGenerationService(
    new ElevenLabsSpeechBindingService(
      {
        resolveSpeechVoice: async () => ({ externalVoiceId: 'voice-1' }),
      } as never,
      {
        resolve: async () => ({
          apiKey: 'own-key',
          binding: {
            credentialVersionId: 'credential-1',
            kind: 'byok',
            organizationId: ORG,
            provider: 'elevenlabs',
          },
        }),
      } as never,
      voicesService as never,
    ),
    {
      generateAndUploadAudio: async (_voiceId: string, text: string) => ({
        ...say(text),
        uploadResult: { s3Key: 'musics/voice' },
      }),
    } as never,
    {
      generateSpeech: async ({ text }: { text: string }) => say(text),
    } as never,
    {
      resolveSpeechConnection: async () => ({
        apiKey: 'platform-key',
        binding: { kind: 'platform', organizationId: ORG, provider: 'heygen' },
      }),
    } as never,
    { uploadToS3: async () => ({ s3Key: 'musics/voice' }) } as never,
    new SpeechModelService(testMediaTaskModel(), {
      selectModel: async ({
        eligibleModelKeys,
      }: {
        eligibleModelKeys: string[];
      }) => ({
        selectedModel: eligibleModelKeys[0],
      }),
    } as never),
    logger,
    {
      createMediaDocuments: async (_user: User, data: object) => {
        const id = `voice-${voices.length + 1}`;
        voices.push({ ...data, id });
        return { ingredientData: { id } };
      },
    } as never,
    new VoiceCreditsService(
      {
        checkOrganizationCreditsAvailable: async () => true,
        deductCreditsFromOrganization: async (
          _organizationId: string,
          _userId: string,
          credits: number,
        ) => {
          charged.push(credits);
        },
      } as never,
      testModelCreditQuote({
        findOne: async ({ key }: { key: string }) => {
          const entry = REVIEWED_RATE_SHEET_ENTRIES.find(
            ({ endpoint }) => endpoint === key,
          );
          return {
            key,
            provider: entry?.provider,
            rateVersion: 'reviewed',
            requiresReviewedRates: true,
            reviewedPricing: entry && {
              currency: 'USD',
              rates: entry.rates,
              reviewStatus: 'approved',
              sourceUrl: entry.sourceUrl,
              verifiedAt: entry.verifiedAt,
              version: 'reviewed',
            },
          };
        },
      } as never),
    ),
    voicesService as never,
    {
      enqueueWorkflow: async ({ inputValues }: { inputValues: unknown }) =>
        runJob?.({ input: inputValues }),
      registerAction: (_action: string, run: typeof runJob) => {
        runJob = run;
      },
    } as never,
    { findOne: async () => null } as never,
    { record: async () => ({ id: 'activity-1' }) } as never,
    { publishBackgroundTaskUpdate: async () => undefined } as never,
    new VoicePromptPreparationService(undefined, {
      enhance: async ({
        prompt,
        requestedSkillSlugs,
      }: {
        prompt: string;
        requestedSkillSlugs?: string[];
      }) => ({
        appliedPacks: [],
        enhancedPrompt: world.polish(prompt, requestedSkillSlugs),
        originalPrompt: prompt,
        source: 'request',
        status: 'applied',
        structuredPrompt: {
          assetType: 'voice',
          script: world.polish(prompt, requestedSkillSlugs),
        },
      }),
    } as never),
  );
  service.onModuleInit();

  return Object.assign(world, {
    charged,
    generate: (dto: Partial<GenerateVoiceDto>, user = userOf(BRAND)) =>
      service.generate(user, { text: SCRIPT, voiceId: 'voice-1', ...dto }),
    quote: async (dto: Partial<GenerateVoiceDto>) =>
      (
        await service.estimateSpeech(userOf(BRAND), {
          text: SCRIPT,
          voiceId: 'voice-1',
          ...dto,
        })
      ).credits,
    spoken,
    voices,
  });
}

describe('a skill chosen for a voice', () => {
  it.each([
    ['on the own provider key', {}],
    ['on platform credits', HEYGEN],
  ])('is never read aloud %s', async (_, provider) => {
    const world = createWorld();

    await world.generate({ ...provider, requestedSkillSlugs: ['narration'] });

    expect(world.spoken).toEqual([SCRIPT]);
    expect(world.voices).toMatchObject([
      {
        providerData: { speechBilling: { characters: SCRIPT.length } },
        status: IngredientStatus.GENERATED,
      },
    ]);
  });

  it('costs what the quote said, the same as without it', async () => {
    const world = createWorld();
    const text = SCRIPT.repeat(20);
    const quote = await world.quote({ ...HEYGEN, text });

    await world.generate({ ...HEYGEN, text });
    await world.generate({
      ...HEYGEN,
      requestedSkillSlugs: ['narration'],
      text,
    });

    expect(world.charged).toEqual([quote, quote]);
  });

  it('may steer the script the person let us polish, which is what is charged', async () => {
    const world = createWorld();
    world.polish = (script, skills) =>
      skills?.includes('narration') ? 'Welcome! Come in.' : script;

    await world.generate({
      isVerbatim: false,
      requestedSkillSlugs: ['narration'],
    });

    expect(world.spoken).toEqual(['Welcome! Come in.']);
    expect(world.voices).toMatchObject([
      { providerData: { speechBilling: { characters: 17 } } },
    ]);
  });

  it('is refused without a brand, before anything is saved', async () => {
    const world = createWorld();

    await expect(
      world.generate({ requestedSkillSlugs: ['narration'] }, userOf()),
    ).rejects.toThrow('A selected skill is unavailable');

    expect(world.voices).toEqual([]);
    expect(world.spoken).toEqual([]);
  });
});
