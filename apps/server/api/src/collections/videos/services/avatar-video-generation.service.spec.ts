import { generateKeyPairSync } from 'node:crypto';
import type { BrandDocument } from '@api/collections/brands/schemas/brand.schema';
import { GenerationBillingService } from '@api/collections/credits/services/generation-billing.service';
import { AvatarVideoBillingService } from '@api/collections/videos/services/avatar-video-billing.service';
import { AvatarVideoGenerationService } from '@api/collections/videos/services/avatar-video-generation.service';
import type { AvatarVideoGenerationParams } from '@api/collections/videos/services/avatar-video-generation.types';
import { AvatarVideoLifecycleService } from '@api/collections/videos/services/avatar-video-lifecycle.service';
import { AvatarVideoModelService } from '@api/collections/videos/services/avatar-video-model.service';
import { AvatarVideoReferenceService } from '@api/collections/videos/services/avatar-video-reference.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import {
  avatar6Snapshot,
  avatarEngineSnapshot,
  photoAnimationSnapshot,
} from '@api/helpers/utils/credits/avatar-duration-quote.fixture';
import { WebSocketPaths } from '@api/helpers/utils/websocket/websocket.util';
import { HeyGenSubmissionRejectedError } from '@api/services/integrations/heygen/errors/heygen-submission-rejected.error';
import { MediaUrlService } from '@api/services/media-urls/media-url.service';
import { testConversationModelChoice } from '@api/services/router/conversation-model-choice.fixture';
import { personasServiceStub } from '@api/shared/testing/personas-service.stub';
import {
  ByokProvider,
  IngredientCategory,
  IngredientStatus,
  RouterPriority,
  VoiceProvider,
} from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { MediaUrlConfig } from '@libs/media/media-url.util';
import { HttpException, HttpStatus } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

interface ResolvedIdentityInputs {
  audioUrl?: string;
  elevenlabsVoiceId?: string;
  heygenVoiceId?: string;
  photoIngredientId?: string;
  photoUrl?: string;
  savedVoice?: {
    externalVoiceId?: string | null;
    voiceProvider?: string | null;
    sampleAudioUrl?: string | null;
  };
}

interface ResolveIdentityInputsHarness {
  resolveIdentityInputs: (
    params: Record<string, unknown>,
    contextValue: {
      brandId: string;
      organizationId: string;
      userId: string;
    },
    brand: BrandDocument | null,
  ) => Promise<ResolvedIdentityInputs>;
}

const AVATAR_PRICE = 3;
/** A platform ElevenLabs speech quote, distinct from any avatar price. */
const SPEECH_PRICE = 2;

/** The private saved-voice lookup the identity-default specs replace. */
interface SavedVoiceRefResolver {
  resolveSavedVoiceRef: (...args: unknown[]) => Promise<unknown>;
}

describe('AvatarVideoGenerationService', () => {
  const createService = (
    mediaUrlConfig: MediaUrlConfig = { cdnUrl: 'https://cdn.example.com' },
  ) => {
    const brandsService = {
      findOne: vi.fn(),
    };
    const configService = {
      isAuthorizedMediaDeliveryEnabled: false,
      ingredientsEndpoint: 'http://localhost:3010',
    };
    const byokService = {
      // The organization has its own ElevenLabs account unless a test says not.
      resolveApiKey: vi
        .fn()
        .mockImplementation(async (_org: string, provider: ByokProvider) =>
          provider === ByokProvider.ELEVENLABS
            ? { apiKey: 'default-elevenlabs-key' }
            : null,
        ),
      lookupApiKey: vi.fn(),
    };
    byokService.lookupApiKey.mockImplementation((org, provider) =>
      byokService.resolveApiKey(org, provider),
    );
    const creditsUtilsService = {
      bindReservationOutput: vi
        .fn()
        .mockResolvedValue({ id: 'avatar-output-hold', amount: AVATAR_PRICE }),
      checkOrganizationCreditsAvailable: vi.fn().mockResolvedValue(true),
      deductCreditsFromOrganization: vi.fn().mockResolvedValue(undefined),
      findReservationForWorkload: vi.fn().mockResolvedValue(null),
      releaseReservation: vi.fn().mockResolvedValue(undefined),
      reserveCredits: vi.fn().mockResolvedValue({ id: 'service-pool-1' }),
    };
    const creditDeductionQueueService = {
      queueDeduction: vi.fn().mockResolvedValue(undefined),
    };
    const modelCreditQuote = {
      quoteSnapshotByKey: vi.fn(
        async (
          modelKey: string,
          input: { duration: number; selectors?: { avatar_type: string } },
        ) =>
          modelKey.startsWith('elevenlabs/')
            ? { costSource: 'reviewed-provider', credits: SPEECH_PRICE }
            : modelKey === MODEL_KEYS.HEYGEN_AVATAR
              ? // Flow tests hold a photo render at the AVATAR_PRICE stub.
                {
                  ...photoAnimationSnapshot(input.duration),
                  allocatedCredits: [AVATAR_PRICE],
                  credits: AVATAR_PRICE,
                }
              : avatarEngineSnapshot(
                  modelKey as 'heygen/avatar-iv' | 'heygen/avatar-v',
                  input.selectors?.avatar_type ?? '',
                  input.duration,
                ),
      ),
    };
    const routerService = {
      selectModel: vi.fn(
        async (options: { eligibleModelKeys: readonly string[] }) => ({
          selectedModel: options.eligibleModelKeys[0],
        }),
      ),
    };
    const modelRegistration = {
      validateModelForOrg: vi.fn(async (key: string) => ({ key })),
    };
    const elevenlabsService = {
      generateAndUploadAudio: vi.fn().mockResolvedValue({
        audioUrl: 'https://cdn.example.com/speech.mp3',
        duration: 4,
      }),
    };
    const failedGenerationService = {
      handleFailedVideoGeneration: vi.fn().mockResolvedValue(undefined),
    };
    const managedInferenceRuntimeService = {
      generateManagedVoiceForOrg: vi
        .fn()
        .mockResolvedValue({ jobId: 'voice-job-1' }),
      pollManagedJobForOrg: vi
        .fn()
        .mockResolvedValue({ audioUrl: 'https://cdn.example.com/fleet.mp3' }),
    };
    const heygenService = {
      generatePhotoAvatarVideo: vi.fn().mockResolvedValue('heygen-job-1'),
      generateNativeAvatarVideo: vi.fn().mockResolvedValue('heygen-native-job'),
      resolveAvatarSelection: vi.fn(),
      validateVoiceSelection: vi
        .fn()
        .mockResolvedValue({ voiceId: 'voice-1', ownership: 'public' }),
      resolveOrganizationConnection: vi.fn(async (org) => {
        const credential = await byokService.resolveApiKey(
          org,
          ByokProvider.HEYGEN,
        );
        return {
          apiKey: credential?.apiKey ?? 'platform-key',
          binding: {
            provider: 'heygen',
            kind: credential ? 'byok' : 'platform',
            organizationId: org,
            credentialVersionId: 'version-1',
          },
        };
      }),
      getAvatars: vi.fn().mockResolvedValue([]),
    };
    const ingredientsService = {
      findOne: vi.fn(),
      findAvatarImageById: vi.fn().mockResolvedValue({
        cdnUrl: 'https://cdn.example.com/avatar.png',
        id: 'avatar-1',
      }),
    };
    const loggerService = createMockLogger();
    const metadataService = {
      patch: vi.fn().mockResolvedValue(undefined),
    };
    const orgSettingsService = {
      findOne: vi.fn().mockResolvedValue(null),
    };
    const sharedService = {
      createMediaDocumentsInternal: vi.fn().mockResolvedValue({
        ingredientData: { id: 'avatar-ingredient-1' },
        metadataData: { id: 'avatar-metadata-1' },
      }),
    };
    const videosService = {
      patch: vi.fn(),
      prisma: {
        ingredient: {
          findFirst: vi.fn().mockResolvedValue(null),
          update: vi.fn().mockResolvedValue({}),
        },
      },
    };
    const voicesService = {
      findOne: vi.fn(),
    };
    const websocketService = {
      publishBackgroundTaskUpdate: vi.fn().mockResolvedValue(undefined),
      publishFileProcessing: vi.fn().mockResolvedValue(undefined),
      publishVideoProgress: vi.fn().mockResolvedValue(undefined),
    };
    const activitiesService = {
      record: vi.fn().mockResolvedValue({ id: 'avatar-activity' }),
    };
    const lifecycleService = new AvatarVideoLifecycleService(
      activitiesService as never,
      websocketService as never,
    );

    const billingTransaction = {
      crunGenerationTask: { findFirst: vi.fn().mockResolvedValue(null) },
      $queryRaw: vi.fn(),
      creditReservation: { findFirst: vi.fn().mockResolvedValue(null) },
      ingredient: { findFirst: vi.fn().mockResolvedValue(null) },
    };
    const billingPrisma = {
      crunGenerationTask: { findFirst: vi.fn().mockResolvedValue(null) },
      $transaction: async (
        operation: (tx: typeof billingTransaction) => Promise<void>,
      ) => operation(billingTransaction),
    };
    const generationBilling = new GenerationBillingService(
      creditsUtilsService as never,
      creditDeductionQueueService as never,
      billingPrisma as never,
      loggerService,
      {
        reconcileOutput: vi.fn().mockResolvedValue(false),
        reconcile: vi.fn().mockResolvedValue(0),
        closeDispatch: vi.fn(),
        bindOutput: vi.fn(),
      } as never,
    );
    const mediaIssuer = { issueServerPublish: vi.fn() };
    // A raw audio URL is measured before the hold; flow tests use a 4 s clip.
    const filesClient = {
      probeMediaFromUrl: vi.fn().mockResolvedValue({ durationSeconds: 4 }),
    };
    const personas = personasServiceStub();
    const service = new AvatarVideoGenerationService(
      brandsService as never,
      new AvatarVideoBillingService(
        creditsUtilsService as never,
        generationBilling,
        modelCreditQuote as never,
        loggerService,
        new AvatarVideoModelService(
          routerService as never,
          modelRegistration as never,
          testConversationModelChoice(),
        ),
        byokService as never,
        heygenService as never,
        videosService.prisma as never,
        filesClient as never,
      ),
      elevenlabsService as never,
      failedGenerationService as never,
      managedInferenceRuntimeService as never,
      heygenService as never,
      loggerService,
      metadataService as never,
      orgSettingsService as never,
      sharedService as never,
      videosService as never,
      voicesService as never,
      lifecycleService,
      new AvatarVideoReferenceService(
        configService as never,
        ingredientsService as never,
        mediaIssuer as never,
        personas,
      ),
      new MediaUrlService({ mediaUrlConfig } as never),
    );

    return {
      filesClient,
      personas,
      videosService,
      configService,
      mediaIssuer,
      brandsService,
      byokService,
      creditDeductionQueueService,
      creditsUtilsService,
      modelCreditQuote,
      modelRegistration,
      routerService,
      elevenlabsService,
      failedGenerationService,
      managedInferenceRuntimeService,
      heygenService,
      ingredientsService,
      metadataService,
      orgSettingsService,
      service,
      sharedService,
      voicesService,
      websocketService,
    };
  };

  const context = {
    brandId: 'test-object-id',
    organizationId: 'test-object-id',
    userId: 'test-object-id',
  };

  it('reissues the canonical avatar source instead of using its cached URL when activated', async () => {
    const h = createService();
    h.configService.isAuthorizedMediaDeliveryEnabled = true;
    h.brandsService.findOne.mockResolvedValue({
      agentConfig: {},
      id: 'brand-1',
    });
    h.mediaIssuer.issueServerPublish.mockResolvedValue(
      new Map([
        ['avatar-1', 'https://cdn.example.com/opaque-avatar?Signature=fresh'],
      ]),
    );
    await h.service.generateAvatarVideo(
      {
        photoIngredientId: 'avatar-1',
        heygenVoiceId: 'voice-1',
        text: 'Speech',
      },
      context,
    );
    expect(h.mediaIssuer.issueServerPublish).toHaveBeenCalledWith(
      context.organizationId,
      ['avatar-1'],
    );
    expect(h.heygenService.generatePhotoAvatarVideo.mock.calls[0]?.[1]).toBe(
      'https://cdn.example.com/opaque-avatar?Signature=fresh',
    );
  });

  async function resolveIdentityInputs(
    service: AvatarVideoGenerationService,
    params: Record<string, unknown>,
    brand: BrandDocument | null,
  ): Promise<ResolvedIdentityInputs> {
    return (
      service as unknown as ResolveIdentityInputsHarness
    ).resolveIdentityInputs(params, context, brand);
  }

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    ['HeyGen voice', { heygenVoiceId: 'voice-1' }, false, 0],
    ['BYOK ElevenLabs speech', { elevenlabsVoiceId: 'voice-1' }, true, 0],
    // Genfeed's own voices runtime has no per-character rate: included (#6932).
    ['Genfeed saved voice', { clonedVoiceId: 'saved-voice-1' }, false, 0],
  ])(
    'quotes actual funding for %s with HeyGen BYOK',
    async (_label, voice, elevenLabsByok, cost) => {
      const {
        service,
        brandsService,
        byokService,
        voicesService,
        managedInferenceRuntimeService,
        elevenlabsService,
        heygenService,
      } = createService();
      brandsService.findOne.mockResolvedValue({
        agentConfig: {},
        id: 'brand-1',
      });
      voicesService.findOne.mockResolvedValue({
        voiceProvider: VoiceProvider.GENFEED_AI,
        sampleAudioUrl: 'https://cdn.example.com/reference.wav',
      });
      byokService.resolveApiKey.mockImplementation(
        async (_org: string, provider: ByokProvider) =>
          provider === ByokProvider.HEYGEN || elevenLabsByok
            ? { apiKey: 'org-key' }
            : null,
      );
      await expect(
        service.quoteCredits(
          {
            text: 'Speech',
            photoUrl: 'https://cdn.example.com/photo.png',
            ...voice,
          },
          context,
        ),
      ).resolves.toEqual({
        billingMode: cost === 0 ? 'byok' : 'platform',
        credits: cost,
        modelKey: MODEL_KEYS.HEYGEN_AVATAR,
      });
      expect(
        managedInferenceRuntimeService.generateManagedVoiceForOrg,
      ).not.toHaveBeenCalled();
      expect(elevenlabsService.generateAndUploadAudio).not.toHaveBeenCalled();
      expect(heygenService.generatePhotoAvatarVideo).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['provider-owned speech', { heygenVoiceId: 'voice-1' }, false],
    ['own-account ElevenLabs speech', { elevenlabsVoiceId: 'voice-1' }, false],
    ['saved Genfeed voice', { clonedVoiceId: 'voice-1' }, false],
  ])(
    'settles direct HeyGen BYOK avatars correctly with %s',
    async (_label, voice, billable) => {
      const {
        service,
        brandsService,
        byokService,
        voicesService,
        creditsUtilsService,
      } = createService();
      brandsService.findOne.mockResolvedValue({
        agentConfig: {},
        id: 'brand-1',
      });
      voicesService.findOne.mockResolvedValue({
        voiceProvider: VoiceProvider.GENFEED_AI,
        sampleAudioUrl: 'https://cdn.example.com/reference.wav',
      });
      byokService.resolveApiKey.mockImplementation(
        async (_org: string, provider: ByokProvider) =>
          provider === ByokProvider.HEYGEN ||
          provider === ByokProvider.ELEVENLABS
            ? { apiKey: `${provider}-key` }
            : null,
      );
      await service.generateAvatarVideo(
        {
          text: 'Speech',
          photoUrl: 'https://cdn.example.com/avatar.png',
          ...voice,
        },
        context,
      );
      expect(creditsUtilsService.bindReservationOutput).toHaveBeenCalledTimes(
        billable ? 1 : 0,
      );
    },
  );

  describe('character admission (#6040)', () => {
    it('refuses a photo that is a character the brand lost before funding or any output', async () => {
      const {
        brandsService,
        creditsUtilsService,
        personas,
        service,
        sharedService,
      } = createService();
      brandsService.findOne.mockResolvedValue({
        agentConfig: {},
        id: 'brand-1',
      });
      vi.mocked(personas.resolveCharacterReferences).mockRejectedValueOnce(
        new NotFoundException('Reference image'),
      );

      await expect(
        service.generateAvatarVideo(
          {
            heygenVoiceId: 'voice-1',
            photoIngredientId: 'avatar-1',
            text: 'Speech',
          },
          context,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);

      expect(personas.resolveCharacterReferences).toHaveBeenCalledWith(
        expect.objectContaining({
          brandId: 'brand-1',
          ingredientIds: ['avatar-1'],
          path: 'avatar-video',
        }),
      );
      expect(creditsUtilsService.reserveCredits).not.toHaveBeenCalled();
      expect(sharedService.createMediaDocumentsInternal).not.toHaveBeenCalled();
    });

    it('links the admitted character to the avatar output', async () => {
      const { brandsService, personas, service, sharedService } =
        createService();
      brandsService.findOne.mockResolvedValue({
        agentConfig: {},
        id: 'brand-1',
      });
      vi.mocked(personas.resolveCharacterReferences).mockResolvedValueOnce({
        availableAvatarIds: new Set(['avatar-1']),
        grantedAvatarOwners: new Map(),
        personaId: 'persona-1',
        personaIdByAssetId: new Map(),
      });

      await service.generateAvatarVideo(
        {
          heygenVoiceId: 'voice-1',
          photoIngredientId: 'avatar-1',
          text: 'Speech',
        },
        context,
      );

      expect(sharedService.createMediaDocumentsInternal).toHaveBeenCalledWith(
        expect.objectContaining({ personaId: 'persona-1' }),
      );
    });
  });

  it('holds, binds and never deducts for an unguarded platform caller', async () => {
    const { service, brandsService, creditsUtilsService, sharedService } =
      createService();
    brandsService.findOne.mockResolvedValue({ agentConfig: {}, id: 'brand-1' });

    await service.generateAvatarVideo(
      {
        heygenVoiceId: 'voice-1',
        photoUrl: 'https://cdn.example.com/avatar.png',
        text: 'Speech',
      },
      context,
    );

    expect(creditsUtilsService.reserveCredits).toHaveBeenCalledOnce();
    expect(creditsUtilsService.reserveCredits).toHaveBeenCalledWith(
      expect.objectContaining({ amount: AVATAR_PRICE }),
    );
    expect(creditsUtilsService.bindReservationOutput).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: AVATAR_PRICE,
        reservationId: 'service-pool-1',
        workloadId: 'avatar-ingredient-1',
      }),
    );
    expect(
      creditsUtilsService.deductCreditsFromOrganization,
    ).not.toHaveBeenCalled();
    expect(sharedService.createMediaDocumentsInternal).toHaveBeenCalledOnce();
  });

  it('binds the accepted render to the request hold instead of opening a second one', async () => {
    const { service, brandsService, creditsUtilsService } = createService();
    brandsService.findOne.mockResolvedValue({ agentConfig: {}, id: 'brand-1' });
    const request = {
      creditsConfig: {
        amount: AVATAR_PRICE,
        reservationId: 'pool-request',
        settlement: 'completion',
      },
      user: { id: 'u', organizationId: 'test-object-id', userId: 'u' },
    };

    await service.generateAvatarVideo(
      {
        heygenVoiceId: 'voice-1',
        photoUrl: 'https://cdn.example.com/avatar.png',
        text: 'Speech',
      },
      { ...context, request: request as never },
    );

    expect(creditsUtilsService.reserveCredits).not.toHaveBeenCalled();
    expect(creditsUtilsService.bindReservationOutput).toHaveBeenCalledWith(
      expect.objectContaining({
        reservationId: 'pool-request',
        workloadId: 'avatar-ingredient-1',
      }),
    );
    expect(request.creditsConfig).toMatchObject({ boundOutputCount: 1 });
  });

  it('leaves billing to a caller that bills the run itself', async () => {
    const { service, brandsService, creditsUtilsService } = createService();
    brandsService.findOne.mockResolvedValue({ agentConfig: {}, id: 'brand-1' });

    await service.generateAvatarVideo(
      {
        heygenVoiceId: 'voice-1',
        photoUrl: 'https://cdn.example.com/avatar.png',
        text: 'Speech',
      },
      { ...context, settleCreditsExternally: true },
    );

    expect(creditsUtilsService.reserveCredits).not.toHaveBeenCalled();
    expect(creditsUtilsService.bindReservationOutput).not.toHaveBeenCalled();
  });

  it('hands the frozen per-second quote to a caller that holds the credits itself', async () => {
    const { service, brandsService, creditsUtilsService } = createService();
    brandsService.findOne.mockResolvedValue({ agentConfig: {}, id: 'brand-1' });
    const onCreditsPrepared = vi.fn();

    await service.generateAvatarVideo(
      {
        heygenVoiceId: 'voice-1',
        photoUrl: 'https://cdn.example.com/avatar.png',
        text: 'Speech',
      },
      context,
      undefined,
      { groupId: 'scene-group', groupIndex: 0, settleCreditsExternally: true },
      onCreditsPrepared,
    );

    expect(creditsUtilsService.reserveCredits).not.toHaveBeenCalled();
    // The caller stores it on its own hold and settles to the real clip.
    expect(onCreditsPrepared).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        billingMode: 'platform',
        durationQuote: expect.objectContaining({
          estimatedSeconds: 1,
          snapshot: expect.objectContaining({
            modelKey: MODEL_KEYS.HEYGEN_AVATAR,
          }),
        }),
      }),
    );
  });

  describe('remix-run avatar variants (#6933)', () => {
    const variantScope = {
      groupId: 'run-1',
      groupIndex: 0,
      isByokBypass: false,
      settleCreditsExternally: false,
    };

    it('holds the variant on its own render hold with the frozen quote', async () => {
      const { service, brandsService, creditsUtilsService } = createService();
      brandsService.findOne.mockResolvedValue({
        agentConfig: {},
        id: 'brand-1',
      });

      await service.generateAvatarVideo(
        {
          heygenVoiceId: 'voice-1',
          photoUrl: 'https://cdn.example.com/avatar.png',
          text: 'Speech',
        },
        context,
        undefined,
        variantScope,
        async () => undefined,
      );

      expect(creditsUtilsService.reserveCredits).toHaveBeenCalledOnce();
      // The webhook settles this hold to the duration HeyGen returns.
      expect(creditsUtilsService.bindReservationOutput).toHaveBeenCalledWith(
        expect.objectContaining({
          metadata: expect.objectContaining({
            avatarDurationQuote: expect.objectContaining({
              estimatedSeconds: 1,
            }),
          }),
          reservationId: 'service-pool-1',
          workloadId: 'avatar-ingredient-1',
        }),
      );
      expect(
        creditsUtilsService.deductCreditsFromOrganization,
      ).not.toHaveBeenCalled();
    });

    it('releases the variant hold when HeyGen fails the render', async () => {
      const { service, brandsService, creditsUtilsService, heygenService } =
        createService();
      brandsService.findOne.mockResolvedValue({
        agentConfig: {},
        id: 'brand-1',
      });
      heygenService.generatePhotoAvatarVideo.mockRejectedValue(
        new HeyGenSubmissionRejectedError(),
      );

      await expect(
        service.generateAvatarVideo(
          {
            heygenVoiceId: 'voice-1',
            photoUrl: 'https://cdn.example.com/avatar.png',
            text: 'Speech',
          },
          context,
          undefined,
          variantScope,
          async () => undefined,
        ),
      ).rejects.toThrow();

      expect(creditsUtilsService.releaseReservation).toHaveBeenCalledWith({
        organizationId: 'test-object-id',
        reservationId: 'service-pool-1',
      });
      expect(
        creditsUtilsService.deductCreditsFromOrganization,
      ).not.toHaveBeenCalled();
    });
  });

  it('binds the hold before HeyGen sees the render id', async () => {
    const { service, brandsService, creditsUtilsService, metadataService } =
      createService();
    brandsService.findOne.mockResolvedValue({ agentConfig: {}, id: 'brand-1' });

    await service.generateAvatarVideo(
      {
        heygenVoiceId: 'voice-1',
        photoUrl: 'https://cdn.example.com/avatar.png',
        text: 'Speech',
      },
      context,
    );

    const externalIdPatch = metadataService.patch.mock.calls.findIndex(
      ([, patch]) => patch?.externalId === 'heygen-job-1',
    );
    expect(
      creditsUtilsService.bindReservationOutput.mock.invocationCallOrder[0],
    ).toBeLessThan(
      metadataService.patch.mock.invocationCallOrder[externalIdPatch],
    );
  });

  it.each(['metadata', 'notification'])(
    'preserves an accepted avatar after a %s outage',
    async (outage) => {
      const {
        service,
        brandsService,
        metadataService,
        websocketService,
        creditsUtilsService,
        creditDeductionQueueService,
        failedGenerationService,
      } = createService();
      brandsService.findOne.mockResolvedValue({
        agentConfig: {},
        id: 'brand-1',
      });
      if (outage === 'metadata')
        metadataService.patch.mockImplementation(async (_id, metadata) => {
          if (metadata.externalId) throw new Error('metadata unavailable');
        });
      else
        websocketService.publishVideoProgress.mockRejectedValue(
          new Error('notification unavailable'),
        );
      await expect(
        service.generateAvatarVideo(
          {
            heygenVoiceId: 'voice-1',
            photoUrl: 'https://cdn.example/avatar.png',
            text: 'Speech',
          },
          context,
        ),
      ).resolves.toEqual({
        externalId: 'heygen-job-1',
        ingredientId: 'avatar-ingredient-1',
        status: 'processing',
      });
      expect(
        creditsUtilsService.releaseReservation,
      ).toHaveBeenCalledExactlyOnceWith({
        organizationId: 'test-object-id',
        reservationId: 'service-pool-1',
      });
      expect(
        creditsUtilsService.findReservationForWorkload,
      ).not.toHaveBeenCalled();
      expect(
        failedGenerationService.handleFailedVideoGeneration,
      ).not.toHaveBeenCalled();
      if (outage === 'metadata')
        expect(creditDeductionQueueService.queueDeduction).toHaveBeenCalledWith(
          expect.objectContaining({
            amount: 0,
            acceptedGeneration: {
              ingredientId: 'avatar-ingredient-1',
              externalId: 'heygen-job-1',
            },
          }),
        );
    },
  );

  it('releases the hold and charges nothing when HeyGen rejects the job', async () => {
    const {
      service,
      brandsService,
      creditsUtilsService,
      creditDeductionQueueService,
      heygenService,
    } = createService();
    brandsService.findOne.mockResolvedValue({ agentConfig: {}, id: 'brand-1' });
    heygenService.generatePhotoAvatarVideo.mockRejectedValue(
      new HeyGenSubmissionRejectedError(),
    );

    await expect(
      service.generateAvatarVideo(
        {
          heygenVoiceId: 'voice-1',
          photoUrl: 'https://cdn.example.com/avatar.png',
          text: 'Speech',
        },
        context,
      ),
    ).rejects.toThrow();

    expect(creditsUtilsService.bindReservationOutput).toHaveBeenCalled();
    expect(creditsUtilsService.releaseReservation).toHaveBeenCalledWith({
      organizationId: 'test-object-id',
      reservationId: 'service-pool-1',
    });
    expect(creditDeductionQueueService.queueDeduction).not.toHaveBeenCalled();
    expect(
      creditsUtilsService.deductCreditsFromOrganization,
    ).not.toHaveBeenCalled();
  });

  it.each([
    'response lost after acceptance',
    'submission returned no operation identity',
  ])(
    'retains the actual service output and bound funding when %s',
    async (message) => {
      const {
        service,
        brandsService,
        heygenService,
        failedGenerationService,
        creditsUtilsService,
      } = createService();
      brandsService.findOne.mockResolvedValue({
        agentConfig: {},
        id: 'brand-1',
      });
      heygenService.generatePhotoAvatarVideo.mockRejectedValue(
        new Error(message),
      );
      await expect(
        service.generateAvatarVideo(
          {
            heygenVoiceId: 'voice-1',
            photoUrl: 'https://cdn.example/avatar.png',
            text: 'Speech',
          },
          context,
        ),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ detail: message }),
      });
      expect(creditsUtilsService.bindReservationOutput).toHaveBeenCalledWith(
        expect.objectContaining({
          metadata: {
            assetId: 'avatar-ingredient-1',
            // The photo render is held per second, so settlement re-prices it.
            avatarDurationQuote: expect.objectContaining({
              estimatedSeconds: 1,
              snapshot: expect.objectContaining({
                modelKey: MODEL_KEYS.HEYGEN_AVATAR,
              }),
            }),
            submissionIntent: { version: 1, provider: ByokProvider.HEYGEN },
          },
        }),
      );
      expect(
        failedGenerationService.handleFailedVideoGeneration,
      ).not.toHaveBeenCalled();
      expect(
        creditsUtilsService.findReservationForWorkload,
      ).not.toHaveBeenCalled();
      expect(creditsUtilsService.releaseReservation).not.toHaveBeenCalledWith(
        expect.objectContaining({ reservationId: 'avatar-output-hold' }),
      );
    },
  );

  it('fails closed instead of rendering free when the model row has no price', async () => {
    const {
      service,
      brandsService,
      modelCreditQuote,
      sharedService,
      heygenService,
    } = createService();
    brandsService.findOne.mockResolvedValue({ agentConfig: {}, id: 'brand-1' });
    modelCreditQuote.quoteSnapshotByKey.mockResolvedValue({
      ...photoAnimationSnapshot(1),
      allocatedCredits: [0],
      credits: 0,
    });

    await expect(
      service.generateAvatarVideo(
        {
          heygenVoiceId: 'voice-1',
          photoUrl: 'https://cdn.example.com/avatar.png',
          text: 'Speech',
        },
        context,
      ),
    ).rejects.toMatchObject({ errorCode: 'PRICING_NOT_CONFIGURED' });

    expect(sharedService.createMediaDocumentsInternal).not.toHaveBeenCalled();
    expect(heygenService.generatePhotoAvatarVideo).not.toHaveBeenCalled();
  });

  it('prices the platform charge per second from the heygen/avatar model row', async () => {
    const { service, brandsService, modelCreditQuote } = createService();
    brandsService.findOne.mockResolvedValue({ agentConfig: {}, id: 'brand-1' });

    const price = await service.quoteCredits(
      {
        heygenVoiceId: 'voice-1',
        photoUrl: 'https://cdn.example.com/avatar.png',
        text: 'Speech',
      },
      context,
    );

    expect(price).toEqual({
      billingMode: 'platform',
      credits: AVATAR_PRICE,
      modelKey: MODEL_KEYS.HEYGEN_AVATAR,
    });
    // "Speech" is six characters, a one-second estimate.
    expect(modelCreditQuote.quoteSnapshotByKey).toHaveBeenCalledWith(
      MODEL_KEYS.HEYGEN_AVATAR,
      { duration: 1 },
    );
  });

  it('quotes Studio a photo animation per second with its estimated clip length, holding nothing', async () => {
    const h = createService();
    h.brandsService.findOne.mockResolvedValue({
      agentConfig: {},
      id: 'brand-1',
    });

    await expect(
      h.service.quote(
        {
          heygenVoiceId: 'voice-1',
          photoUrl: 'https://cdn.example.com/avatar.png',
          text: 'Speech',
        },
        context,
      ),
    ).resolves.toEqual({
      billingMode: 'platform',
      credits: AVATAR_PRICE,
      // "Speech" is six characters, a one-second estimate.
      estimatedSeconds: 1,
      modelKey: MODEL_KEYS.HEYGEN_AVATAR,
    });
    expect(h.creditsUtilsService.reserveCredits).not.toHaveBeenCalled();
    expect(h.sharedService.createMediaDocumentsInternal).not.toHaveBeenCalled();
    expect(h.heygenService.generatePhotoAvatarVideo).not.toHaveBeenCalled();
  });

  it('quotes Studio zero platform credits for a HeyGen BYOK render', async () => {
    const h = createService();
    h.brandsService.findOne.mockResolvedValue({
      agentConfig: {},
      id: 'brand-1',
    });
    h.byokService.resolveApiKey.mockResolvedValue({ apiKey: 'org-key' });

    await expect(
      h.service.quote(
        {
          heygenVoiceId: 'voice-1',
          photoUrl: 'https://cdn.example.com/avatar.png',
          text: 'Speech',
        },
        context,
      ),
    ).resolves.toMatchObject({
      billingMode: 'byok',
      credits: 0,
      modelKey: MODEL_KEYS.HEYGEN_AVATAR,
    });
    expect(h.creditsUtilsService.reserveCredits).not.toHaveBeenCalled();
  });

  it('pins both provider keys before reservation, even when org keys change during admission', async () => {
    const {
      service,
      brandsService,
      byokService,
      elevenlabsService,
      heygenService,
    } = createService();
    brandsService.findOne.mockResolvedValue({ agentConfig: {}, id: 'brand-1' });
    byokService.resolveApiKey.mockImplementation(
      async (_org: string, provider: ByokProvider) => ({
        apiKey: `pinned-${provider}`,
      }),
    );
    const reserve = vi.fn(async () => {
      byokService.resolveApiKey.mockResolvedValue(null);
    });
    await service.generateAvatarVideo(
      {
        text: 'Speech',
        elevenlabsVoiceId: 'voice-1',
        photoUrl: 'https://cdn.example.com/avatar.png',
      },
      context,
      undefined,
      {
        groupId: 'run-1',
        groupIndex: 0,
        isByokBypass: true,
        settleCreditsExternally: true,
      },
      reserve,
    );
    expect(reserve).toHaveBeenCalledWith({
      billingMode: 'byok',
      credits: 0,
      modelKey: MODEL_KEYS.HEYGEN_AVATAR,
    });
    expect(elevenlabsService.generateAndUploadAudio.mock.calls[0][5]).toBe(
      `pinned-${ByokProvider.ELEVENLABS}`,
    );
    expect(heygenService.generatePhotoAvatarVideo.mock.calls[0][5]).toBe(
      `pinned-${ByokProvider.HEYGEN}`,
    );
    expect(byokService.resolveApiKey).toHaveBeenCalledTimes(2);
    expect(reserve.mock.invocationCallOrder[0]).toBeLessThan(
      elevenlabsService.generateAndUploadAudio.mock.invocationCallOrder[0],
    );
  });

  it('validates accepted funding before either speech or video runs', async () => {
    const {
      service,
      brandsService,
      byokService,
      elevenlabsService,
      heygenService,
    } = createService();
    brandsService.findOne.mockResolvedValue({ agentConfig: {}, id: 'brand-1' });
    byokService.resolveApiKey.mockImplementation(
      async (_organizationId: string, provider: ByokProvider) =>
        provider === ByokProvider.ELEVENLABS
          ? { apiKey: 'elevenlabs-byok-key' }
          : null,
    );
    const reserve = vi.fn(async () => {
      throw new HttpException('Funding changed', HttpStatus.CONFLICT);
    });
    await expect(
      service.generateAvatarVideo(
        {
          text: 'Speech',
          elevenlabsVoiceId: 'voice-1',
          photoUrl: 'https://cdn.example.com/avatar.png',
        },
        context,
        undefined,
        {
          groupId: 'run-1',
          groupIndex: 0,
          isByokBypass: true,
          settleCreditsExternally: true,
        },
        reserve,
      ),
    ).rejects.toThrow('Funding changed');
    expect(reserve).toHaveBeenCalledWith({
      billingMode: 'platform',
      credits: AVATAR_PRICE,
      durationQuote: expect.objectContaining({ estimatedSeconds: 1 }),
      modelKey: MODEL_KEYS.HEYGEN_AVATAR,
    });
    expect(elevenlabsService.generateAndUploadAudio).not.toHaveBeenCalled();
    expect(heygenService.generatePhotoAvatarVideo).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    'charges platform credits only without HeyGen BYOK (BYOK: %s)',
    async (isByok) => {
      const {
        service,
        brandsService,
        byokService,
        creditsUtilsService,
        heygenService,
      } = createService();
      brandsService.findOne.mockResolvedValue({
        agentConfig: {},
        id: 'brand-1',
      });
      byokService.resolveApiKey.mockResolvedValue(
        isByok ? { apiKey: 'byok-test-key' } : null,
      );
      await service.generateAvatarVideo(
        {
          photoUrl: 'https://cdn.example.com/avatar.png',
          heygenVoiceId: 'voice-1',
          text: 'Founder update',
        },
        context,
      );
      expect(heygenService.generatePhotoAvatarVideo).toHaveBeenCalledWith(
        'avatar-ingredient-1',
        expect.any(String),
        expect.any(Object),
        context.organizationId,
        context.userId,
        isByok ? 'byok-test-key' : 'platform-key',
        '9:16',
        'avatar_iv',
        undefined,
        undefined,
        undefined,
      );
      expect(creditsUtilsService.bindReservationOutput).toHaveBeenCalledTimes(
        isByok ? 0 : 1,
      );
    },
  );

  it('refuses an ElevenLabs voice when the organization has no ElevenLabs key', async () => {
    const { service, brandsService, byokService, creditsUtilsService } =
      createService();
    brandsService.findOne.mockResolvedValue({ agentConfig: {}, id: 'brand-1' });
    byokService.resolveApiKey.mockImplementation(
      async (_organizationId: string, provider: ByokProvider) =>
        provider === ByokProvider.HEYGEN
          ? { apiKey: `${provider}-byok-test-key` }
          : null,
    );

    await expect(
      service.generateAvatarVideo(
        {
          elevenlabsVoiceId: 'voice-1',
          photoUrl: 'https://cdn.example.com/avatar.png',
          text: 'Founder update',
        },
        context,
      ),
    ).rejects.toThrow('Connect your ElevenLabs account');
    expect(creditsUtilsService.bindReservationOutput).not.toHaveBeenCalled();
  });

  describe('on a CDN that requires signed links', () => {
    const { privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
      publicKeyEncoding: { format: 'pem', type: 'spki' },
    });
    const signedCdn: MediaUrlConfig = {
      cdnUrl: 'https://cdn.example.com',
      signing: { keyPairId: 'KEYPAIR', privateKey, ttlSeconds: 900 },
    };

    const submittedAudioUrl = async (
      params: Partial<AvatarVideoGenerationParams>,
    ) => {
      const h = createService(signedCdn);
      h.byokService.resolveApiKey.mockImplementation(
        async (_organizationId: string, provider: ByokProvider) =>
          [ByokProvider.HEYGEN, ByokProvider.ELEVENLABS].includes(provider)
            ? { apiKey: 'byok-test-key' }
            : null,
      );
      h.managedInferenceRuntimeService.generateManagedVoiceForOrg.mockResolvedValue(
        { jobId: 'voice-job-1' },
      );
      h.managedInferenceRuntimeService.pollManagedJobForOrg.mockResolvedValue({
        audioUrl: 'https://cdn.example.com/fleet.mp3',
      });
      h.brandsService.findOne.mockResolvedValue({
        agentConfig: {},
        id: 'brand-1',
      });
      h.voicesService.findOne.mockResolvedValue({
        externalVoiceId: null,
        id: 'voice-fleet-1',
        isCloned: true,
        organizationId: context.organizationId,
        sampleAudioUrl: 'https://cdn.example.com/reference.wav',
        voiceProvider: VoiceProvider.GENFEED_AI,
      });
      await h.service.generateAvatarVideo(
        {
          photoUrl: 'https://cdn.example.com/avatar.png',
          text: 'Speech',
          ...params,
        },
        context,
      );
      return new URL(
        h.heygenService.generatePhotoAvatarVideo.mock.calls[0][2].audioUrl,
      );
    };

    it.each([
      ['a cloned voice', { elevenlabsVoiceId: 'voice-1' }, '/speech.mp3'],
      [
        'a saved Genfeed voice',
        { clonedVoiceId: 'voice-fleet-1' },
        '/fleet.mp3',
      ],
    ])('signs the narration generated from %s', async (_, params, pathname) => {
      const url = await submittedAudioUrl(params);

      expect(url.pathname).toBe(pathname);
      expect(url.searchParams.get('Key-Pair-Id')).toBe('KEYPAIR');
      expect(url.searchParams.get('Signature')).toBeTruthy();
    });

    it('does not sign a link the caller supplied', async () => {
      const audioUrl = 'https://cdn.example.com/ingredients/musics/other-org';

      expect((await submittedAudioUrl({ audioUrl })).href).toBe(audioUrl);
    });
  });

  it('with HeyGen BYOK, holds nothing for speech from a saved Genfeed voice', async () => {
    const {
      brandsService,
      byokService,
      creditsUtilsService,
      managedInferenceRuntimeService,
      service,
      voicesService,
    } = createService();
    brandsService.findOne.mockResolvedValue({
      agentConfig: {},
      id: 'brand-1',
    });
    voicesService.findOne.mockResolvedValue({
      externalVoiceId: null,
      id: 'voice-fleet-1',
      isCloned: true,
      organizationId: context.organizationId,
      voiceProvider: VoiceProvider.GENFEED_AI,
      sampleAudioUrl: 'https://cdn.example.com/reference.wav',
    });
    byokService.resolveApiKey.mockImplementation(
      async (_organizationId: string, provider: ByokProvider) =>
        provider === ByokProvider.HEYGEN
          ? { apiKey: 'heygen-byok-test-key' }
          : null,
    );
    managedInferenceRuntimeService.generateManagedVoiceForOrg.mockResolvedValue(
      {
        jobId: 'voice-job-1',
      },
    );
    managedInferenceRuntimeService.pollManagedJobForOrg.mockResolvedValue({
      audioUrl: 'https://cdn.example.com/fleet.mp3',
    });

    await service.generateAvatarVideo(
      {
        clonedVoiceId: 'voice-fleet-1',
        photoIngredientId: 'avatar-1',
        text: 'Create the founder update',
      },
      context,
    );

    expect(
      managedInferenceRuntimeService.generateManagedVoiceForOrg,
    ).toHaveBeenCalledOnce();
    expect(creditsUtilsService.reserveCredits).not.toHaveBeenCalled();
    expect(creditsUtilsService.bindReservationOutput).not.toHaveBeenCalled();
  });

  describe('audio-driven admission (#6932)', () => {
    it('accepts photo plus audio with no script and holds the measured audio', async () => {
      const h = createService();
      h.brandsService.findOne.mockResolvedValue({
        agentConfig: {},
        id: 'brand-1',
      });

      h.ingredientsService.findOne.mockResolvedValue({
        category: IngredientCategory.AUDIO,
        cdnUrl: 'https://cdn.example.com/voice.mp3',
        id: 'narration-1',
        status: IngredientStatus.UPLOADED,
      });
      h.videosService.prisma.ingredient.findFirst.mockResolvedValue({
        metadata: { duration: null },
      });
      await h.service.generateAvatarVideo(
        {
          audioIngredientId: 'narration-1',
          photoUrl: 'https://cdn.example.com/avatar.png',
          text: '',
        },
        context,
      );

      expect(h.filesClient.probeMediaFromUrl).toHaveBeenCalledWith(
        'https://cdn.example.com/voice.mp3',
        'audio',
      );
      expect(h.modelCreditQuote.quoteSnapshotByKey).toHaveBeenCalledWith(
        MODEL_KEYS.HEYGEN_AVATAR,
        { duration: 4 },
      );
      expect(h.heygenService.generatePhotoAvatarVideo).toHaveBeenCalledWith(
        'avatar-ingredient-1',
        expect.any(String),
        { audioUrl: 'https://cdn.example.com/voice.mp3' },
        context.organizationId,
        context.userId,
        'platform-key',
        '9:16',
        'avatar_iv',
        undefined,
        undefined,
        undefined,
      );
      expect(h.creditsUtilsService.bindReservationOutput).toHaveBeenCalledTimes(
        1,
      );
    });

    it('holds a short script over a long saved narration at the narration length', async () => {
      const h = createService();
      h.brandsService.findOne.mockResolvedValue({
        agentConfig: {},
        id: 'brand-1',
      });
      h.ingredientsService.findOne.mockResolvedValue({
        category: IngredientCategory.AUDIO,
        cdnUrl: 'https://cdn.example.com/narration.mp3',
        id: 'narration-1',
        status: IngredientStatus.GENERATED,
      });
      h.videosService.prisma.ingredient.findFirst.mockResolvedValue({
        metadata: { duration: 300 },
      });

      await h.service.generateAvatarVideo(
        {
          audioIngredientId: 'narration-1',
          photoUrl: 'https://cdn.example.com/avatar.png',
          text: 'hi',
        },
        context,
      );

      expect(h.modelCreditQuote.quoteSnapshotByKey).toHaveBeenCalledWith(
        MODEL_KEYS.HEYGEN_AVATAR,
        { duration: 300 },
      );
      expect(h.filesClient.probeMediaFromUrl).not.toHaveBeenCalled();
    });

    it('refuses a platform render whose audio cannot be measured before any output', async () => {
      const h = createService();
      h.brandsService.findOne.mockResolvedValue({
        agentConfig: {},
        id: 'brand-1',
      });
      h.ingredientsService.findOne.mockResolvedValue({
        category: IngredientCategory.AUDIO,
        cdnUrl: 'https://cdn.example.com/voice.mp3',
        id: 'narration-1',
        status: IngredientStatus.UPLOADED,
      });
      h.videosService.prisma.ingredient.findFirst.mockResolvedValue({
        metadata: { duration: null },
      });
      h.filesClient.probeMediaFromUrl.mockResolvedValue({
        durationSeconds: null,
      });

      await expect(
        h.service.generateAvatarVideo(
          {
            audioIngredientId: 'narration-1',
            photoUrl: 'https://cdn.example.com/avatar.png',
            text: 'A script that must not size this hold',
          },
          context,
        ),
      ).rejects.toThrow('could not be measured');
      expect(h.modelCreditQuote.quoteSnapshotByKey).not.toHaveBeenCalled();
      expect(h.creditsUtilsService.reserveCredits).not.toHaveBeenCalled();
      expect(
        h.sharedService.createMediaDocumentsInternal,
      ).not.toHaveBeenCalled();
    });
  });

  it('with HeyGen BYOK, speaks ElevenLabs on the own key and holds nothing for speech', async () => {
    const h = createService();
    h.brandsService.findOne.mockResolvedValue({
      agentConfig: {},
      id: 'brand-1',
    });
    h.byokService.resolveApiKey.mockImplementation(
      async (_organizationId: string, provider: ByokProvider) =>
        provider === ByokProvider.HEYGEN
          ? { apiKey: 'heygen-byok-key' }
          : { apiKey: 'elevenlabs-byok-key' },
    );

    await h.service.generateAvatarVideo(
      {
        elevenlabsVoiceId: 'voice-1',
        photoUrl: 'https://cdn.example.com/avatar.png',
        text: 'Founder update',
      },
      context,
    );

    expect(h.modelCreditQuote.quoteSnapshotByKey).not.toHaveBeenCalled();
    expect(h.creditsUtilsService.reserveCredits).not.toHaveBeenCalled();
    expect(h.elevenlabsService.generateAndUploadAudio).toHaveBeenCalledWith(
      'voice-1',
      'Founder update',
      expect.any(String),
      context.organizationId,
      context.userId,
      'elevenlabs-byok-key',
    );
    expect(h.heygenService.generatePhotoAvatarVideo).toHaveBeenCalledWith(
      'avatar-ingredient-1',
      expect.any(String),
      expect.any(Object),
      context.organizationId,
      context.userId,
      'heygen-byok-key',
      '9:16',
      'avatar_iv',
      undefined,
      undefined,
      undefined,
    );
  });

  it('publishes initial progress on the ingredient video path for its user', async () => {
    const { service, brandsService, websocketService } = createService();
    brandsService.findOne.mockResolvedValue({ agentConfig: {}, id: 'brand-1' });
    await service.generateAvatarVideo(
      {
        photoUrl: 'https://cdn.example.com/avatar.png',
        heygenVoiceId: 'voice-1',
        text: 'Create the founder update',
      },
      context,
    );
    expect(websocketService.publishVideoProgress).toHaveBeenCalledWith(
      WebSocketPaths.video('avatar-ingredient-1'),
      0,
      context.userId,
      `user:${context.userId}`,
    );
    expect(websocketService.publishFileProcessing).not.toHaveBeenCalled();
  });

  it('records an avatar failure with the payload shape the failure handler parses', async () => {
    const { brandsService, failedGenerationService, heygenService, service } =
      createService();
    brandsService.findOne.mockResolvedValue({ agentConfig: {}, id: 'brand-1' });
    heygenService.generatePhotoAvatarVideo.mockRejectedValue(
      new HeyGenSubmissionRejectedError(),
    );

    await expect(
      service.generateAvatarVideo(
        {
          photoUrl: 'https://cdn.example.com/avatar.png',
          heygenVoiceId: 'voice-1',
          text: 'Create the founder update',
        },
        context,
      ),
    ).rejects.toBeInstanceOf(HttpException);

    // A bare id here throws in the handler's JSON.parse, which orphans the
    // VIDEO_PROCESSING row and creates a duplicate activity with no entity.
    const [, , , , , , activityMetadata] =
      failedGenerationService.handleFailedVideoGeneration.mock.calls[0];
    expect(JSON.parse((activityMetadata as { value: string }).value)).toEqual({
      error: 'HeyGen rejected the submission due to insufficient credit.',
      ingredientId: 'avatar-ingredient-1',
    });
  });

  it('links the placeholder before Fleet voice synthesis and HeyGen dispatch', async () => {
    const {
      brandsService,
      managedInferenceRuntimeService,
      heygenService,
      metadataService,
      service,
      sharedService,
      voicesService,
    } = createService();
    const order: string[] = [];
    brandsService.findOne.mockResolvedValue({
      agentConfig: {},
      id: 'brand-1',
    });
    voicesService.findOne.mockResolvedValue({
      externalVoiceId: null,
      id: 'voice-fleet-1',
      isCloned: true,
      organizationId: context.organizationId,
      voiceProvider: VoiceProvider.GENFEED_AI,
      sampleAudioUrl: 'https://cdn.example.com/reference.wav',
    });
    sharedService.createMediaDocumentsInternal.mockImplementation(async () => {
      order.push('placeholder');
      return {
        ingredientData: { id: 'avatar-ingredient-1' },
        metadataData: { id: 'avatar-metadata-1' },
      };
    });
    metadataService.patch.mockImplementation(async (_id, entity) => {
      if ((entity as { externalProvider?: string }).externalProvider) {
        order.push('provider-marked');
      }
    });
    managedInferenceRuntimeService.generateManagedVoiceForOrg.mockImplementation(
      async () => {
        order.push('fleet');
        return { jobId: 'voice-job-1' };
      },
    );
    managedInferenceRuntimeService.pollManagedJobForOrg.mockImplementation(
      async () => {
        order.push('fleet-poll');
        return { audioUrl: 'https://cdn.example.com/fleet.mp3' };
      },
    );
    heygenService.generatePhotoAvatarVideo.mockImplementation(async () => {
      order.push('heygen');
      return 'heygen-job-1';
    });

    await service.generateAvatarVideo(
      {
        clonedVoiceId: 'voice-fleet-1',
        photoIngredientId: 'avatar-1',
        text: 'Create the founder update',
      },
      context,
      async (ingredientId) => {
        order.push(`linked:${ingredientId}`);
      },
    );

    expect(order).toEqual([
      'placeholder',
      'linked:avatar-ingredient-1',
      'provider-marked',
      'fleet',
      'fleet-poll',
      'heygen',
    ]);
  });

  it('links the placeholder before ElevenLabs synthesis and HeyGen dispatch', async () => {
    const {
      brandsService,
      elevenlabsService,
      heygenService,
      service,
      sharedService,
      voicesService,
    } = createService();
    const order: string[] = [];
    brandsService.findOne.mockResolvedValue({
      agentConfig: {},
      id: 'brand-1',
    });
    voicesService.findOne.mockResolvedValue({
      externalVoiceId: 'elevenlabs-voice-1',
      id: 'voice-elevenlabs-1',
      isCloned: false,
      organizationId: context.organizationId,
      voiceProvider: VoiceProvider.ELEVENLABS,
      sampleAudioUrl: null,
    });
    sharedService.createMediaDocumentsInternal.mockImplementation(async () => {
      order.push('placeholder');
      return {
        ingredientData: { id: 'avatar-ingredient-1' },
        metadataData: { id: 'avatar-metadata-1' },
      };
    });
    elevenlabsService.generateAndUploadAudio.mockImplementation(async () => {
      order.push('elevenlabs');
      return {
        audioUrl: 'https://cdn.example.com/speech.mp3',
        duration: 4,
      };
    });
    heygenService.generatePhotoAvatarVideo.mockImplementation(async () => {
      order.push('heygen');
      return 'heygen-job-1';
    });

    await service.generateAvatarVideo(
      {
        clonedVoiceId: 'voice-elevenlabs-1',
        photoIngredientId: 'avatar-1',
        text: 'Create the founder update',
      },
      context,
      async (ingredientId) => {
        order.push(`linked:${ingredientId}`);
      },
    );

    expect(order).toEqual([
      'placeholder',
      'linked:avatar-ingredient-1',
      'elevenlabs',
      'heygen',
    ]);
  });

  it('prefers brand identity defaults before organization defaults', async () => {
    const { orgSettingsService, service } = createService();
    const resolveSavedVoiceRef = vi
      .spyOn(
        service as unknown as SavedVoiceRefResolver,
        'resolveSavedVoiceRef',
      )
      .mockResolvedValue({
        elevenlabsVoiceId: 'brand-elevenlabs-voice',
      });

    orgSettingsService.findOne.mockResolvedValue({
      defaultAvatarPhotoUrl: 'https://cdn.example.com/org-avatar.png',
      defaultVoiceRef: {
        externalVoiceId: 'org-elevenlabs-voice',
        provider: VoiceProvider.ELEVENLABS,
        source: 'catalog',
      },
    });

    const resolved = await resolveIdentityInputs(
      service,
      {
        text: 'Write the launch announcement',
        useIdentity: true,
      },
      {
        agentConfig: {
          defaultAvatarPhotoUrl: 'https://cdn.example.com/brand-avatar.png',
          defaultVoiceRef: {
            externalVoiceId: 'brand-elevenlabs-voice',
            provider: VoiceProvider.ELEVENLABS,
            source: 'catalog',
          },
        },
      } as unknown as BrandDocument,
    );

    expect(resolved.photoUrl).toBe('https://cdn.example.com/brand-avatar.png');
    expect(resolved.elevenlabsVoiceId).toBe('brand-elevenlabs-voice');
    expect(resolveSavedVoiceRef).toHaveBeenCalledTimes(1);
    expect(resolveSavedVoiceRef).toHaveBeenCalledWith(
      expect.objectContaining({
        externalVoiceId: 'brand-elevenlabs-voice',
      }),
      context.organizationId,
      'Write the launch announcement',
    );
  });

  it('falls back to organization identity defaults when the brand has none', async () => {
    const { orgSettingsService, service } = createService();
    const resolveSavedVoiceRef = vi
      .spyOn(
        service as unknown as SavedVoiceRefResolver,
        'resolveSavedVoiceRef',
      )
      .mockResolvedValue({
        heygenVoiceId: 'org-heygen-voice',
      });

    orgSettingsService.findOne.mockResolvedValue({
      defaultAvatarPhotoUrl: 'https://cdn.example.com/org-avatar.png',
      defaultVoiceRef: {
        externalVoiceId: 'org-heygen-voice',
        provider: VoiceProvider.HEYGEN,
        source: 'catalog',
      },
    });

    const resolved = await resolveIdentityInputs(
      service,
      {
        text: 'Create the founder update',
        useIdentity: true,
      },
      {
        agentConfig: {},
      } as unknown as BrandDocument,
    );

    expect(resolved.photoUrl).toBe('https://cdn.example.com/org-avatar.png');
    expect(resolved.heygenVoiceId).toBe('org-heygen-voice');
    expect(resolveSavedVoiceRef).toHaveBeenCalledWith(
      expect.objectContaining({
        externalVoiceId: 'org-heygen-voice',
      }),
      context.organizationId,
      'Create the founder update',
    );
  });

  it('preserves an authorized explicit photo ingredient without enabling defaults', async () => {
    const { service } = createService();

    const resolved = await resolveIdentityInputs(
      service,
      {
        photoIngredientId: 'brand-avatar-1',
        text: 'Create the founder update',
      },
      { agentConfig: {} } as unknown as BrandDocument,
    );

    expect(resolved.photoIngredientId).toBe('brand-avatar-1');
  });

  it('resolves an explicit catalog voice Ingredient even when it is not cloned', async () => {
    const { service, voicesService } = createService();
    voicesService.findOne.mockResolvedValue({
      externalVoiceId: 'catalog-elevenlabs-voice',
      id: 'voice-catalog-1',
      isCloned: false,
      organizationId: context.organizationId,
      voiceProvider: VoiceProvider.ELEVENLABS,
      sampleAudioUrl: null,
    });

    const resolved = await resolveIdentityInputs(
      service,
      {
        clonedVoiceId: 'voice-catalog-1',
        text: 'Create the founder update',
      },
      { agentConfig: {} } as unknown as BrandDocument,
    );

    expect(voicesService.findOne).toHaveBeenCalledWith({
      id: 'voice-catalog-1',
      isDeleted: false,
      organizationId: context.organizationId,
    });
    expect(resolved.elevenlabsVoiceId).toBe('catalog-elevenlabs-voice');
  });

  it('uses the requested voice provider when the saved voice has none', async () => {
    const { service, voicesService } = createService();
    voicesService.findOne.mockResolvedValue({
      externalVoiceId: 'imported-voice',
      id: 'voice-imported-1',
      organizationId: context.organizationId,
      sampleAudioUrl: null,
      voiceProvider: null,
    });

    const resolved = await resolveIdentityInputs(
      service,
      {
        clonedVoiceId: 'voice-imported-1',
        text: 'Create the founder update',
        voiceProvider: VoiceProvider.ELEVENLABS,
      },
      { agentConfig: {} } as unknown as BrandDocument,
    );

    expect(resolved.elevenlabsVoiceId).toBe('imported-voice');
  });

  it('admits an authorized provider-backed saved voice', async () => {
    const {
      brandsService,
      elevenlabsService,
      heygenService,
      service,
      voicesService,
    } = createService();
    brandsService.findOne.mockResolvedValue({
      agentConfig: {},
      id: 'brand-1',
    });
    voicesService.findOne.mockResolvedValue({
      externalVoiceId: 'elevenlabs-voice-1',
      id: 'voice-elevenlabs-1',
      isCloned: false,
      organizationId: context.organizationId,
      voiceProvider: VoiceProvider.ELEVENLABS,
      sampleAudioUrl: null,
    });

    const result = await service.generateAvatarVideo(
      {
        clonedVoiceId: 'voice-elevenlabs-1',
        photoIngredientId: 'avatar-1',
        text: 'Create the founder update',
      },
      context,
    );

    expect(result).toEqual({
      externalId: 'heygen-job-1',
      ingredientId: 'avatar-ingredient-1',
      status: 'processing',
    });
    expect(elevenlabsService.generateAndUploadAudio).toHaveBeenCalledWith(
      'elevenlabs-voice-1',
      'Create the founder update',
      expect.any(String),
      context.organizationId,
      context.userId,
      'default-elevenlabs-key',
    );
    expect(heygenService.generatePhotoAvatarVideo).toHaveBeenCalled();
  });

  it('admits an authorized sample-backed saved voice', async () => {
    const {
      brandsService,
      managedInferenceRuntimeService,
      heygenService,
      service,
      voicesService,
    } = createService();
    brandsService.findOne.mockResolvedValue({
      agentConfig: {},
      id: 'brand-1',
    });
    voicesService.findOne.mockResolvedValue({
      externalVoiceId: null,
      id: 'voice-fleet-1',
      isCloned: true,
      organizationId: context.organizationId,
      voiceProvider: VoiceProvider.GENFEED_AI,
      sampleAudioUrl: 'https://cdn.example.com/reference.wav',
    });

    const result = await service.generateAvatarVideo(
      {
        clonedVoiceId: 'voice-fleet-1',
        photoIngredientId: 'avatar-1',
        text: 'Create the founder update',
      },
      context,
    );

    expect(result.status).toBe('processing');
    expect(
      managedInferenceRuntimeService.generateManagedVoiceForOrg,
    ).toHaveBeenCalledWith({
      organizationId: context.organizationId,
      referenceAudio: 'https://cdn.example.com/reference.wav',
      text: 'Create the founder update',
    });
    expect(heygenService.generatePhotoAvatarVideo).toHaveBeenCalled();
  });

  it('rejects an explicit clone-only saved voice before placeholder, credit, or provider work', async () => {
    const {
      brandsService,
      creditsUtilsService,
      elevenlabsService,
      failedGenerationService,
      managedInferenceRuntimeService,
      heygenService,
      service,
      sharedService,
      voicesService,
    } = createService();
    brandsService.findOne.mockResolvedValue({
      agentConfig: {},
      id: 'brand-1',
    });
    voicesService.findOne.mockResolvedValue({
      externalVoiceId: null,
      id: 'voice-clone-only',
      isCloned: true,
      organizationId: context.organizationId,
      voiceProvider: VoiceProvider.GENFEED_AI,
      sampleAudioUrl: null,
    });

    try {
      await service.generateAvatarVideo(
        {
          clonedVoiceId: 'voice-clone-only',
          photoIngredientId: 'avatar-1',
          text: 'Create the founder update',
        },
        context,
        async () => undefined,
        {
          groupId: 'run-1',
          groupIndex: 0,
          settleCreditsExternally: true,
        },
        async () => undefined,
      );
      expect.unreachable('clone-only explicit voices must be rejected');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(HttpStatus.BAD_REQUEST);
      expect((error as HttpException).getResponse()).toMatchObject({
        detail: 'The selected voice must be a usable saved brand voice.',
        title: 'Validation failed',
      });
      expect(
        JSON.stringify((error as HttpException).getResponse()),
      ).not.toContain('voice-clone-only');
    }

    expect(sharedService.createMediaDocumentsInternal).not.toHaveBeenCalled();
    expect(
      creditsUtilsService.checkOrganizationCreditsAvailable,
    ).not.toHaveBeenCalled();
    expect(creditsUtilsService.reserveCredits).not.toHaveBeenCalled();
    expect(elevenlabsService.generateAndUploadAudio).not.toHaveBeenCalled();
    expect(
      managedInferenceRuntimeService.generateManagedVoiceForOrg,
    ).not.toHaveBeenCalled();
    expect(heygenService.generatePhotoAvatarVideo).not.toHaveBeenCalled();
    expect(
      failedGenerationService.handleFailedVideoGeneration,
    ).not.toHaveBeenCalled();
  });

  it('fails closed for a foreign explicit saved voice without disclosing existence', async () => {
    const {
      brandsService,
      creditsUtilsService,
      heygenService,
      service,
      sharedService,
      voicesService,
    } = createService();
    brandsService.findOne.mockResolvedValue({
      agentConfig: {},
      id: 'brand-1',
    });
    voicesService.findOne.mockResolvedValue(null);

    try {
      await service.generateAvatarVideo(
        {
          clonedVoiceId: 'voice-foreign-1',
          photoIngredientId: 'avatar-1',
          text: 'Create the founder update',
        },
        context,
      );
      expect.unreachable('foreign explicit voices must be rejected');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getResponse()).toMatchObject({
        detail: 'The selected voice must be a usable saved brand voice.',
        title: 'Validation failed',
      });
      expect(
        JSON.stringify((error as HttpException).getResponse()),
      ).not.toContain('voice-foreign-1');
    }

    expect(voicesService.findOne).toHaveBeenCalledWith({
      id: 'voice-foreign-1',
      isDeleted: false,
      organizationId: context.organizationId,
    });
    expect(sharedService.createMediaDocumentsInternal).not.toHaveBeenCalled();
    expect(creditsUtilsService.reserveCredits).not.toHaveBeenCalled();
    expect(heygenService.generatePhotoAvatarVideo).not.toHaveBeenCalled();
  });

  it('bypasses an unusable default saved voice and selects the next authorized candidate', async () => {
    const { orgSettingsService, service, voicesService } = createService();
    voicesService.findOne.mockImplementation(({ id }: { id: string }) => {
      if (id === 'voice-clone-only') {
        return Promise.resolve({
          externalVoiceId: null,
          id: 'voice-clone-only',
          isCloned: true,
          organizationId: context.organizationId,
          voiceProvider: VoiceProvider.GENFEED_AI,
          sampleAudioUrl: null,
        });
      }
      return Promise.resolve(null);
    });
    orgSettingsService.findOne.mockResolvedValue({
      defaultAvatarPhotoUrl: 'https://cdn.example.com/org-avatar.png',
      defaultVoiceRef: {
        externalVoiceId: 'org-elevenlabs-voice',
        provider: VoiceProvider.ELEVENLABS,
        source: 'catalog',
      },
    });

    const resolved = await resolveIdentityInputs(
      service,
      {
        text: 'Create the founder update',
        useIdentity: true,
      },
      {
        agentConfig: {
          defaultVoiceId: 'voice-clone-only',
        },
      } as unknown as BrandDocument,
    );

    expect(voicesService.findOne).toHaveBeenCalledWith({
      id: 'voice-clone-only',
      isDeleted: false,
      organizationId: context.organizationId,
    });
    expect(resolved.savedVoice).toBeUndefined();
    expect(resolved.elevenlabsVoiceId).toBe('org-elevenlabs-voice');
  });

  it('generates with a usable fallback after bypassing a clone-only default', async () => {
    const {
      brandsService,
      elevenlabsService,
      managedInferenceRuntimeService,
      heygenService,
      orgSettingsService,
      service,
      voicesService,
    } = createService();
    brandsService.findOne.mockResolvedValue({
      agentConfig: {
        defaultVoiceId: 'voice-clone-only',
      },
      id: 'brand-1',
    });
    voicesService.findOne.mockResolvedValue({
      externalVoiceId: null,
      id: 'voice-clone-only',
      isCloned: true,
      organizationId: context.organizationId,
      voiceProvider: VoiceProvider.GENFEED_AI,
      sampleAudioUrl: null,
    });
    orgSettingsService.findOne.mockResolvedValue({
      defaultVoiceRef: {
        externalVoiceId: 'org-elevenlabs-voice',
        provider: VoiceProvider.ELEVENLABS,
        source: 'catalog',
      },
    });

    const result = await service.generateAvatarVideo(
      {
        photoIngredientId: 'avatar-1',
        text: 'Create the founder update',
        useIdentity: true,
      },
      context,
    );

    expect(result.status).toBe('processing');
    expect(
      managedInferenceRuntimeService.generateManagedVoiceForOrg,
    ).not.toHaveBeenCalled();
    expect(elevenlabsService.generateAndUploadAudio).toHaveBeenCalledWith(
      'org-elevenlabs-voice',
      'Create the founder update',
      expect.any(String),
      context.organizationId,
      context.userId,
      'default-elevenlabs-key',
    );
    expect(heygenService.generatePhotoAvatarVideo).toHaveBeenCalled();
  });
  const savedNative = (lookId = 'brand-look') => ({
    version: 1 as const,
    source: 'heygen-look' as const,
    provider: 'heygen' as const,
    lookId,
    groupId: null,
    ownership: 'private' as const,
    label: 'My trained look',
    preview: 'https://cdn.example.com/preview.jpg',
    avatarType: 'digital_twin',
    supportedEngines: ['avatar_iv'],
    readiness: {
      usable: true,
      reason: null,
      lookStatus: 'completed',
      groupStatus: null,
      consentStatus: null,
    },
    connection: {
      provider: 'heygen' as const,
      kind: 'byok' as const,
      organizationId: context.organizationId,
      credentialVersionId: 'saved-version',
    },
  });

  it('uses the brand native look ahead of the organization look and never renders the preview', async () => {
    const h = createService();
    const ref = savedNative();
    h.brandsService.findOne.mockResolvedValue({
      id: 'brand-1',
      agentConfig: { defaultAvatarRef: ref },
    });
    h.orgSettingsService.findOne.mockResolvedValue({
      defaultAvatarRef: savedNative('organization-look'),
    });
    const connection = {
      apiKey: 'current-key',
      binding: { ...ref.connection, credentialVersionId: 'current-version' },
    };
    h.heygenService.resolveAvatarSelection.mockResolvedValue({
      avatarRef: { ...ref, connection: connection.binding },
      connection,
    });
    await h.service.generateAvatarVideo(
      { text: 'Hello', useIdentity: true, heygenVoiceId: 'voice-1' },
      context,
    );
    expect(h.heygenService.resolveAvatarSelection).toHaveBeenCalledWith(
      ref,
      context.organizationId,
    );
    expect(h.heygenService.generateNativeAvatarVideo).toHaveBeenCalledWith(
      'avatar-ingredient-1',
      expect.objectContaining({ lookId: 'brand-look' }),
      { inputText: 'Hello', voiceId: 'voice-1' },
      'current-key',
      '9:16',
      'avatar_iv',
      undefined,
      undefined,
      undefined,
    );
    expect(h.heygenService.generatePhotoAvatarVideo).not.toHaveBeenCalled();
    expect(h.videosService.prisma.ingredient.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          generationProvider: expect.objectContaining({
            connection: connection.binding,
          }),
        }),
      }),
    );
    expect(
      h.videosService.prisma.ingredient.update.mock.invocationCallOrder[0],
    ).toBeLessThan(
      h.heygenService.generateNativeAvatarVideo.mock.invocationCallOrder[0],
    );
  });

  describe('engine routing and per-second billing', () => {
    // 120 characters at 12 characters a second is a 10 s estimate.
    const script = 'a'.repeat(120);
    const platformTwin = (supportedEngines = ['avatar_iv', 'avatar_v']) => ({
      ...savedNative('twin-look'),
      ownership: 'public' as const,
      supportedEngines,
      connection: {
        provider: 'heygen' as const,
        kind: 'platform' as const,
        organizationId: context.organizationId,
      },
    });
    const admit = (
      h: ReturnType<typeof createService>,
      ref: ReturnType<typeof platformTwin>,
    ) => {
      h.brandsService.findOne.mockResolvedValue({
        id: 'brand-1',
        agentConfig: {},
      });
      const connection = {
        apiKey: 'platform-key',
        binding: { ...ref.connection, credentialVersionId: 'version-1' },
      };
      h.heygenService.resolveAvatarSelection.mockResolvedValue({
        avatarRef: { ...ref, connection: connection.binding },
        connection,
      });
    };

    it('routes Auto on quality to Avatar V and holds its per-second estimate', async () => {
      const h = createService();
      const ref = platformTwin();
      admit(h, ref);
      h.routerService.selectModel.mockResolvedValue({
        selectedModel: MODEL_KEYS.HEYGEN_AVATAR_V,
      });

      await h.service.generateAvatarVideo(
        {
          avatarRef: ref,
          heygenVoiceId: 'voice-1',
          prioritize: RouterPriority.QUALITY,
          text: script,
        },
        context,
      );

      expect(h.routerService.selectModel).toHaveBeenCalledWith(
        expect.objectContaining({
          eligibleModelKeys: [
            MODEL_KEYS.HEYGEN_AVATAR_IV,
            MODEL_KEYS.HEYGEN_AVATAR_V,
          ],
          prioritize: 'quality',
        }),
      );
      expect(h.modelCreditQuote.quoteSnapshotByKey).toHaveBeenCalledWith(
        MODEL_KEYS.HEYGEN_AVATAR_V,
        { duration: 10, selectors: { avatar_type: 'digital_twin' } },
      );
      // $0.12/s x 10 s is $1.20, sold at 3.33x: $3.996.
      expect(h.creditsUtilsService.reserveCredits).toHaveBeenCalledWith(
        expect.objectContaining({ amount: 400 }),
      );
      expect(h.creditsUtilsService.bindReservationOutput).toHaveBeenCalledWith(
        expect.objectContaining({
          amount: 400,
          metadata: expect.objectContaining({
            avatarDurationQuote: expect.objectContaining({
              estimatedSeconds: 10,
            }),
          }),
        }),
      );
      expect(h.sharedService.createMediaDocumentsInternal).toHaveBeenCalledWith(
        expect.objectContaining({ model: MODEL_KEYS.HEYGEN_AVATAR_V }),
      );
      expect(h.heygenService.generateNativeAvatarVideo).toHaveBeenCalledWith(
        'avatar-ingredient-1',
        expect.objectContaining({ lookId: 'twin-look' }),
        { inputText: script, voiceId: 'voice-1' },
        'platform-key',
        '9:16',
        'avatar_v',
        undefined,
        undefined,
        undefined,
      );
    });

    it('holds an Avatar 6 render at its 2K rate and sends 2K and motion to HeyGen', async () => {
      const h = createService();
      const ref = platformTwin(['avatar_iv', 'heygen-avatar-6']);
      admit(h, ref);
      h.routerService.selectModel.mockResolvedValue({
        selectedModel: MODEL_KEYS.HEYGEN_AVATAR_6,
      });
      const snapshot = avatar6Snapshot(
        'heygen/heygen-avatar-6',
        10,
        3.33,
        '2k',
      );
      h.modelCreditQuote.quoteSnapshotByKey.mockResolvedValue(snapshot);

      await h.service.generateAvatarVideo(
        {
          avatarRef: ref,
          heygenVoiceId: 'voice-1',
          fit: 'contain',
          motion: { expressiveness: 'less', prompt: 'Smile and nod.' },
          resolution: '2k',
          text: script,
        },
        context,
      );

      expect(h.routerService.selectModel).toHaveBeenCalledWith(
        expect.objectContaining({
          eligibleModelKeys: [MODEL_KEYS.HEYGEN_AVATAR_6],
        }),
      );
      expect(h.modelCreditQuote.quoteSnapshotByKey).toHaveBeenCalledWith(
        MODEL_KEYS.HEYGEN_AVATAR_6,
        { duration: 10, selectors: { resolution: '2k' } },
      );
      expect(h.creditsUtilsService.reserveCredits).toHaveBeenCalledWith(
        expect.objectContaining({ amount: snapshot.credits }),
      );
      expect(h.heygenService.generateNativeAvatarVideo).toHaveBeenCalledWith(
        'avatar-ingredient-1',
        expect.objectContaining({ lookId: 'twin-look' }),
        { inputText: script, voiceId: 'voice-1' },
        'platform-key',
        '9:16',
        'heygen-avatar-6',
        '2k',
        { expressiveness: 'less', prompt: 'Smile and nod.' },
        'contain',
      );
    });

    it('holds a saved narration for its measured length, not the script', async () => {
      const h = createService();
      const ref = platformTwin(['avatar_iv']);
      admit(h, ref);
      h.ingredientsService.findOne.mockResolvedValue({
        category: IngredientCategory.AUDIO,
        id: 'narration-1',
        status: IngredientStatus.GENERATED,
        cdnUrl: 'https://cdn.example.com/narration.mp3',
      });
      h.videosService.prisma.ingredient.findFirst.mockResolvedValue({
        metadata: { duration: 4.2 },
      });

      await h.service.generateAvatarVideo(
        { audioIngredientId: 'narration-1', avatarRef: ref, text: script },
        context,
      );

      expect(h.modelCreditQuote.quoteSnapshotByKey).toHaveBeenCalledWith(
        MODEL_KEYS.HEYGEN_AVATAR_IV,
        { duration: 5, selectors: { avatar_type: 'digital_twin' } },
      );
    });

    it('refuses an explicit Avatar V the look cannot render before any hold or dispatch', async () => {
      const h = createService();
      const ref = platformTwin(['avatar_iv']);
      admit(h, ref);

      await expect(
        h.service.generateAvatarVideo(
          {
            avatarRef: ref,
            heygenVoiceId: 'voice-1',
            model: MODEL_KEYS.HEYGEN_AVATAR_V,
            text: script,
          },
          context,
        ),
      ).rejects.toThrow('Avatar V');
      expect(h.creditsUtilsService.reserveCredits).not.toHaveBeenCalled();
      expect(
        h.sharedService.createMediaDocumentsInternal,
      ).not.toHaveBeenCalled();
      expect(h.heygenService.generateNativeAvatarVideo).not.toHaveBeenCalled();
    });

    it('quotes a native look by its engine for run-level callers', async () => {
      const h = createService();
      const ref = platformTwin(['avatar_iv']);
      admit(h, ref);

      await expect(
        h.service.quoteCredits(
          { avatarRef: ref, heygenVoiceId: 'voice-1', text: script },
          context,
        ),
      ).resolves.toEqual({
        billingMode: 'platform',
        // $0.0805/s digital twin x 10 s is $0.805, sold at 3.33x: $2.68065.
        credits: 269,
        modelKey: MODEL_KEYS.HEYGEN_AVATAR_IV,
      });
    });
    it('quotes Studio a native look by its engine with the estimated clip length', async () => {
      const h = createService();
      const ref = platformTwin(['avatar_iv']);
      admit(h, ref);

      await expect(
        h.service.quote(
          { avatarRef: ref, heygenVoiceId: 'voice-1', text: script },
          context,
        ),
      ).resolves.toEqual({
        billingMode: 'platform',
        // $0.0805/s digital twin x 10 s is $0.805, sold at 3.33x: $2.68065.
        credits: 269,
        estimatedSeconds: 10,
        modelKey: MODEL_KEYS.HEYGEN_AVATAR_IV,
      });
      expect(h.creditsUtilsService.reserveCredits).not.toHaveBeenCalled();
      expect(h.heygenService.generateNativeAvatarVideo).not.toHaveBeenCalled();
    });
  });

  it('rejects failed native admission before credit holds, placeholders, and dispatch', async () => {
    const h = createService();
    h.brandsService.findOne.mockResolvedValue({
      id: 'brand-1',
      agentConfig: {},
    });
    h.heygenService.resolveAvatarSelection.mockRejectedValue(
      new HttpException('Consent is pending', HttpStatus.BAD_REQUEST),
    );
    await expect(
      h.service.generateAvatarVideo(
        { text: 'Hello', avatarRef: savedNative(), heygenVoiceId: 'voice-1' },
        context,
      ),
    ).rejects.toThrow('Consent is pending');
    expect(h.creditsUtilsService.reserveCredits).not.toHaveBeenCalled();
    expect(h.sharedService.createMediaDocumentsInternal).not.toHaveBeenCalled();
    expect(h.heygenService.generateNativeAvatarVideo).not.toHaveBeenCalled();
  });

  it('rejects cross-tenant narration before reserving credits', async () => {
    const h = createService();
    h.brandsService.findOne.mockResolvedValue({
      id: 'brand-1',
      agentConfig: {},
    });
    h.ingredientsService.findOne.mockResolvedValue(null);
    await expect(
      h.service.generateAvatarVideo(
        {
          text: '',
          avatarRef: savedNative(),
          audioIngredientId: 'foreign-audio',
        },
        context,
      ),
    ).rejects.toThrow('playable audio asset');
    expect(h.ingredientsService.findOne).toHaveBeenCalledWith({
      id: 'foreign-audio',
      organizationId: context.organizationId,
      isDeleted: false,
    });
    expect(h.creditsUtilsService.reserveCredits).not.toHaveBeenCalled();
  });

  it('quotes readiness without generating speech or reserving credits', async () => {
    const h = createService();
    h.brandsService.findOne.mockResolvedValue({
      id: 'brand-1',
      agentConfig: {},
    });
    h.heygenService.resolveAvatarSelection.mockRejectedValue(
      new HttpException('Training is incomplete', HttpStatus.BAD_REQUEST),
    );
    await expect(
      h.service.quoteCredits(
        { text: 'Hello', avatarRef: savedNative(), heygenVoiceId: 'voice-1' },
        context,
      ),
    ).rejects.toThrow('Training is incomplete');
    expect(h.creditsUtilsService.reserveCredits).not.toHaveBeenCalled();
    expect(h.elevenlabsService.generateAndUploadAudio).not.toHaveBeenCalled();
  });

  describe('speech kept for captions', () => {
    const generate = async (
      h: ReturnType<typeof createService>,
      speech: Record<string, string>,
    ) => {
      h.brandsService.findOne.mockResolvedValue({
        agentConfig: {},
        id: 'brand-1',
      });
      h.videosService.prisma.ingredient.findFirst.mockResolvedValue({
        providerData: { generationEntry: 'studio' },
      });
      await h.service.generateAvatarVideo(
        {
          photoUrl: 'https://cdn.example.com/avatar.png',
          text: 'Founder update',
          ...speech,
        },
        context,
      );
      return h.videosService.prisma.ingredient.update.mock.calls
        .map(([input]) => input.data.providerData)
        .find(Boolean);
    };

    it('stores the script and the ElevenLabs word times', async () => {
      const h = createService();
      h.elevenlabsService.generateAndUploadAudio.mockResolvedValue({
        audioUrl: 'https://cdn.example.com/speech.mp3',
        duration: 1,
        wordTimings: [
          { endSeconds: 0.4, startSeconds: 0 },
          { endSeconds: 1, startSeconds: 0.5 },
        ],
      });

      await expect(
        generate(h, { elevenlabsVoiceId: 'voice-1' }),
      ).resolves.toEqual({
        generationEntry: 'studio',
        speechText: 'Founder update',
        speechWordTimings: [
          [0, 0.4],
          [0.5, 1],
        ],
      });
    });

    it('keeps the word times of a narration the user approved first', async () => {
      const h = createService();
      h.ingredientsService.findOne.mockResolvedValue({
        category: IngredientCategory.VOICE,
        cdnUrl: 'https://cdn.example.com/narration.mp3',
        id: 'narration-1',
        metadata: { duration: 1 },
        providerData: {
          speechWordTimings: [
            [0, 0.4],
            [0.5, 1],
          ],
        },
        status: IngredientStatus.GENERATED,
      });

      await expect(
        generate(h, { audioIngredientId: 'narration-1' }),
      ).resolves.toEqual({
        generationEntry: 'studio',
        speechText: 'Founder update',
        speechWordTimings: [
          [0, 0.4],
          [0.5, 1],
        ],
      });
      expect(h.elevenlabsService.generateAndUploadAudio).not.toHaveBeenCalled();
    });

    it('stores only the script for a HeyGen voice', async () => {
      await expect(
        generate(createService(), { heygenVoiceId: 'voice-1' }),
      ).resolves.toEqual({
        generationEntry: 'studio',
        speechText: 'Founder update',
      });
    });
  });
});
