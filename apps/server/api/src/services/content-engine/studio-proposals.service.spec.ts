import { NotFoundException } from '@api/exceptions/not-found.exception';
import {
  BRAND_CONTEXT_CHARACTER_BUDGET,
  brandContextBudgetForModel,
} from '@api/services/agent-context-assembly/brand-context-budget.util';
import { StudioProposalsService } from '@api/services/content-engine/studio-proposals.service';
import {
  formatHarnessBrief,
  formatHarnessBriefWithinBudget,
} from '@api/services/harness/harness-brief.util';
import {
  STUDIO_MEDIA_PROPOSALS_SCHEMA_NAME,
  STUDIO_STORYBOARD_PROPOSALS_SCHEMA_NAME,
  STUDIO_TURBO_PROPOSALS_SCHEMA_NAME,
} from '@genfeedai/contracts/api-types/contracts';
import type { ContentHarnessBrief } from '@genfeedai/harness';
import {
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The proposals model reads 1,000,000 tokens. */
const BRIEF_CHARACTER_BUDGET = brandContextBudgetForModel(1_000_000);

describe('StudioProposalsService', () => {
  const assembleContext = vi.fn();
  const buildSystemPrompt = vi.fn();
  const findApproved = vi.fn();
  const completeStructured = vi.fn();
  const buildPerformance = vi.fn();
  const resolveTextBrief = vi.fn();
  const formatBriefWithinBudget = vi.fn();
  const warn = vi.fn();
  let service: StudioProposalsService;

  const request = {
    brandId: 'brand-1',
    organizationId: 'org-1',
    surface: 'image' as const,
    userId: 'user-1',
  };

  beforeEach(() => {
    vi.clearAllMocks();
    findApproved.mockResolvedValue({ id: 'revision-1', status: 'APPROVED' });
    assembleContext.mockResolvedValue({
      brandId: 'brand-1',
      brandName: 'Acme',
    });
    buildSystemPrompt.mockImplementation((base: string) => `${base}\nBRAND`);
    buildPerformance.mockResolvedValue({
      dataset: { totalPosts: 12 },
      isColdStart: false,
      section: 'Top posts: behind-the-scenes reels.',
    });
    resolveTextBrief.mockResolvedValue({ id: 'brief-1' });
    formatBriefWithinBudget.mockReturnValue(
      'HARNESS BRIEF: no hype, short sentences.',
    );
    service = new StudioProposalsService(
      { assembleContext, buildSystemPrompt } as never,
      { findApproved } as never,
      { completeStructured } as never,
      { build: buildPerformance } as never,
      { formatBriefWithinBudget, resolveTextBrief } as never,
      { warn } as never,
    );
  });

  it('keeps the empty composer for a brand without an approved Brand OS', async () => {
    findApproved.mockResolvedValue(null);

    await expect(service.propose(request)).resolves.toEqual({
      isBrandApproved: false,
      proposals: [],
      surface: 'image',
    });
    expect(assembleContext).not.toHaveBeenCalled();
    expect(completeStructured).not.toHaveBeenCalled();
  });

  it('drafts image proposals grounded in brand context and performance', async () => {
    const proposals = [
      {
        aspectRatio: '4:5',
        prompt: 'A barista pouring latte art at golden hour',
        title: 'Golden hour pour',
        why: 'Behind-the-scenes posts are your top performers.',
      },
    ];
    completeStructured.mockResolvedValue({ proposals });

    const result = await service.propose({ ...request, count: 2 });

    expect(result).toEqual({
      isBrandApproved: true,
      proposals,
      surface: 'image',
    });
    expect(assembleContext).toHaveBeenCalledWith(
      expect.objectContaining({
        brandId: 'brand-1',
        layers: { performancePatterns: true },
        organizationId: 'org-1',
        userId: 'user-1',
      }),
    );
    const [params, organizationId] = completeStructured.mock.calls[0];
    expect(organizationId).toBe('org-1');
    expect(params.schemaName).toBe(STUDIO_MEDIA_PROPOSALS_SCHEMA_NAME);
    expect(params.messages[0].content).toContain('BRAND');
    expect(params.messages[1].content).toContain('Write 2 distinct proposals');
    expect(params.messages[1].content).toContain(
      'Top posts: behind-the-scenes reels.',
    );
  });

  it('drafts storyboard briefs with a shot plan', async () => {
    const proposals = [
      {
        brief: 'Show a day in the roastery.',
        shots: [
          { description: 'Beans pour into the roaster', durationSeconds: 4 },
          { description: 'Barista tastes the first cup', durationSeconds: 5 },
        ],
        title: 'Roastery day',
        why: 'Process content drives saves for the brand.',
      },
    ];
    completeStructured.mockResolvedValue({ proposals });

    const result = await service.propose({ ...request, surface: 'storyboard' });

    expect(result).toEqual({
      isBrandApproved: true,
      proposals,
      surface: 'storyboard',
    });
    expect(completeStructured.mock.calls[0][0].schemaName).toBe(
      STUDIO_STORYBOARD_PROPOSALS_SCHEMA_NAME,
    );
  });

  it('drafts Turbo idea angles with formats and a batch size', async () => {
    const proposals = [
      {
        angle: 'Behind-the-scenes mornings at the studio, one tip per post.',
        count: 6,
        formats: ['image', 'video'],
        title: 'Studio mornings',
        why: 'Behind-the-scenes posts are your top performers.',
      },
    ];
    completeStructured.mockResolvedValue({ proposals });

    const result = await service.propose({ ...request, surface: 'turbo' });

    expect(result).toEqual({
      isBrandApproved: true,
      proposals,
      surface: 'turbo',
    });
    expect(completeStructured.mock.calls[0][0].schemaName).toBe(
      STUDIO_TURBO_PROPOSALS_SCHEMA_NAME,
    );
    expect(resolveTextBrief.mock.calls[0][0].contentType).toBe('post');
  });

  it('marks the proposals when they were written from the default packs', async () => {
    resolveTextBrief.mockResolvedValue({
      receipts: { brandOs: 'none', fallback: 'default_packs' },
    });
    completeStructured.mockResolvedValue({
      proposals: [{ prompt: 'A sunrise', title: 'Sunrise', why: 'Fits' }],
    });

    const result = await service.propose({ ...request, surface: 'turbo' });

    expect(result.notice).toContain("Genfeed's default style");
  });

  it('keeps the fallback Turbo starters for a brand without an approved Brand OS', async () => {
    findApproved.mockResolvedValue(null);

    await expect(
      service.propose({ ...request, surface: 'turbo' }),
    ).resolves.toEqual({
      isBrandApproved: false,
      proposals: [],
      surface: 'turbo',
    });
  });

  it('fails when the brand context cannot be assembled', async () => {
    assembleContext.mockResolvedValue(null);

    await expect(service.propose(request)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('writes the proposals against the harness brief for the surface', async () => {
    completeStructured.mockResolvedValue({ proposals: [] });

    await service.propose(request);
    await service.propose({ ...request, surface: 'video' });
    await service.propose({ ...request, surface: 'storyboard' });

    expect(
      resolveTextBrief.mock.calls.map(([params]) => params.contentType),
    ).toEqual(['image', 'video', 'video-script']);
    expect(resolveTextBrief.mock.calls[0][0]).toMatchObject({
      brandId: 'brand-1',
      organizationId: 'org-1',
      userId: 'user-1',
    });
    for (const [params] of completeStructured.mock.calls) {
      expect(params.messages[0].content).toContain(
        'HARNESS BRIEF: no hype, short sentences.',
      );
    }
  });

  it('drafts for a brand whose required rules are longer than the shared 6,000 characters', async () => {
    const brief: ContentHarnessBrief = {
      appliedPacks: [],
      evaluationCriteria: [],
      guardrails: Array.from(
        { length: 80 },
        (_, index) =>
          `Rule ${index + 1}: never promise a result the product cannot show, and say who it is for.`,
      ),
      metadata: { contentType: 'post', objective: 'engagement' },
      packs: [],
      providerHints: [],
      sources: [],
      styleDirectives: [],
      systemDirectives: ['Write as Acme.'],
    };
    const required = formatHarnessBrief(brief);
    expect(required.length).toBeGreaterThan(BRAND_CONTEXT_CHARACTER_BUDGET);
    resolveTextBrief.mockResolvedValue(brief);
    formatBriefWithinBudget.mockImplementationOnce(
      formatHarnessBriefWithinBudget,
    );
    completeStructured.mockResolvedValue({ proposals: [] });

    await expect(service.propose(request)).resolves.toMatchObject({
      isBrandApproved: true,
    });

    const [params] = completeStructured.mock.calls[0];
    expect(params.messages[0].content).toContain(required);
  });

  it('keeps required rules at the exact limit and removes only optional references that overflow it', async () => {
    const brief: ContentHarnessBrief = {
      appliedPacks: [],
      evaluationCriteria: [],
      guardrails: ['Never promise returns.'],
      metadata: { contentType: 'post', objective: 'engagement' },
      packs: [],
      providerHints: [],
      sources: [],
      styleDirectives: [],
      systemDirectives: ['Write as Acme.'],
    };
    const remaining = BRIEF_CHARACTER_BUDGET - formatHarnessBrief(brief).length;
    brief.systemDirectives[0] += 'x'.repeat(remaining);
    const required = formatHarnessBrief(brief);
    expect(required).toHaveLength(BRIEF_CHARACTER_BUDGET);
    const withReference = {
      ...brief,
      sources: [
        {
          content: 'Optional prior campaign',
          id: 'example',
          kind: 'brand_example' as const,
          source: 'Example',
        },
      ],
    };
    expect(formatHarnessBrief(withReference).length).toBeGreaterThan(
      BRIEF_CHARACTER_BUDGET,
    );
    resolveTextBrief.mockResolvedValue(withReference);
    formatBriefWithinBudget.mockImplementationOnce(
      formatHarnessBriefWithinBudget,
    );
    completeStructured.mockResolvedValue({ proposals: [] });

    await service.propose({ ...request, surface: 'turbo' });

    const [params, organizationId] = completeStructured.mock.calls[0];
    expect(organizationId).toBe(request.organizationId);
    expect(params.messages[0].content).toContain(required);
    expect(params.messages[0].content).not.toContain('Optional prior campaign');
  });

  it.each([
    ['no brief', null, '', 'brief_missing'],
    ['an empty brief', { id: 'brief-1' }, '   ', 'brief_empty'],
    [
      'an over-budget brief',
      { id: 'brief-1' },
      'x'.repeat(BRIEF_CHARACTER_BUDGET + 1),
      'brief_over_budget',
    ],
  ])(
    'fails with a retryable 503 and drafts nothing for %s',
    async (_label, brief, formatted, reason) => {
      resolveTextBrief.mockResolvedValue(brief);
      formatBriefWithinBudget.mockReturnValue(formatted);

      await expect(service.propose(request)).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
      expect(assembleContext).not.toHaveBeenCalled();
      expect(completeStructured).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('harness brief unavailable'),
        expect.objectContaining({ brandId: 'brand-1', reason }),
      );
    },
  );

  it('lets a brand access refusal through without drafting', async () => {
    resolveTextBrief.mockRejectedValue(
      new ForbiddenException('Brand access denied'),
    );

    await expect(service.propose(request)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(completeStructured).not.toHaveBeenCalled();
  });

  it('does not resolve a brief for a brand without an approved Brand OS', async () => {
    findApproved.mockResolvedValue(null);

    await service.propose(request);

    expect(resolveTextBrief).not.toHaveBeenCalled();
  });
});
