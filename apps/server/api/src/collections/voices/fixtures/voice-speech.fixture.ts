import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import type { GenerateVoiceDto } from '@api/collections/voices/dto/generate-voice.dto';
import { ElevenLabsSpeechBindingService } from '@api/collections/voices/services/elevenlabs-speech-binding.service';
import { SpeechModelService } from '@api/collections/voices/services/speech-model.service';
import { VoiceActionClaimService } from '@api/collections/voices/services/voice-action-claim.service';
import { VoiceCreditsService } from '@api/collections/voices/services/voice-credits.service';
import { VoiceGenerationService } from '@api/collections/voices/services/voice-generation.service';
import { VoicePromptPreparationService } from '@api/collections/voices/services/voice-prompt-preparation.service';
import { VoicesService } from '@api/collections/voices/services/voices.service';
import {
  AGENT_RUNTIME_ACTION_IDS,
  AGENT_RUNTIME_WORKFLOW_DEFINITIONS,
  AGENT_RUNTIME_WORKFLOW_IDS,
} from '@api/collections/workflows/services/agent-runtime-workflow-definitions';
import { testModelCreditQuote } from '@api/helpers/utils/credits/model-billable-quote.fixture';
import { testMediaTaskModel } from '@api/services/router/media-task-model.fixture';
import { actionContractFor } from '@api/shared/testing/action-contract.fixture';
import { IngredientCategory, VoiceProvider } from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { REVIEWED_RATE_SHEET_ENTRIES } from '@genfeedai/pricing';
import { Prisma, type PrismaClient } from '@genfeedai/prisma';
import { testId } from '@helpers/testing/test-id.helper';
import { createMockLogger } from '@libs/logger/logger.mock';

export const ORG = testId('org');
export const BRAND = testId('brand');
export const SCRIPT = 'Welcome to our new store. Come in and say hello.';
export const HEYGEN = {
  model: MODEL_KEYS.HEYGEN_VOICE,
  voiceProvider: VoiceProvider.HEYGEN,
};

export const userOf = (brandId?: string, organizationId = ORG) =>
  ({
    brandId,
    id: 'auth-user-1',
    organizationId,
    userId: testId('user'),
  }) as unknown as User;

type Row = Record<string, unknown>;

/** What the workflow's node hands the job: only the inputs it declares. */
const VOICE_INPUT_KEYS = AGENT_RUNTIME_WORKFLOW_DEFINITIONS.find(
  ({ canonicalId }) =>
    canonicalId === AGENT_RUNTIME_WORKFLOW_IDS.VOICE_GENERATION,
)?.definition.nodes[0]?.data.inputVariableKeys;

/** The filters these services use: equality, `in`, and a JSON path. */
const matches = (row: Row, where: Row): boolean =>
  Object.entries(where).every(([key, want]) => {
    if (key === 'OR')
      return (want as Row[]).some((option) => matches(row, option));
    const value = row[key] ?? null;
    if (want === Prisma.DbNull) return value === null;
    if (want instanceof Date)
      return value instanceof Date && value.getTime() === want.getTime();
    if (!want || typeof want !== 'object')
      return String(value) === String(want);
    const filter = want as {
      equals?: unknown;
      in?: unknown[];
      path?: string[];
    };
    if (filter.in) return filter.in.includes(value);
    const found = filter.path?.reduce<unknown>(
      (json, step) => (json as Row | null)?.[step],
      value,
    );
    return filter.equals === Prisma.DbNull
      ? value === null
      : found === filter.equals;
  });

/** One turn of the event loop, so other requests get theirs. */
const roundTrip = () => new Promise((resolve) => setImmediate(resolve));

/** Reads at once and answers later, so what a request saw can be out of date. */
function table(rows: Row[]) {
  return {
    findFirst: async ({ where }: { where: Row }) => {
      const row = rows.find((candidate) => matches(candidate, where));
      const seen = row ? { ...row } : null;
      await roundTrip();
      return seen;
    },
    updateMany: async ({ data, where }: { data: Row; where: Row }) => {
      const found = rows.filter((row) => matches(row, where));
      for (const row of found) Object.assign(row, data, { updatedAt: tick() });
      await roundTrip();
      return { count: found.length };
    },
  };
}

let clock = 0;
const tick = () => {
  clock += 1;
  return new Date(clock);
};

/**
 * Speech from request to charge; only providers, tables and the queue are fake.
 * With `isQueueHeld`, jobs wait for `runJobs`. With `db`, the tables are real.
 */
export function createVoiceWorld({
  db,
  isQueueHeld = false,
}: {
  db?: PrismaClient;
  isQueueHeld?: boolean;
} = {}) {
  const voices: Array<Record<string, unknown>> = [];
  const claims: Row[] = [];
  const spoken: string[] = [];
  const speeds: Array<number | undefined> = [];
  const charged: number[] = [];
  const chargeKeys = new Set<string>();
  const jobs = new Map<string, () => Promise<unknown>>();
  const world = {
    failure: undefined as Error | undefined,
    /** The server stops during the provider call: no answer, no failure. */
    isStopping: false,
    pacing: undefined as string | undefined,
    polish: (script: string, _skills?: string[]) => script,
  };
  const logger = createMockLogger();
  const ingredient = table(voices);
  const dispatches = table(claims);
  const prisma = db ?? {
    ingredient,
    mediaGenerationDispatch: {
      ...dispatches,
      createMany: async ({ data }: { data: Row[] }) => {
        const [claim = {}] = data;
        const { category, organizationId, sourceActionId } = claim;
        if (
          claims.some((row) =>
            matches(row, { category, organizationId, sourceActionId }),
          )
        )
          return { count: 0 };
        claims.push({ ...claim, updatedAt: tick() });
        return { count: 1 };
      },
      findUnique: ({ where }: { where: Row }) =>
        dispatches.findFirst({
          where: where.organizationId_category_sourceActionId as Row,
        }),
    },
    metadata: { updateMany: async () => ({ count: 1 }) },
  };
  const voicesService = db
    ? new VoicesService(db as never, logger, { get: () => undefined } as never)
    : {
        findOne: (where: Row) => ingredient.findFirst({ where }),
        patchAll: async (where: Row, data: Row) => {
          await ingredient.updateMany({ data, where });
        },
        prisma,
      };
  let runJob: ((job: { input: unknown }) => Promise<unknown>) | undefined;
  const say = async (text: string, speed?: number) => {
    spoken.push(text);
    speeds.push(speed);
    await roundTrip();
    if (world.isStopping) await new Promise(() => undefined);
    if (world.failure) throw world.failure;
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
      generateAndUploadAudio: async (
        _voiceId: string,
        text: string,
        _ingredientId: string,
        _organizationId: string,
        _userId: string,
        _apiKey: string,
        options: { speed?: number },
      ) => ({
        ...(await say(text, options.speed)),
        uploadResult: { s3Key: 'musics/voice' },
      }),
    } as never,
    {
      generateSpeech: ({ speed, text }: { speed?: number; text: string }) =>
        say(text, speed),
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
    new VoiceCreditsService(
      {
        checkOrganizationCreditsAvailable: async () => true,
        deductCreditsFromOrganization: async (
          _organizationId: string,
          _userId: string,
          credits: number,
          _description: string,
          _source: string,
          options: { idempotencyKey: string },
        ) => {
          if (chargeKeys.has(options.idempotencyKey)) return;
          chargeKeys.add(options.idempotencyKey);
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
    new VoiceActionClaimService(
      prisma as never,
      {
        createMediaDocuments: async (user: User, data: Row) => {
          if (db) {
            const {
              extension: _extension,
              model,
              organizationId,
              ...columns
            } = data;
            return {
              ingredientData: await db.ingredient.create({
                data: {
                  ...columns,
                  category: IngredientCategory.VOICE,
                  modelUsed: String(model),
                  organizationId: String(organizationId),
                  userId: String(user.userId),
                },
              }),
            };
          }
          const id = `voice-${voices.length + 1}`;
          const { model, ...columns } = data;
          voices.push({
            isDeleted: false,
            s3Key: null,
            ...columns,
            id,
            modelUsed: model,
          });
          return { ingredientData: { id } };
        },
      } as never,
    ),
    voicesService as never,
    {
      enqueueWorkflow: async (run: {
        idempotencyKey: string;
        inputValues: Row;
      }) => {
        actionContractFor(
          AGENT_RUNTIME_ACTION_IDS.VOICE_GENERATION,
        ).validateInput(run.inputValues);
        if (jobs.has(run.idempotencyKey)) return;
        jobs.set(run.idempotencyKey, async () =>
          runJob?.({
            input: Object.fromEntries(
              Object.entries(run.inputValues).filter(([key]) =>
                VOICE_INPUT_KEYS?.includes(key),
              ),
            ),
          }),
        );
        if (!isQueueHeld) await jobs.get(run.idempotencyKey)?.();
      },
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
          ...(world.pacing ? { pacing: world.pacing } : {}),
          script: world.polish(prompt, requestedSkillSlugs),
        },
      }),
    } as never),
  );
  service.onModuleInit();

  return Object.assign(world, {
    charged,
    /** The queue lost its jobs before any ran. */
    dropJobs: () => jobs.clear(),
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
    jobKeys: () => [...jobs.keys()],
    /** Runs every queued job at once, as separate workers would. */
    runJobs: () => Promise.allSettled([...jobs.values()].map((run) => run())),
    speeds,
    spoken,
    voices,
  });
}
