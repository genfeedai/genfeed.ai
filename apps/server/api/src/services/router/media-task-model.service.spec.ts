import { NotFoundException } from '@api/exceptions/not-found.exception';
import { RetiredModelException } from '@api/helpers/exceptions/retired-model/retired-model.exception';
import { testConversationModelChoice } from '@api/services/router/conversation-model-choice.fixture';
import { MediaTaskModelService } from '@api/services/router/media-task-model.service';
import { ModelCategory } from '@genfeedai/contracts';
import { describe, expect, it, vi } from 'vitest';

interface ResolveRequest {
  candidates?: string[];
  category: ModelCategory;
  eligibleModelKeys?: string[];
}

function rows(owner: string) {
  return {
    defaultImageEditModel: `${owner}/image-edit`,
    defaultImageModel: `${owner}/image`,
    defaultImageToVideoModel: `${owner}/image-to-video`,
    defaultMusicModel: `${owner}/music`,
    defaultVideoModel: `${owner}/video`,
    defaultVoiceModel: `${owner}/voice`,
  };
}

function setup({
  brand = null,
  inactive = [],
  organization = null,
  personal = null,
  picks = {},
}: {
  brand?: Record<string, unknown> | null;
  inactive?: string[];
  organization?: Record<string, unknown> | null;
  personal?: Record<string, string> | null;
  picks?: Parameters<typeof testConversationModelChoice>[0];
} = {}) {
  const prisma = {
    brand: { findFirst: vi.fn().mockResolvedValue(brand) },
    organizationSetting: { findFirst: vi.fn().mockResolvedValue(organization) },
  };
  const router = {
    resolveModelKey: vi.fn(async (request: ResolveRequest) => {
      const key = request.candidates?.find(
        (candidate) =>
          !inactive.includes(candidate) &&
          (request.eligibleModelKeys?.includes(candidate) ?? true),
      );
      return key
        ? { key, source: 'candidate' }
        : { key: 'registry/default', source: 'registry-default' };
    }),
  };
  const personalDefaultModel = {
    find: vi.fn(
      async (
        field: string,
        { userId }: { userId?: string | null },
      ): Promise<string | undefined> =>
        userId === 'user-1' ? personal?.[field] : undefined,
    ),
  };
  const logger = { warn: vi.fn() };
  return {
    logger,
    personalDefaultModel,
    prisma,
    router,
    service: new MediaTaskModelService(
      router as never,
      prisma as never,
      logger as never,
      personalDefaultModel as never,
      testConversationModelChoice(picks),
    ),
  };
}

const scope = { brandId: 'brand-1', organizationId: 'org-1' };
const TASKS = [
  ['image', ModelCategory.IMAGE],
  ['image-edit', ModelCategory.IMAGE_EDIT],
  ['video', ModelCategory.VIDEO],
  ['image-to-video', ModelCategory.VIDEO],
  ['voice', ModelCategory.VOICE],
  ['music', ModelCategory.MUSIC],
] as const;

describe('MediaTaskModelService', () => {
  it.each(TASKS)('uses the brand default for %s', async (task, category) => {
    const { router, service } = setup({
      brand: rows('brand'),
      organization: rows('org'),
    });
    await expect(service.savedDefault(task, scope)).resolves.toBe(
      `brand/${task}`,
    );
    expect(router.resolveModelKey.mock.calls[0]?.[0].category).toBe(category);
  });

  it.each(TASKS)(
    'uses the organization default for %s when the brand inherits',
    async (task) => {
      const { service } = setup({
        brand: { defaultImageModel: '', defaultVideoModel: null },
        organization: rows('org'),
      });
      await expect(service.savedDefault(task, scope)).resolves.toBe(
        `org/${task}`,
      );
    },
  );

  it('returns nothing when no default is saved', async () => {
    const { router, service } = setup({ brand: {}, organization: {} });
    await expect(service.savedDefault('image', scope)).resolves.toBeUndefined();
    expect(router.resolveModelKey).not.toHaveBeenCalled();
  });

  it('passes over a brand default that is no longer available', async () => {
    const { service } = setup({
      brand: rows('brand'),
      inactive: ['brand/video'],
      organization: rows('org'),
    });
    await expect(service.savedDefault('video', scope)).resolves.toBe(
      'org/video',
    );
  });

  it('never answers with the registry default, and says why', async () => {
    const { logger, service } = setup({ organization: rows('org') });
    await expect(
      service.savedDefault('voice', {
        ...scope,
        eligibleModelKeys: ['heygen/voice'],
      }),
    ).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalled();
  });

  it('treats an empty category as nothing saved', async () => {
    const { router, service } = setup({ organization: rows('org') });
    router.resolveModelKey.mockRejectedValue(new NotFoundException('Model'));
    await expect(service.savedDefault('music', scope)).resolves.toBeUndefined();
  });

  it('reports a retired default instead of swapping it', async () => {
    const { router, service } = setup({ organization: rows('org') });
    router.resolveModelKey.mockRejectedValue(
      Object.create(RetiredModelException.prototype),
    );
    await expect(service.savedDefault('image', scope)).rejects.toBeInstanceOf(
      RetiredModelException,
    );
  });

  it('never uses the saved default of a brand of another organization', async () => {
    const { prisma, service } = setup({ organization: rows('org') });
    prisma.brand.findFirst.mockImplementation(
      async ({ where }: { where: { id?: string; organizationId?: string } }) =>
        where.id === 'foreign-brand' &&
        (where.organizationId ?? 'org-2') === 'org-2'
          ? rows('foreign')
          : null,
    );
    await expect(
      service.savedDefault('image', { ...scope, brandId: 'foreign-brand' }),
    ).resolves.toBe('org/image');
  });

  it('reads the brand inside the organization only', async () => {
    const { prisma, service } = setup();
    await service.savedDefault('image', scope);
    expect(prisma.brand.findFirst.mock.calls[0]?.[0].where).toMatchObject({
      id: 'brand-1',
      organizationId: 'org-1',
    });
    expect(
      prisma.organizationSetting.findFirst.mock.calls[0]?.[0].where,
    ).toEqual({ organizationId: 'org-1' });
  });

  it('reads nothing without an organization', async () => {
    const { prisma, service } = setup({ organization: rows('org') });
    await expect(
      service.savedDefault('image', { brandId: 'brand-1' }),
    ).resolves.toBeUndefined();
    expect(prisma.brand.findFirst).not.toHaveBeenCalled();
    expect(prisma.organizationSetting.findFirst).not.toHaveBeenCalled();
  });

  describe('the model picked in the conversation', () => {
    const saved = {
      brand: rows('brand'),
      organization: rows('org'),
      personal: rows('mine'),
      picks: {
        image: 'picked/image',
        video: 'picked/video',
        voice: 'picked/voice',
      },
    };
    const inThread = { ...scope, threadId: 'thread-1', userId: 'user-1' };

    it.each([
      ['image', 'picked/image'],
      ['video', 'picked/video'],
      ['image-to-video', 'picked/video'],
      ['voice', 'picked/voice'],
    ] as const)('runs %s ahead of every saved default', async (task, model) => {
      const { service } = setup(saved);
      await expect(service.savedDefault(task, inThread)).resolves.toBe(model);
      await expect(service.personalDefault(task, inThread)).resolves.toBe(
        model,
      );
    });

    it('also runs for work the agent starts in the conversation', async () => {
      const { service } = setup(saved);
      await expect(
        service.savedDefault('image', { ...scope, threadId: 'thread-1' }),
      ).resolves.toBe('picked/image');
    });

    it.each(['image-edit', 'music'] as const)(
      'leaves %s on its saved default',
      async (task) => {
        const { service } = setup(saved);
        await expect(service.savedDefault(task, inThread)).resolves.toBe(
          `mine/${task}`,
        );
      },
    );

    it('keeps a model or Auto named by the request', async () => {
      const { service } = setup(saved);
      const user = {
        organizationId: 'org-1',
        threadId: 'thread-1',
        userId: 'user-1',
      };
      await expect(
        service.withPersonalDefault('image', user, { model: 'named/image' }),
      ).resolves.toEqual({ model: 'named/image' });
      await expect(
        service.withPersonalDefault('image', user, { autoSelectModel: true }),
      ).resolves.toEqual({ autoSelectModel: true });
      await expect(
        service.withPersonalDefault('image', user, {}),
      ).resolves.toEqual({ model: 'picked/image' });
    });
  });

  describe("a member's own default", () => {
    const mine = { ...scope, userId: 'user-1' };
    const user = { organizationId: 'org-1', userId: 'user-1' };

    it.each(TASKS)(
      'runs %s on it ahead of the brand and organization',
      async (task, category) => {
        const { router, service } = setup({
          brand: rows('brand'),
          organization: rows('org'),
          personal: rows('mine'),
        });
        await expect(service.savedDefault(task, mine)).resolves.toBe(
          `mine/${task}`,
        );
        expect(router.resolveModelKey.mock.calls[0]?.[0].category).toBe(
          category,
        );
      },
    );

    it.each(TASKS)(
      'leaves %s on the brand default for shared and scheduled work',
      async (task) => {
        const { service } = setup({
          brand: rows('brand'),
          personal: rows('mine'),
        });
        await expect(service.savedDefault(task, scope)).resolves.toBe(
          `brand/${task}`,
        );
      },
    );

    it('falls through to the brand default when it cannot run the request', async () => {
      const { service } = setup({
        brand: rows('brand'),
        inactive: ['mine/image'],
        personal: rows('mine'),
      });
      await expect(service.savedDefault('image', mine)).resolves.toBe(
        'brand/image',
      );
    });

    it.each(['image', 'video', 'image-to-video', 'music', 'voice'] as const)(
      'fills a %s request that names no model',
      async (task) => {
        const { service } = setup({ personal: rows('mine') });
        await expect(
          service.withPersonalDefault(task, user, { text: 'Hi' }),
        ).resolves.toEqual({ model: `mine/${task}`, text: 'Hi' });
      },
    );

    it('fills an edit that names no model', async () => {
      const { service } = setup({ personal: rows('mine') });
      await expect(
        service.withPersonalEditDefault(user, {}),
      ).resolves.toMatchObject({ model: 'mine/image-edit' });
    });

    it('keeps a named model and Auto', async () => {
      const { service } = setup({ personal: rows('mine') });
      for (const request of [{ model: 'named' }, { autoSelectModel: true }]) {
        await expect(
          service.withPersonalDefault('image', user, request),
        ).resolves.toBe(request);
        await expect(
          service.withPersonalEditDefault(user, request),
        ).resolves.toBe(request);
      }
    });

    it('leaves the request alone when it is unset or cannot run it', async () => {
      const request = { text: 'Hi' };
      await expect(
        setup({ brand: rows('brand') }).service.withPersonalDefault(
          'voice',
          user,
          request,
        ),
      ).resolves.toBe(request);
      await expect(
        setup({ personal: rows('mine') }).service.withPersonalDefault(
          'voice',
          user,
          request,
          ['other/voice'],
        ),
      ).resolves.toBe(request);
    });
  });
});
