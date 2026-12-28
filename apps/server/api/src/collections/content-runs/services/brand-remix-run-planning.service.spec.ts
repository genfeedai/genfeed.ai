import type { BrandRemixPersonaResolutionService } from '@api/collections/content-runs/services/brand-remix-persona-resolution.service';
import { BrandRemixRunPlanningService } from '@api/collections/content-runs/services/brand-remix-run-planning.service';
import type { ResolvedBrandContext } from '@api/collections/content-runs/services/brand-remix-runs.types';
import { BrandRemixSourceResolverService } from '@api/collections/content-runs/services/brand-remix-source-resolver.service';
import type { PersonasService } from '@api/collections/personas/services/personas.service';
import { noCharacterAdmission } from '@api/collections/personas/utils/character-admission.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { IngredientCategory, IngredientStatus } from '@genfeedai/contracts';
import {
  type BrandRemixDraft,
  BrandRemixOrganicPlatform,
} from '@genfeedai/contracts/api-types/contracts/brand-remix-run.contract';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const brandContext = {
  brand: {
    agentConfig: { strategy: { goals: ['Grow'] } },
    description: 'Operational content systems.',
    id: 'brand-1',
    label: 'Acme',
    text: 'Turn signals into campaigns.',
  },
  brandKit: { references: [] },
  contextMode: 'brand',
  defaultIdentity: {},
} as unknown as ResolvedBrandContext;

describe('BrandRemixRunPlanningService', () => {
  const prisma = asPrismaService({
    asset: { findMany: vi.fn() },
    ingredient: { findMany: vi.fn() },
  });
  const brandsService = {
    findOne: vi.fn(),
    resolveBrandKitAssets: vi.fn(),
  };
  const organizationSettingsService = { findOne: vi.fn() };
  const sourceResolver = {
    assertConnectedCredential: vi.fn(),
    resolveSource: vi.fn(),
  };
  const personas = { resolveCharacterReferences: vi.fn() };
  const personaResolution = { resolve: vi.fn() };
  let planning: BrandRemixRunPlanningService;

  beforeEach(() => {
    vi.resetAllMocks();
    personas.resolveCharacterReferences.mockResolvedValue(
      noCharacterAdmission(),
    );
    planning = new BrandRemixRunPlanningService(
      prisma,
      brandsService as never,
      organizationSettingsService as never,
      sourceResolver as unknown as BrandRemixSourceResolverService,
      personaResolution as unknown as BrandRemixPersonaResolutionService,
      personas as unknown as PersonasService,
    );
  });

  it('scopes brand context lookup to the live organization brand', async () => {
    brandsService.findOne.mockResolvedValue(brandContext.brand);
    organizationSettingsService.findOne.mockResolvedValue({
      organizationId: 'org-1',
    });
    brandsService.resolveBrandKitAssets.mockResolvedValue({ references: [] });

    await planning.resolveBrandContext('org-1', 'brand-1');

    expect(brandsService.findOne).toHaveBeenCalledWith(
      {
        id: 'brand-1',
        isActive: true,
        isDeleted: false,
        organizationId: 'org-1',
      },
      'none',
    );
    expect(brandsService.resolveBrandKitAssets).toHaveBeenCalledWith(
      'brand-1',
      'org-1',
    );
  });

  it('blocks strict fidelity when no identity or product reference is present', () => {
    const draft = {
      fidelityMode: 'strict',
      identity: {},
      intent: { objective: 'Create an original brand execution.' },
      output: { aspectRatio: '1:1', count: 1, kind: 'image' },
      references: [],
      reviewRequired: true,
      target: {
        kind: 'organic',
        platform: BrandRemixOrganicPlatform.INSTAGRAM,
      },
    } as BrandRemixDraft;

    const readiness = planning.buildReadiness(brandContext, draft);

    expect(readiness.state).toBe('blocked');
    expect(readiness.issues.map((issue) => issue.code)).toContain(
      'missing_required_reference',
    );
  });

  it('allows strict fidelity when a required reference is present', () => {
    const draft = {
      fidelityMode: 'strict',
      identity: {},
      intent: { objective: 'Create an original brand execution.' },
      output: { aspectRatio: '1:1', count: 1, kind: 'image' },
      references: [{ assetId: 'product-1', role: 'product' }],
      reviewRequired: true,
      target: {
        kind: 'organic',
        platform: BrandRemixOrganicPlatform.INSTAGRAM,
      },
    } as BrandRemixDraft;

    const readiness = planning.buildReadiness(brandContext, draft);

    expect(readiness.issues.map((issue) => issue.code)).not.toContain(
      'missing_required_reference',
    );
    expect(readiness.issues.map((issue) => issue.code)).not.toContain(
      'unsupported_fidelity',
    );
  });

  it('blocks strict fidelity when it has only a style reference', () => {
    const draft = {
      fidelityMode: 'strict',
      identity: {},
      intent: { objective: 'Create an original brand execution.' },
      output: { aspectRatio: '1:1', count: 1, kind: 'image' },
      references: [{ assetId: 'style-1', role: 'style' }],
      reviewRequired: true,
      target: {
        kind: 'organic',
        platform: BrandRemixOrganicPlatform.INSTAGRAM,
      },
    } as BrandRemixDraft;

    const readiness = planning.buildReadiness(brandContext, draft);

    expect(readiness.state).toBe('blocked');
    expect(readiness.issues.map((issue) => issue.code)).toContain(
      'missing_required_reference',
    );
  });

  it('defaults to style then product references and leaves the face opt-in', () => {
    const draft = planning.defaultDraft(
      {
        ...brandContext,
        brandKit: {
          references: [
            {
              id: 'face-1',
              label: 'Approved identity sheet',
              referenceCategory: 'FACE',
              role: 'reference',
              url: 'https://cdn.example.com/references/face-1',
            },
            {
              id: 'product-1',
              label: 'Matte black bottle with gold cap',
              referenceCategory: 'PRODUCT',
              role: 'reference',
              url: 'https://cdn.example.com/references/product-1',
            },
            {
              id: 'style-1',
              label: 'Warm studio wardrobe',
              referenceCategory: 'STYLE',
              role: 'reference',
              url: 'https://cdn.example.com/references/style-1',
            },
          ],
        },
      } as ResolvedBrandContext,
      {
        recommendedOutputKind: 'image',
        snapshot: {
          capturedAt: '2026-08-26T12:00:00.000Z',
          evidence: [],
          metrics: {},
          pattern: {},
          platform: BrandRemixOrganicPlatform.INSTAGRAM,
          selector: { kind: 'source_post', sourcePostId: 'source-1' },
          sourceId: 'source-1',
          title: 'Source',
        },
      },
    );

    expect(draft.references).toEqual([
      expect.objectContaining({ assetId: 'style-1', role: 'style' }),
      expect.objectContaining({
        assetId: 'product-1',
        description: 'Matte black bottle with gold cap',
        role: 'product',
      }),
    ]);
  });

  it.each([
    BrandRemixOrganicPlatform.X,
    BrandRemixOrganicPlatform.LINKEDIN,
    BrandRemixOrganicPlatform.THREADS,
  ])('defaults a %s source post to organic copy output', (platform) => {
    const draft = planning.defaultDraft(brandContext, {
      recommendedOutputKind: 'copy',
      snapshot: {
        capturedAt: '2026-08-26T12:00:00.000Z',
        evidence: ['Do not wait for permission to ship.'],
        metrics: {},
        pattern: { hook: 'Outcome-led relevance hook.' },
        platform,
        selector: { kind: 'source_post', sourcePostId: 'tweet-1' },
        sourceId: 'tweet-1',
        title: 'Do not wait for permission to ship.',
      },
    });

    expect(draft.target).toEqual({ kind: 'organic', platform });
    expect(draft.output).toEqual({ count: 3, kind: 'copy' });
  });

  it('authorizes draft assets with tenant and brand scope', async () => {
    (prisma.ingredient.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([
      { id: 'ref-1', status: IngredientStatus.GENERATED },
    ]);
    (prisma.asset.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([
      { id: 'ref-1' },
    ]);
    const draft = {
      fidelityMode: 'guided',
      identity: {},
      intent: { objective: 'Create an original brand execution.' },
      output: { aspectRatio: '1:1', count: 1, kind: 'image' },
      references: [{ assetId: 'ref-1', role: 'product', source: 'explicit' }],
      reviewRequired: true,
      target: {
        kind: 'organic',
        platform: BrandRemixOrganicPlatform.INSTAGRAM,
      },
    } as BrandRemixDraft;

    await planning.assertDraftAssetsAuthorized('org-1', 'brand-1', draft);

    expect(prisma.ingredient.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          isDeleted: false,
          organizationId: 'org-1',
        }),
      }),
    );
    expect(prisma.asset.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          isDeleted: false,
        }),
      }),
    );
  });

  it('rejects a foreign generated asset without widening tenant scope', async () => {
    (prisma.ingredient.findMany as ReturnType<typeof vi.fn>).mockResolvedValue(
      [],
    );

    await expect(
      planning.assertGeneratedAssetsAuthorized('org-1', 'brand-1', ['image-2']),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.ingredient.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          brandId: 'brand-1',
          id: { in: ['image-2'] },
          isDeleted: false,
          organizationId: 'org-1',
          status: {
            in: [
              IngredientStatus.GENERATED,
              IngredientStatus.UPLOADED,
              IngredientStatus.VALIDATED,
            ],
          },
        },
      }),
    );
  });
  const snapshotDraft: BrandRemixDraft = {
    fidelityMode: 'guided',
    identity: {},
    identitySource: 'brand_default',
    intent: { objective: 'Create original work.' },
    output: { kind: 'copy', count: 1 },
    references: [],
    reviewRequired: true,
    target: { kind: 'organic', platform: BrandRemixOrganicPlatform.INSTAGRAM },
  };

  it('explains pattern-only video when media is skipped without degrading copy', () => {
    const media = { status: 'skipped', purpose: 'analysis_only' } as const;
    const video = planning.buildReadiness(
      brandContext,
      {
        ...snapshotDraft,
        output: { kind: 'video', count: 1, aspectRatio: '9:16' },
      },
      media,
    );
    expect(video.state).toBe('degraded');
    expect(video.issues).toContainEqual(
      expect.objectContaining({
        code: 'source_media_unavailable',
        message: expect.stringContaining('Pattern-only remix'),
      }),
    );
    const copy = planning.buildReadiness(brandContext, snapshotDraft, media);
    expect(copy.state).toBe('ready');
    expect(copy.issues).toEqual([]);
  });

  it('resolves account identity only when the destination changes', async () => {
    personaResolution.resolve.mockResolvedValue({
      identity: {},
      source: 'account_persona',
      personaId: 'persona-1',
    });
    const draft = await planning.resolveDraft(
      'org-1',
      'brand-1',
      brandContext,
      snapshotDraft,
      {
        target: { ...snapshotDraft.target, credentialId: 'credential-1' },
      },
    );
    expect(draft.identitySource).toBe('account_persona');
    expect(draft.identityPersonaId).toBe('persona-1');
    expect(personaResolution.resolve).toHaveBeenCalledWith(
      expect.objectContaining({
        credentialId: 'credential-1',
        defaultIdentity: {},
      }),
    );
    personaResolution.resolve.mockClear();
    await planning.resolveDraft('org-1', 'brand-1', brandContext, draft, {
      intent: { objective: 'Updated original work.' },
    });
    expect(personaResolution.resolve).toHaveBeenCalledTimes(1);
    expect(personaResolution.resolve).toHaveBeenCalledWith(
      expect.objectContaining({ explicitIdentity: {} }),
    );
  });

  it('preserves explicit clears and legacy snapshots when destinations change', async () => {
    const cleared = await planning.resolveDraft(
      'org-1',
      'brand-1',
      brandContext,
      snapshotDraft,
      { identity: { avatarAssetId: null, speechVoiceId: null } },
    );
    expect(cleared.identitySource).toBe('explicit');
    for (const current of [
      cleared,
      { ...snapshotDraft, identitySource: undefined },
    ]) {
      const draft = await planning.resolveDraft(
        'org-1',
        'brand-1',
        brandContext,
        current,
        { target: { kind: 'organic', platform: BrandRemixOrganicPlatform.X } },
      );
      expect(draft.identity).toEqual({});
    }
    expect(personaResolution.resolve).not.toHaveBeenCalled();
  });

  it('rejects organization-shared identity assets', async () => {
    vi.mocked(prisma.ingredient.findMany).mockResolvedValue([
      { id: 'avatar-1', brandId: null, category: IngredientCategory.AVATAR },
      {
        id: 'voice-1',
        brandId: 'brand-1',
        category: IngredientCategory.VOICE,
        externalVoiceId: 'voice-external-1',
      },
    ] as never);
    await expect(
      planning.assertDraftAssetsAuthorized('org-1', 'brand-1', {
        ...snapshotDraft,
        identity: { avatarAssetId: 'avatar-1', speechVoiceId: 'voice-1' },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses a draft whose character the brand can no longer use like any unavailable reference (#6040)', async () => {
    personas.resolveCharacterReferences.mockRejectedValue(
      new NotFoundException('Reference image'),
    );

    await expect(
      planning.assertDraftAssetsAuthorized('org-1', 'brand-1', {
        ...snapshotDraft,
        identity: { avatarAssetId: 'avatar-1', speechVoiceId: 'voice-1' },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(personas.resolveCharacterReferences).toHaveBeenCalledWith(
      expect.objectContaining({
        brandId: 'brand-1',
        ingredientIds: expect.arrayContaining(['avatar-1']),
        path: 'storyboard',
      }),
    );
    expect(prisma.ingredient.findMany).not.toHaveBeenCalled();
  });

  it.each([
    ['accepts a voice shared with every brand', null, true],
    ['refuses the voice of another brand', 'brand-2', false],
  ])('%s', async (_case, voiceBrandId, isAccepted) => {
    vi.mocked(prisma.ingredient.findMany).mockResolvedValue([
      {
        id: 'avatar-1',
        brandId: 'brand-1',
        category: IngredientCategory.AVATAR,
      },
      {
        id: 'voice-1',
        brandId: voiceBrandId,
        category: IngredientCategory.VOICE,
        externalVoiceId: 'voice-external-1',
      },
    ] as never);

    const authorized = planning.assertDraftAssetsAuthorized(
      'org-1',
      'brand-1',
      {
        ...snapshotDraft,
        identity: { avatarAssetId: 'avatar-1', speechVoiceId: 'voice-1' },
      },
    );

    await (isAccepted
      ? expect(authorized).resolves.toBeUndefined()
      : expect(authorized).rejects.toBeInstanceOf(BadRequestException));
  });

  it('accepts a shared character avatar owned by another brand', async () => {
    personas.resolveCharacterReferences.mockResolvedValue({
      availableAvatarIds: new Set(['avatar-1']),
      personaId: 'persona-1',
      personaIdByAssetId: new Map(),
    });
    vi.mocked(prisma.ingredient.findMany).mockResolvedValue([
      {
        id: 'avatar-1',
        brandId: 'brand-2',
        category: IngredientCategory.AVATAR,
      },
      {
        id: 'voice-1',
        brandId: 'brand-1',
        category: IngredientCategory.VOICE,
        externalVoiceId: 'voice-external-1',
      },
    ] as never);

    await expect(
      planning.assertDraftAssetsAuthorized('org-1', 'brand-1', {
        ...snapshotDraft,
        identity: { avatarAssetId: 'avatar-1', speechVoiceId: 'voice-1' },
      }),
    ).resolves.toBeUndefined();
  });

  it('rejects legacy imported source pixels as generation references', async () => {
    vi.mocked(prisma.ingredient.findMany).mockResolvedValue([
      { id: 'source-1', sourceActionId: 'remix-source:source_post:1' },
    ] as never);
    vi.mocked(prisma.asset.findMany).mockResolvedValue([]);
    await expect(
      planning.assertDraftAssetsAuthorized('org-1', 'brand-1', {
        ...snapshotDraft,
        references: [
          { assetId: 'source-1', role: 'subject', source: 'explicit' },
        ],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
  it('normalizes invalid implicit defaults but rejects the same explicit identity', async () => {
    vi.mocked(prisma.ingredient.findMany).mockResolvedValue([
      { id: 'avatar-1', brandId: null, category: IngredientCategory.AVATAR },
      {
        id: 'voice-1',
        brandId: 'other-brand',
        category: IngredientCategory.VOICE,
        externalVoiceId: 'voice-external-1',
      },
    ] as never);
    const current = {
      ...snapshotDraft,
      identity: { avatarAssetId: 'avatar-1', speechVoiceId: 'voice-1' },
    };
    const normalized = await planning.resolveDraft(
      'org-1',
      'brand-1',
      brandContext,
      current,
    );
    expect(normalized.identity).toEqual({});
    expect(planning.buildReadiness(brandContext, normalized).state).toBe(
      'ready',
    );
    expect(
      planning.buildReadiness(brandContext, {
        ...normalized,
        output: { kind: 'avatar', count: 1, aspectRatio: '9:16' },
      }).state,
    ).toBe('blocked');
    await expect(
      planning.resolveDraft('org-1', 'brand-1', brandContext, {
        ...current,
        identitySource: 'explicit',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      planning.resolveDraft('org-1', 'brand-1', brandContext, {
        ...current,
        identitySource: 'account_persona',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('allows repairing a disconnected stored destination while preserving strict save and generation checks', async () => {
    personaResolution.resolve.mockRejectedValue(
      new BadRequestException('Disconnected'),
    );
    const current = {
      ...snapshotDraft,
      target: { ...snapshotDraft.target, credentialId: 'disconnected-1' },
    };
    const prepared = await planning.preparePersistedDraft(
      'org-1',
      'brand-1',
      brandContext,
      current,
      undefined,
    );
    expect(prepared.draft.target.credentialId).toBe('disconnected-1');
    expect(prepared.readiness).toMatchObject({
      state: 'blocked',
      issues: [
        { code: 'invalid_destination', field: 'target', severity: 'blocked' },
      ],
    });
    await expect(
      planning.resolveDraft('org-1', 'brand-1', brandContext, current, {
        intent: { objective: 'Keep destination' },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      planning.assertDraftAssetsAuthorized('org-1', 'brand-1', current),
    ).rejects.toBeInstanceOf(BadRequestException);
    personaResolution.resolve.mockResolvedValue({
      identity: {},
      source: 'brand_default',
    });
    const repaired = await planning.resolveDraft(
      'org-1',
      'brand-1',
      brandContext,
      current,
      { target: snapshotDraft.target },
    );
    expect(repaired.target.credentialId).toBeUndefined();
    await expect(
      planning.assertDraftAssetsAuthorized('org-1', 'brand-1', repaired),
    ).resolves.toBeUndefined();
  });
  it.each([undefined, 'explicit', 'account_persona'] as const)(
    'preserves invalid frozen %s identity for repair while save and dispatch remain strict',
    async (identitySource) => {
      vi.mocked(prisma.ingredient.findMany).mockResolvedValue([
        { id: 'avatar-1', brandId: null, category: IngredientCategory.AVATAR },
        {
          id: 'voice-1',
          brandId: null,
          category: IngredientCategory.VOICE,
          externalVoiceId: 'voice-external-1',
        },
      ] as never);
      const current = {
        ...snapshotDraft,
        identitySource,
        identityPersonaId:
          identitySource === 'account_persona' ? 'persona-1' : undefined,
        identity: { avatarAssetId: 'avatar-1', speechVoiceId: 'voice-1' },
      };
      const prepared = await planning.preparePersistedDraft(
        'org-1',
        'brand-1',
        brandContext,
        current,
        undefined,
      );
      expect(prepared.draft).toEqual(current);
      expect(prepared.readiness).toMatchObject({
        state: 'blocked',
        issues: [
          { code: 'invalid_identity', field: 'identity', severity: 'blocked' },
        ],
      });
      await expect(
        planning.resolveDraft('org-1', 'brand-1', brandContext, current, {
          intent: { objective: 'Keep invalid identity' },
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        planning.assertDraftAssetsAuthorized('org-1', 'brand-1', current),
      ).rejects.toBeInstanceOf(BadRequestException);
      const cleared = await planning.resolveDraft(
        'org-1',
        'brand-1',
        brandContext,
        current,
        { identity: { avatarAssetId: null, speechVoiceId: null } },
      );
      expect(cleared.identity).toEqual({});
      expect(cleared.identitySource).toBe('explicit');
      vi.mocked(prisma.ingredient.findMany).mockResolvedValue([
        {
          id: 'avatar-2',
          brandId: 'brand-1',
          category: IngredientCategory.AVATAR,
        },
        {
          id: 'voice-2',
          brandId: 'brand-1',
          category: IngredientCategory.VOICE,
          externalVoiceId: 'voice-external-2',
        },
      ] as never);
      const replaced = await planning.resolveDraft(
        'org-1',
        'brand-1',
        brandContext,
        current,
        { identity: { avatarAssetId: 'avatar-2', speechVoiceId: 'voice-2' } },
      );
      expect(replaced.identity).toEqual({
        avatarAssetId: 'avatar-2',
        speechVoiceId: 'voice-2',
      });
      expect(replaced.identitySource).toBe('explicit');
      expect(replaced.identityPersonaId).toBeUndefined();
    },
  );
});
