import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { ContentRunsService } from '@api/collections/content-runs/services/content-runs.service';
import { visibleContentRunWhere } from '@api/collections/content-runs/utils/youtube-content-run.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { ContentRunSource, ContentRunStatus } from '@genfeedai/contracts';
import type {
  CreateContentRunInput,
  UpdateContentRunInput,
} from '@genfeedai/contracts/interfaces';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { ConflictException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const createdAt = new Date('2026-05-03T10:00:00.000Z');
const updatedAt = new Date('2026-05-03T10:05:00.000Z');

type ContentRunRecord = {
  brandId: string;
  config: Record<string, unknown> | null;
  contract?: string | null;
  createdAt: Date;
  id: string;
  isDeleted: boolean;
  organizationId: string;
  status: ContentRunStatus;
  updatedAt: Date;
};

type ContentRunDelegate = {
  count: ReturnType<typeof vi.fn>;
  create: ReturnType<typeof vi.fn>;
  findFirst: ReturnType<typeof vi.fn>;
  findMany: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
};

const baseConfig = {
  analyticsSummary: {
    engagementRate: 0.19,
    metadata: { window: '7d' },
    summary: 'Founder-led angle won',
    winningVariantId: 'variant-a',
  },
  brief: {
    audience: 'founders',
    evidence: ['Support tickets mention ideation latency'],
    hypothesis: 'Specific operator pain beats generic AI framing',
  },
  creditsUsed: 0,
  input: { topic: 'AI strategy' },
  publish: {
    experimentId: 'exp-1',
    metadata: { slot: 'morning' },
    platform: 'twitter',
    variantId: 'variant-a',
  },
  recommendations: [
    {
      confidence: 0.78,
      metadata: { source: 'analytics' },
      type: 'repurpose',
    },
  ],
  skillSlug: 'content-writing',
  source: ContentRunSource.HOSTED,
  variants: [
    {
      content: 'A draft',
      id: 'variant-a',
      metadata: { hook: 'pain-first' },
      platform: 'twitter',
      status: 'generated',
      type: 'text',
    },
  ],
};

const makeRun = (
  overrides: Partial<ContentRunRecord> = {},
): ContentRunRecord => ({
  brandId: 'brand-1',
  config: baseConfig,
  createdAt,
  id: 'run-1',
  isDeleted: false,
  organizationId: 'org-1',
  status: ContentRunStatus.PENDING,
  updatedAt,
  ...overrides,
});

describe('ContentRunsService', () => {
  let contentRun: ContentRunDelegate;
  let service: ContentRunsService;

  beforeEach(() => {
    vi.clearAllMocks();

    contentRun = {
      count: vi.fn(),
      create: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
    };

    service = new ContentRunsService(
      asPrismaService({
        contentRun,
      }),
    );
  });

  it('creates a run with lifecycle fields in config and returns the serializer contract', async () => {
    const payload: CreateContentRunInput = {
      brandId: 'brand-1',
      organizationId: 'org-1',
      status: ContentRunStatus.PENDING,
      ...baseConfig,
    };
    contentRun.create.mockResolvedValue(makeRun());

    const result = await service.createRun(payload);

    expect(contentRun.create).toHaveBeenCalledWith({
      data: {
        brandId: 'brand-1',
        config: expect.objectContaining({
          analyticsSummary: baseConfig.analyticsSummary,
          brief: baseConfig.brief,
          input: baseConfig.input,
          publish: baseConfig.publish,
          recommendations: baseConfig.recommendations,
          skillSlug: 'content-writing',
          source: ContentRunSource.HOSTED,
          variants: baseConfig.variants,
        }),
        isDeleted: false,
        organizationId: 'org-1',
        status: ContentRunStatus.PENDING,
      },
    });
    expect(result).toMatchObject({
      analyticsSummary: baseConfig.analyticsSummary,
      brandId: 'brand-1',
      brief: baseConfig.brief,
      id: 'run-1',
      organizationId: 'org-1',
      publish: baseConfig.publish,
      recommendations: baseConfig.recommendations,
      skillSlug: 'content-writing',
      source: ContentRunSource.HOSTED,
      status: ContentRunStatus.PENDING,
      variants: baseConfig.variants,
    });
  });

  it('creates a research brief run with source evidence preserved', async () => {
    contentRun.create.mockResolvedValue(
      makeRun({
        config: {
          brief: {
            angle: 'AI agents are getting embedded directly into workflows',
            audience: 'founders',
            callToAction: 'Try the workflow template',
            channelFit: 'Works as a concise X thread',
            confidence: 0.84,
            evidence: [
              'AI agents are getting embedded directly into content workflows.',
              'Creator: @builderx',
              'Source: https://x.com/builderx/status/1',
              'Matched trends: #AIAgents',
            ],
            hypothesis:
              'Operational AI agent examples will outperform generic AI claims',
            risk: 'Avoid implying autonomous publishing without review',
            sourceId: 'source-ref-1',
            sourceUrl: 'https://x.com/builderx/status/1',
          },
          creditsUsed: 0,
          handoffType: 'research-to-brief',
          input: {
            handoffType: 'research-to-brief',
            platform: 'twitter',
            trendId: 'trend-1',
            trendTopic: '#AIAgents',
          },
          publish: {
            metadata: {
              sourceReferenceId: 'source-ref-1',
              sourceUrl: 'https://x.com/builderx/status/1',
              trendId: 'trend-1',
              trendTopic: '#AIAgents',
            },
            platform: 'twitter',
          },
          skillSlug: 'trend-remix',
          source: ContentRunSource.HOSTED,
        },
      }),
    );

    const result = await service.createBriefRun('org-1', 'brand-1', {
      authorHandle: 'builderx',
      audience: 'founders',
      callToAction: 'Try the workflow template',
      channelFit: 'Works as a concise X thread',
      confidence: 0.84,
      evidence: [
        'AI agents are getting embedded directly into content workflows.',
      ],
      hypothesis:
        'Operational AI agent examples will outperform generic AI claims',
      matchedTrends: ['#AIAgents'],
      platform: 'twitter',
      risk: 'Avoid implying autonomous publishing without review',
      sourceReferenceId: 'source-ref-1',
      sourceUrl: 'https://x.com/builderx/status/1',
      text: 'AI agents are getting embedded directly into content workflows.',
      title: 'AI agents are getting embedded directly into workflows',
      trendId: 'trend-1',
      trendTopic: '#AIAgents',
    });

    expect(contentRun.create).toHaveBeenCalledWith({
      data: {
        brandId: 'brand-1',
        config: expect.objectContaining({
          brief: expect.objectContaining({
            audience: 'founders',
            callToAction: 'Try the workflow template',
            channelFit: 'Works as a concise X thread',
            confidence: 0.84,
            evidence: expect.arrayContaining([
              'AI agents are getting embedded directly into content workflows.',
              'Creator: @builderx',
              'Source: https://x.com/builderx/status/1',
              'Matched trends: #AIAgents',
            ]),
            hypothesis:
              'Operational AI agent examples will outperform generic AI claims',
            risk: 'Avoid implying autonomous publishing without review',
            sourceId: 'source-ref-1',
            sourceUrl: 'https://x.com/builderx/status/1',
          }),
          input: expect.objectContaining({
            handoffType: 'research-to-brief',
            platform: 'twitter',
            trendId: 'trend-1',
          }),
          publish: expect.objectContaining({
            metadata: expect.objectContaining({
              sourceReferenceId: 'source-ref-1',
              sourceUrl: 'https://x.com/builderx/status/1',
              trendId: 'trend-1',
            }),
            platform: 'twitter',
          }),
          skillSlug: 'trend-remix',
        }),
        isDeleted: false,
        organizationId: 'org-1',
        status: ContentRunStatus.PENDING,
      },
    });
    expect(result).toMatchObject({
      brief: expect.objectContaining({
        evidence: expect.arrayContaining([
          'AI agents are getting embedded directly into content workflows.',
        ]),
        sourceUrl: 'https://x.com/builderx/status/1',
      }),
      id: 'run-1',
      organizationId: 'org-1',
      skillSlug: 'trend-remix',
      status: ContentRunStatus.PENDING,
    });
  });

  it('patches a run by merging lifecycle fields into existing config', async () => {
    const patch: UpdateContentRunInput = {
      analyticsSummary: {
        metadata: { window: '24h' },
        summary: 'Variant B is now winning',
        winningVariantId: 'variant-b',
      },
      creditsUsed: 8,
      status: ContentRunStatus.COMPLETED,
    };
    contentRun.findFirst.mockResolvedValue(makeRun());
    contentRun.update.mockResolvedValue(
      makeRun({
        config: { ...baseConfig, ...patch },
        status: ContentRunStatus.COMPLETED,
      }),
    );

    const result = await service.patchRun('org-1', 'run-1', patch);

    expect(contentRun.findFirst).toHaveBeenCalledWith({
      where: { id: 'run-1', isDeleted: false, organizationId: 'org-1' },
      select: { config: true, contract: true },
    });
    expect(contentRun.update).toHaveBeenCalledWith({
      data: {
        config: expect.objectContaining({
          analyticsSummary: patch.analyticsSummary,
          brief: baseConfig.brief,
          creditsUsed: 8,
          skillSlug: 'content-writing',
          status: ContentRunStatus.COMPLETED,
        }),
        status: ContentRunStatus.COMPLETED,
      },
      where: { id: 'run-1', isDeleted: false, organizationId: 'org-1' },
    });
    expect(result).toMatchObject({
      analyticsSummary: patch.analyticsSummary,
      brief: baseConfig.brief,
      creditsUsed: 8,
      id: 'run-1',
      organizationId: 'org-1',
      skillSlug: 'content-writing',
      status: ContentRunStatus.COMPLETED,
    });
  });

  it('throws when patching a missing scoped run', async () => {
    contentRun.findFirst.mockResolvedValue(null);

    await expect(
      service.patchRun('org-1', 'missing-run', {
        status: ContentRunStatus.FAILED,
      }),
    ).rejects.toThrow(NotFoundException);
    expect(contentRun.update).not.toHaveBeenCalled();
  });

  it.each([
    [
      'patch',
      (s: ContentRunsService) =>
        s.patchRun('org-1', 'run-1', { status: ContentRunStatus.FAILED }),
    ],
    ['remix', (s: ContentRunsService) => s.createRemixPack('org-1', 'run-1')],
  ])('refuses a generic %s of a storyboard run', async (_name, write) => {
    contentRun.findFirst.mockResolvedValue(
      makeRun({ contract: 'storyboard-run' }),
    );

    await expect(write(service)).rejects.toBeInstanceOf(ConflictException);
    expect(contentRun.update).not.toHaveBeenCalled();
  });

  it('creates a remix pack under the existing content run config', async () => {
    contentRun.findFirst.mockResolvedValue(
      makeRun({
        config: {
          brief: {
            angle: 'AI workflow proof',
            hypothesis: 'Show the operator workflow behind the result.',
          },
          input: { platform: 'twitter' },
          publish: { metadata: {}, platform: 'twitter' },
          variants: [
            {
              id: 'post-thread',
              metadata: {},
              platform: 'twitter',
              type: 'text',
            },
          ],
        },
      }),
    );
    contentRun.update.mockResolvedValue(
      makeRun({
        config: {
          brief: {
            angle: 'AI workflow proof',
            hypothesis: 'Show the operator workflow behind the result.',
          },
          input: { platform: 'twitter' },
          publish: { metadata: {}, platform: 'twitter' },
          variants: [
            {
              id: 'post-thread',
              metadata: {},
              platform: 'twitter',
              type: 'text',
            },
            {
              format: 'social-image',
              id: 'social-image',
              metadata: { source: 'remix-pack' },
              platform: 'twitter',
              type: 'image',
            },
          ],
        },
      }),
    );

    const result = await service.createRemixPack('org-1', 'run-1');

    expect(contentRun.update).toHaveBeenCalledWith({
      data: {
        config: expect.objectContaining({
          variants: expect.arrayContaining([
            expect.objectContaining({ id: 'post-thread' }),
            expect.objectContaining({
              format: 'social-image',
              id: 'social-image',
              metadata: { source: 'remix-pack' },
              platform: 'twitter',
              type: 'image',
            }),
            expect.objectContaining({ id: 'short-form-video-script' }),
            expect.objectContaining({ id: 'article-newsletter' }),
            expect.objectContaining({ id: 'follow-up-reply' }),
          ]),
        }),
      },
      where: { id: 'run-1', isDeleted: false, organizationId: 'org-1' },
    });
    expect(result).toMatchObject({
      id: 'run-1',
      variants: expect.arrayContaining([
        expect.objectContaining({ id: 'social-image' }),
      ]),
    });
  });

  it('lists one tenant-scoped page of runs and filters skillSlug in the database', async () => {
    contentRun.findMany.mockResolvedValue([makeRun()]);
    contentRun.count.mockResolvedValue(31);

    const result = await service.listByBrand(
      'org-1',
      'brand-1',
      'content-writing',
      ContentRunStatus.PENDING,
      { limit: 15, page: 2, skip: 15 },
    );

    const where = {
      brandId: 'brand-1',
      isDeleted: false,
      organizationId: 'org-1',
      skillSlug: 'content-writing',
      status: ContentRunStatus.PENDING,
    };
    expect(contentRun.findMany).toHaveBeenCalledWith({
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: 15,
      take: 15,
      where,
    });
    expect(contentRun.count).toHaveBeenCalledWith({ where });
    expect(result).toMatchObject({
      hasNextPage: true,
      hasPrevPage: true,
      limit: 15,
      page: 2,
      totalDocs: 31,
      totalPages: 3,
    });
    expect(result.docs).toHaveLength(1);
    expect(result.docs[0]).toMatchObject({
      id: 'run-1',
      organizationId: 'org-1',
      skillSlug: 'content-writing',
    });
  });

  it('omits the optional filters from the page query when none are given', async () => {
    contentRun.findMany.mockResolvedValue([]);
    contentRun.count.mockResolvedValue(0);

    const result = await service.listByBrand(
      'org-1',
      'brand-1',
      undefined,
      undefined,
      { limit: 20, page: 1, skip: 0 },
    );

    expect(contentRun.findMany).toHaveBeenCalledWith({
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: 0,
      take: 20,
      where: { brandId: 'brand-1', isDeleted: false, organizationId: 'org-1' },
    });
    expect(result.docs).toEqual([]);
    expect(result.totalDocs).toBe(0);
  });

  it('hydrates a scoped run by id from its stored config', async () => {
    contentRun.findFirst.mockResolvedValue(makeRun());

    const result = await service.getRunById('org-1', 'run-1');

    expect(contentRun.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'run-1',
        isDeleted: false,
        organizationId: 'org-1',
      },
    });
    expect(result).toMatchObject({
      brandId: 'brand-1',
      brief: baseConfig.brief,
      id: 'run-1',
      organizationId: 'org-1',
      publish: baseConfig.publish,
      skillSlug: 'content-writing',
      status: ContentRunStatus.PENDING,
      variants: baseConfig.variants,
    });
  });

  describe('YouTube runs', () => {
    const youtubeConfig = {
      ...baseConfig,
      input: { platform: 'youtube' },
    };
    const youtubeBrief = {
      platform: 'youtube',
      trendTopic: 'AI strategy',
    } as Parameters<ContentRunsService['createBriefRun']>[2];
    const refused = { response: { code: 'youtube_app_only' }, status: 403 };

    it.each(OUTSIDE_CALLERS)(
      'refuses to open, change or start one for %s',
      (_caller, origin) =>
        runWithActionOrigin(origin, async () => {
          contentRun.findFirst.mockResolvedValue(
            makeRun({ config: youtubeConfig }),
          );

          await expect(
            service.getRunById('org-1', 'run-1'),
          ).rejects.toMatchObject(refused);
          await expect(
            service.patchRun('org-1', 'run-1', { creditsUsed: 1 }),
          ).rejects.toMatchObject(refused);
          await expect(
            service.createRemixPack('org-1', 'run-1'),
          ).rejects.toMatchObject(refused);
          await expect(
            service.createBriefRun('org-1', 'brand-1', youtubeBrief),
          ).rejects.toMatchObject(refused);
          expect(contentRun.update).not.toHaveBeenCalled();
          expect(contentRun.create).not.toHaveBeenCalled();
        }),
    );

    it.each(OUTSIDE_CALLERS)(
      'refuses a patch from %s that aims a run at YouTube',
      (_caller, origin) =>
        runWithActionOrigin(origin, async () => {
          contentRun.findFirst.mockResolvedValue(makeRun());

          await expect(
            service.patchRun('org-1', 'run-1', {
              publish: { metadata: {}, platform: 'youtube' },
            }),
          ).rejects.toMatchObject(refused);
          expect(contentRun.update).not.toHaveBeenCalled();
        }),
    );

    it.each(OUTSIDE_CALLERS)(
      'leaves them out of the page and its count for %s',
      (_caller, origin) =>
        runWithActionOrigin(origin, async () => {
          contentRun.findMany.mockResolvedValue([]);
          contentRun.count.mockResolvedValue(0);

          await service.listByBrand('org-1', 'brand-1', undefined, undefined, {
            limit: 20,
            page: 1,
            skip: 0,
          });

          const where = {
            ...visibleContentRunWhere({ brandId: 'brand-1' }),
            isDeleted: false,
            organizationId: 'org-1',
          };
          expect(contentRun.findMany).toHaveBeenCalledWith(
            expect.objectContaining({ where }),
          );
          expect(contentRun.count).toHaveBeenCalledWith({ where });
        }),
    );

    it.each(IN_APP_CALLERS)('opens one for %s', (_caller, origin) =>
      runWithActionOrigin(origin, async () => {
        contentRun.findFirst.mockResolvedValue(
          makeRun({ config: youtubeConfig }),
        );

        await expect(
          service.getRunById('org-1', 'run-1'),
        ).resolves.toMatchObject({ input: { platform: 'youtube' } });
      }),
    );
  });
});
