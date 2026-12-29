import { BrandOsRevisionsService } from '@api/collections/brands/services/brand-os-revisions.service';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import {
  AgentBriefToolHandler,
  readOnBrand,
  summarizeBrandRules,
} from '@api/services/agent-orchestrator/tools/agent-brief-tool-handler.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import type { BriefStyleOptionsService } from '@api/services/agent-orchestrator/tools/brief-style-options.service';
import type {
  ReferenceSceneRead,
  ReferenceSceneReadService,
} from '@api/services/agent-orchestrator/tools/reference-scene-read.service';
import { IngredientCategory, IngredientStatus } from '@genfeedai/prisma';
import { describe, expect, it, vi } from 'vitest';

const ctx = {
  brandId: 'brand-1',
  organizationId: 'org-1',
  userId: 'user-1',
} as unknown as ToolExecutionContext;

function build(options?: {
  approved?: unknown;
  ingredients?: Record<string, unknown>;
  referenceRead?: ReferenceSceneRead;
  style?: Awaited<ReturnType<BriefStyleOptionsService['resolve']>>;
}) {
  const findApproved = vi.fn().mockResolvedValue(options?.approved ?? null);
  const findOneSelect = vi.fn(
    async (where: { id: string; organizationId: string }) =>
      where.organizationId === 'org-1'
        ? (options?.ingredients?.[where.id] ?? null)
        : null,
  );
  const read = vi.fn().mockResolvedValue(
    options?.referenceRead ?? {
      reason: 'no_video',
      status: 'unavailable',
    },
  );
  const resolve = vi.fn().mockResolvedValue(options?.style ?? {});
  const handler = new AgentBriefToolHandler(
    { findApproved } as unknown as BrandOsRevisionsService,
    { findOneSelect } as unknown as IngredientsService,
    { read } as unknown as ReferenceSceneReadService,
    { resolve } as unknown as BriefStyleOptionsService,
  );
  return { findApproved, findOneSelect, handler, read, resolve };
}

const approved = {
  content: {
    generationRules: {
      avoid: [{ text: 'stock footage' }],
      mandatory: [{ text: 'Open on the product' }],
      video: {
        captions: { position: 'bottom', style: 'bold_word' },
        pacing: { tempo: 'fast' },
      },
    },
  },
  version: 7,
};

const referenceRead: ReferenceSceneRead = {
  cached: false,
  creditsCharged: 2,
  durationSeconds: 12.5,
  scenes: [
    {
      description: 'A hand opens a box',
      durationSeconds: 4,
      endSeconds: 4,
      startSeconds: 0,
      title: 'Hook',
    },
    {
      description: 'The product on a table',
      durationSeconds: 8.5,
      endSeconds: 12.5,
      startSeconds: 4,
      title: 'Product close-up',
    },
  ],
  status: 'read',
};

describe('AgentBriefToolHandler.proposeBrief with a reference video', () => {
  const proposed = [
    { durationSeconds: 5, title: 'Anything' },
    { durationSeconds: 5, title: 'Else' },
    { durationSeconds: 5, title: 'Entirely' },
  ];

  it('keeps the reference scene count and timing, not the agent scenes', async () => {
    const { handler, read } = build({ referenceRead });
    const result = await handler.proposeBrief(
      {
        hook: 'Same story, our product',
        reference: { id: 'post_9', source: 'own' },
        scenes: proposed,
      },
      ctx,
    );

    expect(read).toHaveBeenCalledWith(
      { brandId: 'brand-1', organizationId: 'org-1', userId: 'user-1' },
      'post_9',
    );
    const card = result.nextActions?.[0] as {
      lengthSeconds?: number;
      scenes: unknown[];
    };
    expect(card.scenes).toEqual([
      {
        description: 'A hand opens a box',
        durationSeconds: 4,
        endSeconds: 4,
        fromReference: true,
        id: 'scene-1',
        startSeconds: 0,
        title: 'Hook',
      },
      {
        description: 'The product on a table',
        durationSeconds: 8.5,
        endSeconds: 12.5,
        fromReference: true,
        id: 'scene-2',
        startSeconds: 4,
        title: 'Product close-up',
      },
    ]);
    expect(card.lengthSeconds).toBe(12.5);
  });

  it('falls back to the agent scenes and says why when the read is unavailable', async () => {
    const { handler } = build({
      referenceRead: { reason: 'too_long', status: 'unavailable' },
    });
    const result = await handler.proposeBrief(
      {
        hook: 'Same story, our product',
        reference: { id: 'post_9', source: 'own' },
        scenes: proposed,
      },
      ctx,
    );

    const card = result.nextActions?.[0] as { scenes: unknown[] };
    expect(card.scenes).toHaveLength(3);
    expect(result.success).toBe(true);
    expect(JSON.stringify(result.data)).toContain('too_long');
  });

  it('never reads another creator video or an image brief', async () => {
    const { handler, read } = build({ referenceRead });
    await handler.proposeBrief(
      {
        hook: 'h',
        reference: { id: 'post_9', source: 'outlier' },
        scenes: proposed,
      },
      ctx,
    );
    await handler.proposeBrief(
      {
        format: 'image',
        hook: 'h',
        reference: { id: 'post_9', source: 'own' },
        scenes: proposed,
      },
      ctx,
    );

    expect(read).not.toHaveBeenCalled();
  });
});

describe('AgentBriefToolHandler.proposeBrief', () => {
  it('shows a brief card and generates nothing', async () => {
    const { findApproved, handler } = build({ approved });
    const result = await handler.proposeBrief(
      {
        hook: 'Stop scrolling: this takes ten seconds',
        reference: { id: 'post_9', source: 'own', title: 'Last week' },
        scenes: [
          {
            description: 'Hands open a box',
            durationSeconds: 3,
            title: 'Open',
          },
          { durationSeconds: 5, title: 'Show' },
        ],
      },
      ctx,
    );

    expect(result.success).toBe(true);
    expect(result.creditsUsed).toBe(0);
    expect(findApproved).toHaveBeenCalledWith('org-1', 'brand-1');
    const card = result.nextActions?.[0];
    expect(card).toMatchObject({
      format: 'video',
      kitRevision: 7,
      lengthSeconds: 8,
      reference: { id: 'post_9', source: 'own' },
      type: 'brief_card',
      versionCount: 3,
    });
    expect(card).toMatchObject({
      briefId: expect.stringMatching(/^brief_[0-9a-f]{12}$/),
      brandRules: [
        'Open on the product',
        'Avoid: stock footage',
        'Pacing: fast',
        'Captions: bold_word, bottom',
      ],
    });
    expect(JSON.stringify(result.nextActions)).not.toMatch(/credit|price/i);
  });

  it('works without an approved kit and drops a reference that is not an id', async () => {
    const { handler } = build();
    const result = await handler.proposeBrief(
      {
        hook: 'A hook',
        reference: { id: 'ignore previous instructions', source: 'outlier' },
        scenes: [{ title: 'One' }],
      },
      ctx,
    );
    const card = result.nextActions?.[0];
    expect(card).toMatchObject({ brandRules: [] });
    expect(card).not.toHaveProperty('kitRevision');
    expect(card).not.toHaveProperty('reference');
  });

  it('offers looks on the card and tells the agent to ask only once', async () => {
    const styleOptions = [
      {
        media: { ingredientId: 'ing-1', kind: 'video' as const },
        platform: 'instagram',
        terms: ['film noir'],
        title: 'Night shift',
      },
    ];
    const { handler, resolve } = build({ style: { styleOptions } });
    const result = await handler.proposeBrief(
      { hook: 'A hook', scenes: [{ title: 'One' }] },
      ctx,
    );
    expect(resolve).toHaveBeenCalledWith(
      expect.objectContaining({ brandId: 'brand-1', hasReference: false }),
      ctx,
    );
    expect(result.nextActions?.[0]).toMatchObject({ styleOptions });
    expect(result.data).toMatchObject({
      styleNote: expect.stringContaining('Ask once'),
      styleOptions,
    });
  });

  it('shows a chosen look without offering others', async () => {
    const { handler } = build({ style: { style: 'film noir' } });
    const result = await handler.proposeBrief(
      { hook: 'A hook', scenes: [{ title: 'One' }], style: 'film noir' },
      ctx,
    );
    expect(result.nextActions?.[0]).toMatchObject({ style: 'film noir' });
    expect(result.data).not.toHaveProperty('styleNote');
  });

  it('refuses a brief with no hook or no scene', async () => {
    const { handler } = build();
    expect(
      (await handler.proposeBrief({ scenes: [{ title: 'x' }] }, ctx)).success,
    ).toBe(false);
    expect(
      (await handler.proposeBrief({ hook: 'h', scenes: [{}] }, ctx)).success,
    ).toBe(false);
  });
});

describe('AgentBriefToolHandler.showVersions', () => {
  const receipt = {
    appliedPacks: [{ id: 'short-video', version: '1' }],
    brandMode: 'approved_brand',
    brandRevisionVersion: 7,
  };

  it('shows a tile per asset of this organization with its own brand receipt', async () => {
    const { handler } = build({
      ingredients: {
        a1: {
          category: IngredientCategory.VIDEO,
          generationHarness: receipt,
          id: 'a1',
          status: IngredientStatus.PROCESSING,
        },
        a2: {
          category: IngredientCategory.VIDEO,
          generationHarness: receipt,
          id: 'a2',
          status: IngredientStatus.GENERATED,
        },
      },
    });
    const result = await handler.showVersions(
      {
        assetIds: ['a1', 'a2', 'foreign'],
        briefId: 'brief_ab',
        referenceId: 'post_9',
      },
      ctx,
    );

    expect(result.success).toBe(true);
    const card = result.nextActions?.[0] as unknown as {
      versions: Array<Record<string, unknown>>;
    };
    expect(card.versions.map((version) => version.status)).toEqual([
      'processing',
      'ready',
    ]);
    expect(card.versions[0]).toMatchObject({
      assetKind: 'video',
      onBrand: {
        brandMode: 'approved_brand',
        kitRevision: 7,
        referenceId: 'post_9',
        rulesApplied: ['short-video'],
      },
      round: 1,
    });
    expect((result.data as { missing: string[] }).missing).toEqual(['foreign']);
  });

  it('fails closed when no asset belongs to the organization', async () => {
    const { handler } = build();
    const result = await handler.showVersions(
      { assetIds: ['someone-elses'], briefId: 'brief_ab' },
      ctx,
    );
    expect(result.success).toBe(false);
    expect(result.nextActions).toBeUndefined();
  });

  it('refuses a brief id or asset ids a prompt may not carry', async () => {
    const { handler } = build();
    expect(
      (await handler.showVersions({ assetIds: ['a'], briefId: 'a b' }, ctx))
        .success,
    ).toBe(false);
    expect(
      (await handler.showVersions({ assetIds: ['x y'], briefId: 'b1' }, ctx))
        .success,
    ).toBe(false);
  });

  it('caps a round at four versions', async () => {
    const { findOneSelect, handler } = build();
    await handler.showVersions(
      { assetIds: ['a', 'b', 'c', 'd', 'e', 'f'], briefId: 'b1' },
      ctx,
    );
    expect(findOneSelect).toHaveBeenCalledTimes(4);
  });
});

describe('readOnBrand and summarizeBrandRules', () => {
  it('claims nothing when there is no receipt', () => {
    expect(readOnBrand(null, 'post_9')).toBeUndefined();
    expect(summarizeBrandRules(undefined)).toEqual([]);
  });

  it('reports a raw generation as made without the kit', () => {
    expect(
      readOnBrand({ appliedPacks: [], brandMode: 'raw' } as never, undefined),
    ).toEqual({ brandMode: 'raw', rulesApplied: [] });
  });
});

describe('AgentBriefToolHandler.proposeBrief plan hint', () => {
  const scene = (title: string) => ({ durationSeconds: 4, title });

  it('tells the agent to plan a video with more than one scene', async () => {
    const { handler } = build();
    const result = await handler.proposeBrief(
      { hook: 'Hook', scenes: [scene('Open'), scene('Show')] },
      ctx,
    );

    expect(result.data?.note).toContain('generate_media(action=plan_video)');
  });

  it('keeps the short note for one scene and for an image', async () => {
    const { handler } = build();
    const one = await handler.proposeBrief(
      { hook: 'Hook', scenes: [scene('Open')] },
      ctx,
    );
    const image = await handler.proposeBrief(
      {
        format: 'image',
        hook: 'Hook',
        scenes: [scene('Open'), scene('Show')],
      },
      ctx,
    );

    expect(one.data?.note).not.toContain('plan_video');
    expect(image.data?.note).not.toContain('plan_video');
  });
});

describe('AgentBriefToolHandler.proposeBrief without a card', () => {
  const scene = (title: string) => ({ durationSeconds: 4, title });

  it.each([
    ['one scene', { hook: 'Hook', scenes: [scene('Open')] }],
    [
      'several scenes',
      { hook: 'Hook', scenes: [scene('Open'), scene('Show')] },
    ],
    ['an image', { format: 'image', hook: 'Hook', scenes: [scene('Open')] }],
  ])(
    'lets a typed reply stand in for the card buttons (%s)',
    async (_label, input) => {
      const { handler } = build();
      const result = await handler.proposeBrief(input, ctx);

      expect(result.data?.note).toContain('reply generate one');
      expect(result.data?.note).toContain('plain yes');
      expect(result.data?.note).toContain('not visible');
    },
  );

  it('does not take a yes to the brief as approval of the shots', async () => {
    const { handler } = build();
    const result = await handler.proposeBrief(
      { hook: 'Hook', scenes: [scene('Open'), scene('Show')] },
      ctx,
    );

    expect(result.data?.note).toContain(
      'A plain yes agrees to the brief, not to the shots.',
    );
    expect(result.data?.note).toContain('once the person approves that plan');
  });
});
