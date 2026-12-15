import { NotFoundException } from '@api/exceptions/not-found.exception';
import { RetiredModelException } from '@api/helpers/exceptions/retired-model/retired-model.exception';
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
}: {
  brand?: Record<string, unknown> | null;
  inactive?: string[];
  organization?: Record<string, unknown> | null;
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
  const logger = { warn: vi.fn() };
  return {
    logger,
    prisma,
    router,
    service: new MediaTaskModelService(
      router as never,
      prisma as never,
      logger as never,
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
});
