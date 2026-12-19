import type { PlatformSettingsService } from '@api/collections/platform-settings/services/platform-settings.service';
import {
  MediaAssessmentService,
  toPolicyMediaAssessment,
} from '@api/services/media-assessment/media-assessment.service';
import type { MediaReadinessService } from '@api/services/media-readiness/media-readiness.service';
import { captionSubjectKey } from '@api/services/media-text-decisions/media-text-decision.settings';
import type { TypedDecisionService } from '@api/services/typed-decisions/typed-decision.service';
import {
  AgentAutonomyMode,
  AgentPublishDecision,
  CredentialPlatform,
} from '@genfeedai/contracts';
import { DEFAULT_MODERATION_THRESHOLDS } from '@genfeedai/contracts/api-types/contracts';
import { evaluateAgentPublishPolicy } from '@genfeedai/contracts/api-types/contracts/agent-publish-policy.contract';
import { DEFAULT_PLATFORM_FEATURE_SETTINGS } from '@genfeedai/contracts/constants';
import { CHANNEL_VIDEO_GENERATION_SOURCE } from '@genfeedai/contracts/constants/channel-video.constant';
import type { IPlatformFeatureSettings } from '@genfeedai/contracts/interfaces';
import { asConfigService } from '@libs/config/config.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

const HASH = 'c'.repeat(64);
const NOW = new Date('2026-09-26T10:00:00.000Z');

function perceptionRow(ingredientId: string, overrides = {}) {
  return {
    assetHash: HASH,
    attempts: 0,
    audioUrl: null,
    createdAt: NOW,
    description: null,
    descriptionModel: null,
    descriptionStatus: 'failed',
    diagnostics: [],
    durationSeconds: null,
    frames: [],
    framesStatus: 'ready',
    id: `perception-${ingredientId}`,
    ingredientId,
    kind: 'image',
    ocr: [],
    ocrStatus: 'ready',
    organizationId: 'org-1',
    reusedFromId: null,
    schemaVersion: 1,
    transcript: null,
    transcriptStatus: 'unavailable',
    updatedAt: NOW,
    visionAttempts: 0,
    visionEvaluationId: null,
    ...overrides,
  };
}

function moderationRow(ingredientId: string, hate: number, mode = 'shadow') {
  const clean = {
    flaggedCategories: [],
    isFlagged: false,
    maxConfidence: hate,
    triggers: [],
  };
  return {
    assetHash: HASH,
    candidateVerdict: clean,
    createdAt: NOW,
    id: `moderation-${ingredientId}`,
    ingredientId,
    inputs: [{ frameIndex: 2, scores: { hate }, source: 'frame' }],
    mode,
    organizationId: 'org-1',
    provider: 'openai',
    reusedFromId: null,
    thresholds: DEFAULT_MODERATION_THRESHOLDS,
    updatedAt: NOW,
    verdict: clean,
  };
}

function makeHarness(options: {
  generationHarness?: unknown;
  /** Explicit ingredient rows by id, for derived-asset chains. */
  ingredientRows?: Record<
    string,
    {
      generationHarness?: unknown;
      generationSource?: string;
      parentId?: string | null;
      sourceActionId?: string;
    }
  >;
  categories?: Record<string, string>;
  textDecisions?: Record<string, unknown>[];
  config?: Record<string, unknown>;
  featureSettings?: Partial<IPlatformFeatureSettings>;
  evaluations?: Record<string, unknown>[];
  isDecisionProviderBound?: boolean;
  isSettingsResolved?: boolean;
  moderations?: Record<string, unknown>[];
  perceptions?: Record<string, unknown>[];
  readinessDiagnostics?: Record<string, unknown>[];
}) {
  const config: Record<string, unknown> = { ...options.config };
  const settings = {
    ...DEFAULT_PLATFORM_FEATURE_SETTINGS,
    mediaGateVisionMode: 'off' as const,
    moderationMode: 'live' as const,
    moderationProvider: 'openai' as const,
    ...options.featureSettings,
  };
  const platformSettingsService = {
    getFeatureSettings: vi.fn(async () => settings),
    getFeatureSettingsState: vi.fn(async () => ({
      isResolved: options.isSettingsResolved ?? true,
      settings,
    })),
  };
  const evaluatePublishReadiness = vi.fn().mockResolvedValue({
    checkedAt: NOW.toISOString(),
    diagnostics: options.readinessDiagnostics ?? [],
    isBlocked: false,
  });
  const evaluationFindMany = vi
    .fn()
    .mockResolvedValue(options.evaluations ?? []);
  const categories = options.categories ?? {};
  const isProviderBound = vi
    .fn()
    .mockResolvedValue(options.isDecisionProviderBound ?? true);
  const service = new MediaAssessmentService(
    asPrismaService({
      evaluation: { findMany: evaluationFindMany },
      ingredient: {
        findMany: vi.fn(
          async ({ where }: { where: { id: { in: string[] } } }) =>
            where.id.in.flatMap((id) => {
              const explicit = options.ingredientRows?.[id];
              if (options.ingredientRows && !explicit) return [];
              return [
                {
                  category: categories[id] ?? 'IMAGE',
                  generationHarness:
                    explicit?.generationHarness ??
                    options.generationHarness ??
                    null,
                  generationSource: explicit?.generationSource ?? null,
                  id,
                  parentId: explicit?.parentId ?? null,
                  sourceActionId: explicit?.sourceActionId ?? null,
                },
              ];
            }),
        ),
      },
      mediaModeration: {
        findMany: vi.fn().mockResolvedValue(options.moderations ?? []),
      },
      mediaPerception: {
        findMany: vi.fn().mockResolvedValue(options.perceptions ?? []),
      },
      mediaTextDecision: {
        findMany: vi.fn().mockResolvedValue(options.textDecisions ?? []),
      },
    }),
    { evaluatePublishReadiness } as unknown as MediaReadinessService,
    asConfigService({ get: (key: string) => config[key] }),
    { isProviderBound } as unknown as TypedDecisionService,
    platformSettingsService as unknown as PlatformSettingsService,
  );
  return { evaluatePublishReadiness, evaluationFindMany, service };
}

const REQUEST = {
  assetIds: ['asset-1'],
  organizationId: 'org-1',
  platforms: [CredentialPlatform.INSTAGRAM],
};

describe('MediaAssessmentService', () => {
  it.each(['IMAGE', 'VIDEO'])(
    'refuses auto-publish after %s enhancement failed, even with classifier gates off',
    async (category) => {
      const { service } = makeHarness({
        categories: { 'asset-1': category },
        generationHarness: { status: 'skipped', isEnhancementFailed: true },
        featureSettings: {
          moderationMode: 'off',
          mediaGateVisionMode: 'off',
          mediaTextGateDecisionMode: 'off',
        },
      });
      const assessment = await service.assessPublishMedia(REQUEST);
      expect(assessment.reasons).toContainEqual(
        expect.objectContaining({
          assetId: 'asset-1',
          code: 'generation:enhancement_failed',
          source: 'generation',
          message: expect.stringContaining('Brand enhancement failed'),
        }),
      );
      const policy = evaluateAgentPublishPolicy({
        autonomyMode: AgentAutonomyMode.AUTO_PUBLISH,
        brandAllowsAutoPublish: true,
        channelAllowsAutoPublish: true,
        mediaAssessment: toPolicyMediaAssessment(assessment),
      });
      expect(policy.decision).toBe(AgentPublishDecision.DENIED);
      expect(policy.reason).toContain('Brand enhancement failed');
    },
  );

  it('covers a channel copy with the assessment of its original', async () => {
    const assess = async (
      generationSource?: string,
      sourceActionId?: string,
    ) => {
      const { service } = makeHarness({
        config: { OPENAI_API_KEY: 'key' },
        ingredientRows: {
          'asset-1': { generationSource, parentId: 'original', sourceActionId },
          original: {},
        },
        moderations: [moderationRow('original', 0)],
        perceptions: [perceptionRow('original')],
      });
      const { reasons } = await service.assessPublishMedia(REQUEST);
      return reasons.map((reason) => reason.assetId);
    };

    // The copy has no assessment of its own; any other derived asset needs one.
    expect(
      await assess(
        CHANNEL_VIDEO_GENERATION_SOURCE,
        'channel-video:instagram:original',
      ),
    ).not.toContain('asset-1');
    // Naming the source alone, or another video's copy, is not enough.
    expect(await assess(CHANNEL_VIDEO_GENERATION_SOURCE)).toContain('asset-1');
    expect(
      await assess(
        CHANNEL_VIDEO_GENERATION_SOURCE,
        'channel-video:instagram:other',
      ),
    ).toContain('asset-1');
    expect(await assess()).toContain('asset-1');
  });

  it('refuses auto-publish for an asset derived from a failed-enhancement original', async () => {
    const { service } = makeHarness({
      featureSettings: { moderationMode: 'off' },
      ingredientRows: {
        'asset-1': { parentId: 'resized' },
        original: {
          generationHarness: { isEnhancementFailed: true, status: 'skipped' },
        },
        resized: { parentId: 'original' },
      },
    });
    const assessment = await service.assessPublishMedia(REQUEST);
    expect(assessment.reasons).toContainEqual(
      expect.objectContaining({
        assetId: 'asset-1',
        code: 'generation:enhancement_failed',
        message: expect.stringContaining('derived from'),
      }),
    );
  });

  it('keeps an asset derived from a successfully enhanced original publishable', async () => {
    const { service } = makeHarness({
      featureSettings: { moderationMode: 'off' },
      ingredientRows: {
        'asset-1': { parentId: 'original' },
        original: { generationHarness: { status: 'applied' } },
      },
    });
    const assessment = await service.assessPublishMedia(REQUEST);
    expect(assessment.reasons).not.toContainEqual(
      expect.objectContaining({ code: 'generation:enhancement_failed' }),
    );
  });

  it('terminates on a parent cycle without flagging', async () => {
    const { service } = makeHarness({
      featureSettings: { moderationMode: 'off' },
      ingredientRows: {
        'asset-1': { parentId: 'other' },
        other: { parentId: 'asset-1' },
      },
    });
    const assessment = await service.assessPublishMedia(REQUEST);
    expect(assessment.reasons).not.toContainEqual(
      expect.objectContaining({ code: 'generation:enhancement_failed' }),
    );
  });

  it.each([
    null,
    { status: 'applied' },
    { status: 'skipped' },
    { isEnhancementFailed: false },
  ])(
    'leaves successful, opted-out and historical generations publishable: %j',
    async (generationHarness) => {
      const { service } = makeHarness({
        generationHarness,
        featureSettings: { moderationMode: 'off' },
      });
      const assessment = await service.assessPublishMedia(REQUEST);
      expect(
        evaluateAgentPublishPolicy({
          autonomyMode: AgentAutonomyMode.AUTO_PUBLISH,
          brandAllowsAutoPublish: true,
          channelAllowsAutoPublish: true,
          mediaAssessment: toPolicyMediaAssessment(assessment),
        }).decision,
      ).toBe(AgentPublishDecision.PERMITTED);
    },
  );
  it('fails closed while the media gate switches are unresolved (#5468)', async () => {
    // Settings unreadable since boot: the stand-in switches have every gate off or in
    // shadow, which must never let an unchecked asset publish autonomously.
    const { service } = makeHarness({
      categories: { 'asset-2': 'TEXT' },
      featureSettings: {
        mediaGateVisionMode: 'off',
        mediaTextGateDecisionMode: 'off',
        moderationMode: 'shadow',
      },
      isSettingsResolved: false,
      perceptions: [perceptionRow('asset-1')],
    });

    const assessment = await service.assessPublishMedia({
      ...REQUEST,
      assetIds: ['asset-1', 'asset-2'],
    });

    expect(assessment.isBlocking).toBe(true);
    expect(assessment.reasons).toEqual([
      expect.objectContaining({
        assetId: 'asset-1',
        code: 'perception:checks_pending',
      }),
    ]);
  });

  it('is clean with every source off and settled perception', async () => {
    const { service } = makeHarness({
      featureSettings: { moderationMode: 'off' },
      perceptions: [perceptionRow('asset-1')],
    });

    await expect(service.assessPublishMedia(REQUEST)).resolves.toEqual({
      isBlocking: false,
      isPerceptionPending: false,
      reasons: [],
      warnings: [],
    });
  });

  it('blocks on readiness errors and carries warnings', async () => {
    const { service } = makeHarness({
      perceptions: [perceptionRow('asset-1')],
      readinessDiagnostics: [
        {
          assetId: 'asset-1',
          message: 'Video is 95s; Reels allow 90s.',
          property: 'duration',
          severity: 'error',
        },
        {
          assetId: 'asset-1',
          message: 'PNG may be converted.',
          property: 'container',
          severity: 'warning',
        },
      ],
    });

    const assessment = await service.assessPublishMedia(REQUEST);
    expect(assessment.isBlocking).toBe(true);
    expect(assessment.reasons).toEqual([
      expect.objectContaining({
        code: 'readiness:duration',
        source: 'readiness',
      }),
    ]);
    expect(assessment.warnings).toEqual([
      expect.objectContaining({ code: 'readiness:container' }),
    ]);
  });

  it('re-evaluates a stored shadow verdict under live settings', async () => {
    const { service } = makeHarness({
      moderations: [moderationRow('asset-1', 0.92)],
      perceptions: [perceptionRow('asset-1')],
    });

    const assessment = await service.assessPublishMedia(REQUEST);
    expect(assessment.isBlocking).toBe(true);
    expect(assessment.reasons).toEqual([
      expect.objectContaining({
        code: 'moderation:hate',
        message: 'Moderation flagged hate (92% on frame 3).',
        source: 'moderation',
      }),
    ]);
  });

  it('never blocks on moderation in shadow mode', async () => {
    const { service } = makeHarness({
      featureSettings: { moderationMode: 'shadow' },
      moderations: [moderationRow('asset-1', 0.99, 'live')],
      perceptions: [perceptionRow('asset-1')],
    });

    await expect(service.assessPublishMedia(REQUEST)).resolves.toMatchObject({
      isBlocking: false,
      reasons: [],
    });
  });

  it('blocks on vision flags only in live mode', async () => {
    const perceptions = [
      perceptionRow('asset-1', { visionEvaluationId: 'evaluation-1' }),
    ];
    const evaluations = [
      {
        data: {
          flags: {
            isFlagged: true,
            reasons: ['severe_artifacts'],
            severity: 'critical',
          },
        },
        id: 'evaluation-1',
      },
    ];

    const shadow = makeHarness({
      featureSettings: { mediaGateVisionMode: 'shadow', moderationMode: 'off' },
      evaluations,
      perceptions,
    });
    await expect(
      shadow.service.assessPublishMedia(REQUEST),
    ).resolves.toMatchObject({ isBlocking: false });
    expect(shadow.evaluationFindMany).not.toHaveBeenCalled();

    const live = makeHarness({
      featureSettings: { mediaGateVisionMode: 'live', moderationMode: 'off' },
      evaluations,
      perceptions,
    });
    const assessment = await live.service.assessPublishMedia(REQUEST);
    expect(assessment.isBlocking).toBe(true);
    expect(assessment.reasons).toEqual([
      expect.objectContaining({
        code: 'vision:severe_artifacts',
        source: 'vision',
      }),
    ]);
  });

  it('holds an asset with exhausted vision retries for review as unavailable, not still running (#5316)', async () => {
    const { service } = makeHarness({
      featureSettings: { mediaGateVisionMode: 'live', moderationMode: 'off' },
      perceptions: [perceptionRow('asset-1', { visionAttempts: 3 })],
    });

    const assessment = await service.assessPublishMedia(REQUEST);
    expect(assessment.isBlocking).toBe(true);
    expect(assessment.reasons).toEqual([
      expect.objectContaining({
        code: 'vision:unavailable',
        message:
          'Vision review could not complete after repeated attempts; this asset needs manual review.',
        source: 'vision',
      }),
    ]);
  });

  it('holds an asset with exhausted retries and a dangling evaluation link as unavailable, not still running (#5316)', async () => {
    const { service } = makeHarness({
      featureSettings: { mediaGateVisionMode: 'live', moderationMode: 'off' },
      evaluations: [],
      perceptions: [
        perceptionRow('asset-1', {
          visionAttempts: 3,
          visionEvaluationId: 'evaluation-deleted',
        }),
      ],
    });

    const assessment = await service.assessPublishMedia(REQUEST);
    expect(assessment.isBlocking).toBe(true);
    expect(assessment.reasons).toEqual([
      expect.objectContaining({
        code: 'vision:unavailable',
        message:
          'Vision review could not complete after repeated attempts; this asset needs manual review.',
        source: 'vision',
      }),
    ]);
  });

  it('never blocks on exhausted vision retries in shadow mode', async () => {
    const { service } = makeHarness({
      featureSettings: { mediaGateVisionMode: 'shadow', moderationMode: 'off' },
      perceptions: [perceptionRow('asset-1', { visionAttempts: 3 })],
    });

    await expect(service.assessPublishMedia(REQUEST)).resolves.toMatchObject({
      isBlocking: false,
      reasons: [],
    });
  });

  it('treats a dangling vision evaluation link as unchecked, never as passing (#5316)', async () => {
    const { service } = makeHarness({
      featureSettings: { mediaGateVisionMode: 'live', moderationMode: 'off' },
      evaluations: [],
      perceptions: [
        perceptionRow('asset-1', { visionEvaluationId: 'evaluation-deleted' }),
      ],
    });

    await expect(service.assessPublishMedia(REQUEST)).resolves.toMatchObject({
      isBlocking: true,
      reasons: [expect.objectContaining({ code: 'perception:checks_pending' })],
    });
  });

  it('reports pending perception without blocking', async () => {
    const { service } = makeHarness({
      featureSettings: { moderationMode: 'off' },
      perceptions: [perceptionRow('asset-1', { transcriptStatus: 'pending' })],
    });

    await expect(
      service.assessPublishMedia({
        ...REQUEST,
        assetIds: ['asset-1', 'asset-2'],
      }),
    ).resolves.toMatchObject({ isBlocking: false, isPerceptionPending: true });
  });

  it('skips readiness when no platform is given', async () => {
    const { evaluatePublishReadiness, service } = makeHarness({
      featureSettings: { moderationMode: 'off' },
      perceptions: [perceptionRow('asset-1')],
    });

    await service.assessPublishMedia({ ...REQUEST, platforms: [] });
    expect(evaluatePublishReadiness).not.toHaveBeenCalled();
  });

  it('treats live moderation without a result as checks pending, never clean', async () => {
    const { service } = makeHarness({
      config: { OPENAI_API_KEY: 'key' },
      perceptions: [perceptionRow('asset-1')],
    });

    const assessment = await service.assessPublishMedia(REQUEST);
    expect(assessment.isBlocking).toBe(true);
    expect(assessment.reasons).toEqual([
      expect.objectContaining({
        code: 'perception:checks_pending',
        source: 'perception',
      }),
    ]);
  });

  it('treats live vision without an evaluation as checks pending', async () => {
    const { service } = makeHarness({
      featureSettings: { mediaGateVisionMode: 'live', moderationMode: 'off' },
      perceptions: [perceptionRow('asset-1')],
    });

    await expect(service.assessPublishMedia(REQUEST)).resolves.toMatchObject({
      isBlocking: true,
      reasons: [expect.objectContaining({ code: 'perception:checks_pending' })],
    });
  });

  it('never gates a non-media attachment on pending checks', async () => {
    const { service } = makeHarness({
      categories: { 'asset-1': 'TEXT' },
      config: { OPENAI_API_KEY: 'key' },
      featureSettings: { mediaGateVisionMode: 'live' },
    });

    await expect(service.assessPublishMedia(REQUEST)).resolves.toMatchObject({
      isBlocking: false,
      reasons: [],
    });
  });

  it('forces review on a confident not-brand-safe transcript and warns on caption mismatch (#4882)', async () => {
    const caption = 'Sunset yoga on the beach';
    const { service } = makeHarness({
      featureSettings: {
        mediaTextGateDecisionMode: 'live',
        moderationMode: 'off',
      },
      perceptions: [
        perceptionRow('asset-1', {
          description: {
            brandElements: [],
            contentWarnings: [],
            hasPeople: true,
            hasSuspectedMinors: false,
            setting: 'studio',
            subjects: ['instructor'],
            summary: 'An instructor demonstrates a stretch indoors.',
            textOnScreen: '',
          },
          descriptionStatus: 'ready',
        }),
      ],
      textDecisions: [
        {
          assetHash: HASH,
          decisions: [
            {
              confidence: 0.95,
              name: 'isBrandSafe',
              source: 'transcript',
              value: false,
            },
            {
              confidence: 0.6,
              name: 'isOnBrand',
              source: 'transcript',
              value: false,
            },
          ],
          ingredientId: 'asset-1',
          mode: 'live',
          subjectKey: 'asset',
        },
        {
          assetHash: HASH,
          decisions: [
            {
              confidence: 0.9,
              name: 'isCaptionConsistent',
              source: 'description',
              value: false,
            },
          ],
          ingredientId: 'asset-1',
          mode: 'live',
          subjectKey: captionSubjectKey(caption),
        },
      ],
    });

    const assessment = await service.assessPublishMedia({
      ...REQUEST,
      caption,
    });

    expect(assessment.isBlocking).toBe(true);
    expect(assessment.reasons).toEqual([
      expect.objectContaining({
        code: 'text:not_brand_safe',
        message: 'The transcript was judged not brand-safe (95%).',
        source: 'transcript',
      }),
    ]);
    expect(assessment.warnings).toEqual([
      expect.objectContaining({
        code: 'text:caption_inconsistent',
        message:
          'The caption may not match the media (90%). The media shows: An instructor demonstrates a stretch indoors.',
      }),
    ]);
  });

  it('treats a live text gate without a decision as checks pending', async () => {
    const { service } = makeHarness({
      featureSettings: {
        mediaTextGateDecisionMode: 'live',
        moderationMode: 'off',
      },
      perceptions: [perceptionRow('asset-1')],
    });

    await expect(service.assessPublishMedia(REQUEST)).resolves.toMatchObject({
      isBlocking: true,
      reasons: [expect.objectContaining({ code: 'perception:checks_pending' })],
    });
  });

  it('treats a live text gate as off while no decision provider is bound', async () => {
    const { service } = makeHarness({
      featureSettings: {
        mediaTextGateDecisionMode: 'live',
        moderationMode: 'off',
      },
      isDecisionProviderBound: false,
      perceptions: [perceptionRow('asset-1')],
    });

    await expect(service.assessPublishMedia(REQUEST)).resolves.toMatchObject({
      isBlocking: false,
      reasons: [],
    });
  });

  it('keeps applying a persisted confident flag while no decision provider is bound', async () => {
    const { service } = makeHarness({
      featureSettings: {
        mediaTextGateDecisionMode: 'live',
        moderationMode: 'off',
      },
      isDecisionProviderBound: false,
      perceptions: [perceptionRow('asset-1')],
      textDecisions: [
        {
          assetHash: HASH,
          decisions: [
            {
              confidence: 0.97,
              name: 'isBrandSafe',
              source: 'transcript',
              value: false,
            },
          ],
          ingredientId: 'asset-1',
          mode: 'live',
          subjectKey: 'asset',
        },
      ],
    });

    await expect(service.assessPublishMedia(REQUEST)).resolves.toMatchObject({
      isBlocking: true,
      reasons: [expect.objectContaining({ code: 'text:not_brand_safe' })],
    });
  });

  it.each([
    ['over other bytes', { assetHash: 'f'.repeat(64) }],
    ['that no longer parses', { decisions: 'not-an-array' }],
  ])('treats an asset decision %s as undecided', async (_label, overrides) => {
    const { service } = makeHarness({
      featureSettings: {
        mediaTextGateDecisionMode: 'live',
        moderationMode: 'off',
      },
      perceptions: [perceptionRow('asset-1')],
      textDecisions: [
        {
          assetHash: HASH,
          decisions: [],
          ingredientId: 'asset-1',
          mode: 'live',
          subjectKey: 'asset',
          ...overrides,
        },
      ],
    });

    await expect(service.assessPublishMedia(REQUEST)).resolves.toMatchObject({
      isBlocking: true,
      reasons: [expect.objectContaining({ code: 'perception:checks_pending' })],
    });
  });

  it('ignores text decisions outside live mode', async () => {
    const { service } = makeHarness({
      featureSettings: {
        mediaTextGateDecisionMode: 'shadow',
        moderationMode: 'off',
      },
      perceptions: [perceptionRow('asset-1')],
      textDecisions: [
        {
          assetHash: HASH,
          decisions: [
            {
              confidence: 0.99,
              name: 'isBrandSafe',
              source: 'transcript',
              value: false,
            },
          ],
          ingredientId: 'asset-1',
          mode: 'shadow',
          subjectKey: 'asset',
        },
      ],
    });

    await expect(service.assessPublishMedia(REQUEST)).resolves.toMatchObject({
      isBlocking: false,
    });
  });
});
