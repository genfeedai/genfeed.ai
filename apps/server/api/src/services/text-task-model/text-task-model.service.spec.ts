import { TextTaskModelService } from '@api/services/text-task-model/text-task-model.service';
import { LLM_DEFAULTS } from '@genfeedai/contracts/constants';
import { describe, expect, it, vi } from 'vitest';

interface SavedRows {
  brand?: Record<string, unknown> | null;
  organization?: Record<string, unknown> | null;
  personal?: Record<string, string>;
}

function setup({
  brand = null,
  organization = null,
  personal = {},
}: SavedRows = {}) {
  const prisma = {
    brand: { findFirst: vi.fn().mockResolvedValue(brand) },
    model: {
      findMany: vi.fn(async ({ where }: { where: { key: { in: string[] } } }) =>
        where.key.in.filter((key) => key === 'x/ocr').map((key) => ({ key })),
      ),
    },
    organizationSetting: { findFirst: vi.fn().mockResolvedValue(organization) },
  };
  const registry = {
    resolveModelKey: vi.fn(async (key?: string) => key),
  };
  const personalDefaultModel = {
    find: vi.fn(
      async (
        field: string,
        { userId }: { userId?: string | null },
      ): Promise<string | undefined> => (userId ? personal[field] : undefined),
    ),
  };
  return {
    prisma,
    registry,
    service: new TextTaskModelService(
      registry as never,
      prisma as never,
      personalDefaultModel as never,
    ),
  };
}

const scope = { brandId: 'brand-1', organizationId: 'org-1' };
const brand = {
  agentConfig: {
    platformOverrides: { twitter: { defaultModel: 'x/platform' } },
  },
  defaultCopywritingModel: 'x/brand-copy',
  defaultRewritingModel: 'x/brand-rewrite',
};
const organization = {
  defaultCopywritingModel: 'x/org-copy',
  defaultRewritingModel: 'x/org-rewrite',
};

describe('TextTaskModelService', () => {
  it.each([
    ['copywriting', 'x/brand-copy'],
    ['rewriting', 'x/brand-rewrite'],
  ] as const)('runs %s on the brand default', async (task, expected) => {
    const { service } = setup({ brand, organization });
    await expect(service.resolve(task, scope)).resolves.toBe(expected);
  });

  it.each([
    ['copywriting', 'x/org-copy'],
    ['rewriting', 'x/org-rewrite'],
  ] as const)(
    'runs %s on the organization default when the brand inherits',
    async (task, expected) => {
      const { service } = setup({
        brand: { defaultCopywritingModel: '', defaultRewritingModel: null },
        organization,
      });
      await expect(service.resolve(task, scope)).resolves.toBe(expected);
    },
  );

  it.each([
    ['copywriting', LLM_DEFAULTS.contentWriting],
    ['rewriting', LLM_DEFAULTS.productTextFallback],
  ] as const)(
    'runs %s on the system default when nothing is saved',
    async (task, expected) => {
      const { service } = setup();
      await expect(service.resolve(task, scope)).resolves.toBe(expected);
    },
  );

  it('runs the model behind a saved result, for the brand, organization and member', async () => {
    const draft = { defaultCopywritingModel: 'choice:draft' };
    const finished = { defaultCopywritingModel: 'choice:finished' };

    await expect(
      setup({ brand: draft, organization: finished }).service.resolve(
        'copywriting',
        scope,
      ),
    ).resolves.toBe(LLM_DEFAULTS.productTextFallback);
    await expect(
      setup({ organization: draft }).service.resolve('copywriting', scope),
    ).resolves.toBe(LLM_DEFAULTS.productTextFallback);
    await expect(
      setup({ organization: finished, personal: draft }).service.resolve(
        'copywriting',
        { ...scope, userId: 'user-1' },
      ),
    ).resolves.toBe(LLM_DEFAULTS.productTextFallback);
  });

  it('passes over a saved result that no longer exists', async () => {
    const { service } = setup({
      brand: { defaultCopywritingModel: 'choice:gone' },
      organization,
    });
    await expect(service.resolve('copywriting', scope)).resolves.toBe(
      'x/org-copy',
    );
  });

  it('lets the brand platform override win for copywriting only', async () => {
    const { service } = setup({ brand, organization });
    const onPlatform = { ...scope, platform: 'twitter' };
    await expect(service.resolve('copywriting', onPlatform)).resolves.toBe(
      'x/platform',
    );
    await expect(service.resolve('rewriting', onPlatform)).resolves.toBe(
      'x/brand-rewrite',
    );
  });

  it('lets the model picked for this run win over every default', async () => {
    const { service } = setup({ brand, organization });
    await expect(
      service.resolve('copywriting', {
        ...scope,
        explicit: ' x/picked ',
        platform: 'twitter',
      }),
    ).resolves.toBe('x/picked');
  });

  it('reads the brand and settings of the calling organization only', async () => {
    const { prisma, registry, service } = setup({ brand, organization });
    await service.resolve('copywriting', scope);

    expect(prisma.brand.findFirst.mock.calls[0]?.[0].where).toMatchObject({
      id: 'brand-1',
      organizationId: 'org-1',
    });
    expect(
      prisma.organizationSetting.findFirst.mock.calls[0]?.[0].where,
    ).toEqual({ organizationId: 'org-1' });
    expect(registry.resolveModelKey).toHaveBeenCalledWith(
      'x/brand-copy',
      undefined,
      'org-1',
    );
  });

  it('reads no saved default without an organization', async () => {
    const { prisma, service } = setup({ brand, organization });
    await expect(
      service.resolve('rewriting', { brandId: 'brand-1' }),
    ).resolves.toBe(LLM_DEFAULTS.productTextFallback);
    expect(prisma.brand.findFirst).not.toHaveBeenCalled();
  });

  describe("a member's own default", () => {
    const personal = {
      defaultCopywritingModel: 'x/my-copy',
      defaultRewritingModel: 'x/my-rewrite',
    };

    it.each([
      ['copywriting', 'x/my-copy', 'x/platform'],
      ['rewriting', 'x/my-rewrite', 'x/brand-rewrite'],
    ] as const)(
      'runs %s for the member, and the brand default for shared work',
      async (task, own, shared) => {
        const { service } = setup({ brand, organization, personal });
        const onPlatform = { ...scope, platform: 'twitter' };
        await expect(
          service.resolve(task, { ...onPlatform, userId: 'user-1' }),
        ).resolves.toBe(own);
        await expect(service.resolve(task, onPlatform)).resolves.toBe(shared);
      },
    );

    it('loses to the model picked for this run', async () => {
      const { service } = setup({ personal });
      await expect(
        service.resolve('copywriting', {
          ...scope,
          explicit: 'x/picked',
          userId: 'user-1',
        }),
      ).resolves.toBe('x/picked');
    });
  });

  it.each([
    ['copywriting', 'defaultCopywritingModel', LLM_DEFAULTS.contentWriting],
    ['rewriting', 'defaultRewritingModel', LLM_DEFAULTS.productTextFallback],
  ] as const)(
    'runs %s on the system default when every saved default reads images',
    async (task, field, systemDefault) => {
      const { service } = setup({
        brand: { [field]: 'x/ocr' },
        organization: { [field]: 'x/ocr' },
        personal: { [field]: 'x/ocr' },
      });
      await expect(
        service.resolve(task, { ...scope, userId: 'user-1' }),
      ).resolves.toBe(systemDefault);
    },
  );

  it('passes over a saved image reader for the next default', async () => {
    const { service } = setup({
      brand: { defaultCopywritingModel: 'x/ocr' },
      organization,
    });
    await expect(service.resolve('copywriting', scope)).resolves.toBe(
      'x/org-copy',
    );
  });
});
