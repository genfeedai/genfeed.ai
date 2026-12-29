import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { OUTSIDE_CALLERS } from '@api/action-origin/youtube-app-only.testing';
import { BrandRemixRunPlanningService } from '@api/collections/content-runs/services/brand-remix-run-planning.service';
import type { StoryboardRunCapabilitiesService } from '@api/collections/content-runs/services/storyboard-run-capabilities.service';
import { StoryboardRunStoreService } from '@api/collections/content-runs/services/storyboard-run-store.service';
import { StoryboardRunsService } from '@api/collections/content-runs/services/storyboard-runs.service';
import { StoryboardSourceService } from '@api/collections/content-runs/services/storyboard-source.service';
import { visibleContentRunWhere } from '@api/collections/content-runs/utils/youtube-content-run.util';
import type { StoryboardRunConfig } from '@genfeedai/contracts/api-types/contracts/storyboard-run.contract';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it, vi } from 'vitest';

const input = {
  clientRequestId: 'd160833e-d602-4617-a21b-721eb9aa7da8',
  source: { kind: 'brief', brief: '', seedImageAssetId: 'image-1' },
};
function setup() {
  let saved: {
    id: string;
    brandId: string;
    organizationId: string;
    createdAt: Date;
    updatedAt: Date;
    config: StoryboardRunConfig;
  } | null = null;
  const create = vi.fn(
    async ({ data }: { data: { config: StoryboardRunConfig } }) => {
      saved = {
        ...data,
        id: 'run-1',
        organizationId: 'org-1',
        brandId: 'brand-1',
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      return saved;
    },
  );
  const findFirst = vi.fn(async () => saved);
  const transaction = { contentRun: { findFirst, create } };
  const prisma = {
    $transaction: vi.fn(
      async (work: (client: typeof transaction) => Promise<unknown>) =>
        work(transaction),
    ),
  };
  const planning = {
    resolveBrandContext: vi.fn(async () => ({
      brandKit: { references: [], products: [], logos: [], avatars: [] },
    })),
  };
  const source = {
    resolve: vi.fn(async () => ({
      selector: input.source,
      capturedAt: new Date().toISOString(),
    })),
    validatePlanAssets: vi.fn(async () => undefined),
  };
  const service = new StoryboardRunsService(
    asPrismaService(prisma),
    planning as unknown as BrandRemixRunPlanningService,
    source as unknown as StoryboardSourceService,
    {} as StoryboardRunStoreService,
    {} as StoryboardRunCapabilitiesService,
    { warn: vi.fn() } as never,
    {} as never,
  );
  return { service, prisma, planning, source, create, findFirst };
}
describe('Durable storyboard creation', () => {
  it('identifies the invalid request field in the bad request message', async () => {
    const { service } = setup();
    await expect(
      service.create('org-1', 'brand-1', 'user-1', {
        ...input,
        clientRequestId: 'invalid',
      }),
    ).rejects.toMatchObject({
      message: expect.stringMatching(/^clientRequestId: .+/),
      status: 400,
    });
  });

  it('saves a seeded image shell without paid work or invented action/duration', async () => {
    const { service, prisma } = setup();
    const run = await service.create('org-1', 'brand-1', 'user-1', input);
    expect(run.config.origin).toBe('native');
    if (run.config.origin !== 'native')
      throw new Error('Expected native draft');
    expect(run.config.plan.runtimeBudgetSeconds).toBeNull();
    expect(run.config.plan.shots[0]).toMatchObject({
      action: '',
      durationSeconds: null,
      stillAssetId: 'image-1',
      stillFreshness: 'stale',
    });
    expect(run.config.plan.cast).toEqual([]);
    expect(run.config.quote).toBeUndefined();
    expect(run.config.scenePipeline).toBeUndefined();
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: 'Serializable',
    });
  });
  it('lays a long-form brief out landscape with an empty segment plan', async () => {
    const { service } = setup();
    const run = await service.create('org-1', 'brand-1', 'user-1', {
      clientRequestId: '5f0c9a8e-1d2b-4c3d-9e4f-0a1b2c3d4e5f',
      source: { kind: 'brief', brief: 'A voice note.', length: 'long_form' },
    });
    if (run.config.origin !== 'native')
      throw new Error('Expected native draft');
    expect(run.config.plan.format).toBe('16:9');
    expect(run.config.plan.longForm?.segments).toEqual([]);
  });
  it('starts a faceless long-form brief vertical with a voice and no avatar', async () => {
    const { service, source } = setup();
    const run = await service.create('org-1', 'brand-1', 'user-1', {
      clientRequestId: '6a1d0b9f-2e3c-4d4e-8f50-1b2c3d4e5f60',
      source: { kind: 'brief', brief: 'A voice note.', length: 'long_form' },
      faceless: { voiceId: 'voice-1' },
    });
    if (run.config.origin !== 'native')
      throw new Error('Expected native draft');
    const { plan } = run.config;
    expect(plan.format).toBe('9:16');
    expect(plan.cast).toHaveLength(1);
    expect(plan.cast[0]).toMatchObject({
      voiceId: 'voice-1',
      name: 'Presenter',
    });
    expect(plan.cast[0]?.avatarAssetId).toBeUndefined();
    expect(plan.longForm).toMatchObject({
      isFaceless: true,
      presenterId: plan.cast[0]?.id,
      segments: [],
    });
    // The voice is checked like any other asset a plan names.
    expect(source.validatePlanAssets).toHaveBeenCalledWith(
      'org-1',
      'brand-1',
      expect.objectContaining({ cast: plan.cast }),
    );
  });
  it('lets a faceless video choose its shape', async () => {
    const { service } = setup();
    const run = await service.create('org-1', 'brand-1', 'user-1', {
      clientRequestId: '7b2e1c0a-3f4d-4e5f-9a61-2c3d4e5f6a71',
      source: { kind: 'brief', brief: 'A voice note.', length: 'long_form' },
      faceless: { voiceId: 'voice-1', format: '16:9' },
    });
    if (run.config.origin !== 'native')
      throw new Error('Expected native draft');
    expect(run.config.plan.format).toBe('16:9');
  });
  it('refuses a faceless video that is not a long-form brief', async () => {
    const { service, create } = setup();
    await expect(
      service.create('org-1', 'brand-1', 'user-1', {
        ...input,
        faceless: { voiceId: 'voice-1' },
      }),
    ).rejects.toThrow('Only a long-form brief can be a faceless video');
    expect(create).not.toHaveBeenCalled();
  });
  it('replays identical intent without re-resolving source or changed defaults', async () => {
    const { service, planning, source, create } = setup();
    const first = await service.create('org-1', 'brand-1', 'user-1', input);
    planning.resolveBrandContext.mockRejectedValue(
      new Error('Changed defaults'),
    );
    const retry = await service.create('org-1', 'brand-1', 'user-1', {
      source: { seedImageAssetId: 'image-1', brief: '', kind: 'brief' },
      clientRequestId: input.clientRequestId,
    });
    expect(retry).toEqual(first);
    expect(create).toHaveBeenCalledTimes(1);
    expect(source.resolve).toHaveBeenCalledTimes(1);
  });
  it('rejects different submitted intent under the same creation identity', async () => {
    const { service, create } = setup();
    await service.create('org-1', 'brand-1', 'user-1', input);
    await expect(
      service.create('org-1', 'brand-1', 'user-1', {
        ...input,
        source: { ...input.source, brief: 'Different intent' },
      }),
    ).rejects.toThrow('different storyboard');
    expect(create).toHaveBeenCalledTimes(1);
  });
  it.each(OUTSIDE_CALLERS)(
    'does not replay a YouTube storyboard to %s',
    async (_caller, origin) => {
      const { service, findFirst } = setup();
      await service.create('org-1', 'brand-1', 'user-1', input);
      const saved = await findFirst();
      Object.assign(saved?.config.sourceSnapshot ?? {}, {
        platform: 'youtube',
      });

      await expect(
        runWithActionOrigin(origin, () =>
          service.create('org-1', 'brand-1', 'user-1', input),
        ),
      ).rejects.toMatchObject({
        response: { code: 'youtube_app_only' },
        status: 403,
      });
    },
  );
  it('scopes lookup to org, brand, canonical user ID, live record and request UUID', async () => {
    const { service, findFirst } = setup();
    await service.create('org-1', 'brand-1', 'user-1', input);
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: 'org-1',
          brandId: 'brand-1',
          isDeleted: false,
          clientRequestId: input.clientRequestId,
          contract: 'storyboard-run',
          createdByUserId: 'user-1',
        }),
      }),
    );
  });
  it('retries serialization conflicts rather than creating a second run', async () => {
    const { service, prisma, create } = setup();
    prisma.$transaction.mockRejectedValueOnce(
      Object.assign(new Error('Conflict'), { code: 'P2034' }),
    );
    await service.create('org-1', 'brand-1', 'user-1', input);
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    expect(create).toHaveBeenCalledTimes(1);
  });
});

describe('Storyboard run list', () => {
  const nativeConfig = {
    origin: 'native' as const,
    contract: 'storyboard-run' as const,
    version: 1 as const,
    revision: 1,
    state: 'storyboard' as const,
    clientRequestId: 'd160833e-d602-4617-a21b-721eb9aa7da8',
    createdByUserId: 'user-1',
    submittedInputHash: 'a'.repeat(64),
    sourceSnapshot: {
      selector: { kind: 'brief' as const, brief: 'A product' },
      capturedAt: '2026-09-30T12:00:00.000Z',
    },
    plan: {
      videoModelKey: null,
      title: 'Valid',
      logline: '',
      format: '9:16' as const,
      runtimeBudgetSeconds: 10,
      cast: [],
      styleReferenceAssetIds: [],
      shots: [
        {
          id: 'shot-1',
          ordinal: 1,
          action: 'Action',
          onScreenSpeaker: false,
          durationSeconds: 5,
          stillFreshness: 'fresh' as const,
          stillAssetId: 'image-1',
          transition: 'cut' as const,
        },
      ],
    },
  };

  it('returns valid neighbors when one stored config is malformed', async () => {
    const warn = vi.fn();
    const findMany = vi.fn(async () => [
      {
        id: 'run-valid',
        brandId: 'brand-1',
        config: nativeConfig,
        updatedAt: new Date('2026-09-30T12:00:00.000Z'),
      },
      {
        id: 'run-bad',
        brandId: 'brand-1',
        config: { contract: 'storyboard-run', broken: true },
        updatedAt: new Date('2026-09-30T11:00:00.000Z'),
      },
      {
        id: 'run-valid-2',
        brandId: 'brand-1',
        config: {
          ...nativeConfig,
          clientRequestId: 'e160833e-d602-4617-a21b-721eb9aa7da8',
          plan: { ...nativeConfig.plan, title: 'Also valid' },
        },
        updatedAt: new Date('2026-09-30T10:00:00.000Z'),
      },
    ]);
    const service = new StoryboardRunsService(
      { contentRun: { findMany } } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { warn } as never,
      {} as never,
    );

    const summaries = await service.list('org-1', 'brand-1', {});

    expect(summaries.map((item) => item.id)).toEqual([
      'run-valid',
      'run-valid-2',
    ]);
    expect(warn).toHaveBeenCalledWith(
      'Skipping malformed storyboard run in list',
      expect.objectContaining({
        brandId: 'brand-1',
        organizationId: 'org-1',
        runId: 'run-bad',
      }),
    );
  });

  it('narrows the list to plan titles that match the search', async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const service = new StoryboardRunsService(
      { contentRun: { findMany } } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { warn: vi.fn() } as never,
      {} as never,
    );

    await service.list('org-1', 'brand-1', { search: ' hook ' });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            {
              config: {
                mode: 'insensitive',
                path: ['plan', 'title'],
                string_contains: 'hook',
              },
            },
          ],
          brandId: 'brand-1',
          contract: 'storyboard-run',
          isDeleted: false,
          organizationId: 'org-1',
        },
      }),
    );
  });

  it.each(OUTSIDE_CALLERS)(
    'leaves YouTube storyboards out of the list for %s',
    (_caller, origin) =>
      runWithActionOrigin(origin, async () => {
        const findMany = vi.fn().mockResolvedValue([]);
        const service = new StoryboardRunsService(
          { contentRun: { findMany } } as never,
          {} as never,
          {} as never,
          {} as never,
          {} as never,
          { warn: vi.fn() } as never,
          {} as never,
        );

        await service.list('org-1', 'brand-1', {});

        expect(findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: {
              ...visibleContentRunWhere({
                brandId: 'brand-1',
                contract: 'storyboard-run',
              }),
              isDeleted: false,
              organizationId: 'org-1',
            },
          }),
        );
      }),
  );
});
