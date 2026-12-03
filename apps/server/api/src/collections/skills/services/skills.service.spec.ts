import { BUILT_IN_SKILL_CATALOG } from '@api/collections/skills/constants/skill-validation.constant';
import { configFromInput } from '@api/collections/skills/services/skill-library-mapping';
import { SkillsService } from '@api/collections/skills/services/skills.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { ValidationException } from '@api/exceptions/validation.exception';
import { ByokProviderFactoryService } from '@api/services/byok/byok-provider-factory.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { SkillSurface } from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The catalog only trusts a built-in row whose id matches its entry.
const BUILT_IN_CONTENT_WRITING_SKILL_ID = BUILT_IN_SKILL_CATALOG.find(
  (entry) => entry.slug === 'content-writing',
)?.id as string;

type SkillRow = {
  config: Record<string, unknown>;
  id: string;
  isDeleted: boolean;
  label: string;
  organizationId: string | null;
  ownerKind?: string | null;
  ownerUserId?: string | null;
};

function makeSkillRow(overrides: Partial<SkillRow> = {}): SkillRow {
  return {
    config: {
      isEnabled: true,
      name: 'Hook Writer',
      slug: 'hook-writer',
      source: 'custom',
      status: 'published',
    },
    id: 'skill-1',
    isDeleted: false,
    label: 'Hook Writer',
    organizationId: 'org-1',
    ...overrides,
  };
}

describe('SkillsService', () => {
  const prisma = {
    brand: {
      findFirst: vi.fn(),
    },
    skill: {
      create: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn(),
    },
    skillGrant: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    $executeRaw: vi.fn(),
    $transaction: vi.fn(async (fn: (tx: typeof prisma) => Promise<unknown>) =>
      fn(prisma),
    ),
  };
  const byokProviderFactoryService = { hasProviderAccess: vi.fn() };
  const loggerService = { debug: vi.fn(), error: vi.fn(), warn: vi.fn() };

  const skillPayload = {
    category: 'copywriting' as never,
    channels: ['youtube'] as ['youtube'],
    description: 'Writes hooks',
    modalities: ['text'] as ['text'],
    name: 'Hook Writer',
    slug: 'hook-writer',
    workflowStage: 'creation' as const,
  };

  let service: SkillsService;

  beforeEach(() => {
    vi.clearAllMocks();
    prisma.brand.findFirst.mockResolvedValue({
      agentConfig: { enabledSkills: [] },
      id: 'brand-1',
    });
    prisma.skill.create.mockImplementation(({ data }) =>
      Promise.resolve({
        ...makeSkillRow(),
        ...data,
        config: data.config,
      }),
    );
    prisma.skill.findMany.mockResolvedValue([]);
    prisma.skillGrant.findMany.mockResolvedValue([]);
    prisma.skill.update.mockImplementation(({ data }) =>
      Promise.resolve({ ...makeSkillRow(), config: data.config }),
    );
    service = new SkillsService(
      prisma as unknown as PrismaService,
      byokProviderFactoryService as unknown as ByokProviderFactoryService,
      loggerService as unknown as LoggerService,
    );
  });

  it.each([
    ['create', () => service.createSkill(undefined as never, skillPayload)],
    ['import', () => service.importSkill(undefined as never, skillPayload)],
    [
      'managed install',
      () =>
        service.installManagedSkillPackage(undefined as never, {
          ...skillPayload,
          checksum: 'abc',
          files: [],
          instructions: 'Private instructions',
          version: '1.0.0',
        }),
    ],
    [
      'customize',
      () => service.customizeSkill(undefined as never, 'skill-1', {}),
    ],
    [
      'update',
      () =>
        service.updateSkill(undefined as never, 'skill-1', {
          name: 'Renamed',
        }),
    ],
    ['list', () => service.listAllForOrg(undefined as never)],
    ['available list', () => service.getAvailableForOrg(undefined as never)],
    ['single read', () => service.getSkillById(undefined as never, 'skill-1')],
    [
      'brand assertion',
      () =>
        service.assertBrandSkillEnabled(
          undefined as never,
          'brand-1',
          'hook-writer',
        ),
    ],
    [
      'enabled slugs read',
      () => service.getEnabledSkillSlugs(undefined as never, 'brand-1'),
    ],
    [
      'brand resolution',
      () => service.resolveBrandSkills(undefined as never, 'brand-1'),
    ],
  ])(
    'rejects %s without organization context before data access',
    async (_operation, invoke) => {
      await expect(
        Promise.resolve().then(() => invoke() as unknown as Promise<void>),
      ).rejects.toBeInstanceOf(ValidationException);

      expect(prisma.brand.findFirst).not.toHaveBeenCalled();
      expect(prisma.skill.create).not.toHaveBeenCalled();
      expect(prisma.skill.findFirst).not.toHaveBeenCalled();
      expect(prisma.skill.findMany).not.toHaveBeenCalled();
      expect(prisma.skill.update).not.toHaveBeenCalled();
      expect(
        byokProviderFactoryService.hasProviderAccess,
      ).not.toHaveBeenCalled();
    },
  );

  it.each([true, false])(
    'rejects ambiguous eligible slug identities for explicit=%s',
    async (explicit) => {
      prisma.brand.findFirst.mockResolvedValue({
        agentConfig: {
          enabledSkills: explicit ? [] : ['hook-writer'],
          useDefaultSkills: false,
        },
      });
      prisma.skill.findMany.mockResolvedValue([
        makeSkillRow(),
        makeSkillRow({ id: 'other-skill' }),
      ]);
      await expect(
        service.resolveBrandSkills('org-1', 'brand-1', {
          requestedSlugs: explicit ? ['hook-writer'] : undefined,
        }),
      ).rejects.toThrow('Duplicate skill configuration');
    },
  );

  it('uses workflow-neutral wording for duplicate skill configuration, since this path also serves agent turns', async () => {
    prisma.brand.findFirst.mockResolvedValue({
      agentConfig: { enabledSkills: ['hook-writer'], useDefaultSkills: false },
    });
    prisma.skill.findMany.mockResolvedValue([
      makeSkillRow(),
      makeSkillRow({ id: 'other-skill' }),
    ]);

    await expect(
      service.resolveBrandSkills('org-1', 'brand-1', {}),
    ).rejects.toThrow(
      'Duplicate skill configuration found. Resolve duplicate skill slugs before continuing.',
    );
  });

  it('deduplicates the same canonical row and ignores ineligible duplicate slugs', async () => {
    prisma.brand.findFirst.mockResolvedValue({
      agentConfig: { enabledSkills: ['hook-writer'], useDefaultSkills: false },
    });
    prisma.skill.findMany.mockResolvedValue([
      makeSkillRow(),
      makeSkillRow(),
      makeSkillRow({ id: 'foreign', organizationId: 'org-2' }),
      makeSkillRow({
        id: 'disabled',
        config: { ...makeSkillRow().config, isEnabled: false },
      }),
      makeSkillRow({
        id: 'text',
        config: { ...makeSkillRow().config, modalities: ['text'] },
      }),
    ]);
    const resolved = await service.resolveBrandSkills('org-1', 'brand-1', {
      modality: 'image',
      requestedSlugs: ['hook-writer'],
    });
    expect(resolved.map((entry) => entry.skill.id)).toEqual(['skill-1']);
  });
  it.each([
    {
      modalities: ['multi', 'video', 'text'],
      modality: 'image',
      expected: false,
    },
    {
      modalities: ['multi', 'video', 'text'],
      modality: 'video',
      expected: true,
    },
    {
      modalities: ['multi', 'video', 'text'],
      modality: 'text',
      expected: true,
    },
    {
      modalities: ['multi', 'video', 'text'],
      modality: 'multi',
      expected: true,
    },
    { modalities: ['multi'], modality: 'image', expected: true },
    { modalities: ['image'], modality: 'image', expected: true },
    { modalities: [], modality: 'image', expected: true },
    {
      modalities: ['multi', 'video', 'text'],
      modality: undefined,
      expected: true,
    },
  ])(
    'resolves declared modalities $modalities for $modality: $expected',
    async ({ modalities, modality, expected }) => {
      prisma.brand.findFirst.mockResolvedValue({
        agentConfig: {
          enabledSkills: ['hook-writer'],
          useDefaultSkills: false,
        },
        id: 'brand-1',
      });
      prisma.skill.findMany.mockResolvedValue([
        makeSkillRow({ config: { ...makeSkillRow().config, modalities } }),
      ]);

      const resolved = await service.resolveBrandSkills('org-1', 'brand-1', {
        modality,
      });

      expect(resolved.map((entry) => entry.skill.slug)).toEqual(
        expected ? ['hook-writer'] : [],
      );
      expect(prisma.skill.update).not.toHaveBeenCalled();
    },
  );

  it('rejects provider-ineligible explicit selections', async () => {
    prisma.brand.findFirst.mockResolvedValue({
      agentConfig: { enabledSkills: [], useDefaultSkills: false },
    });
    prisma.skill.findMany.mockResolvedValue([
      makeSkillRow({
        config: { ...makeSkillRow().config, requiredProviders: ['openai'] },
      }),
    ]);
    byokProviderFactoryService.hasProviderAccess.mockResolvedValue(false);
    await expect(
      service.resolveBrandSkills('org-1', 'brand-1', {
        requestedSlugs: ['hook-writer'],
      }),
    ).rejects.toThrow('A selected skill is unavailable');
  });

  it.each([
    { modalities: ['image'], expected: 'image' },
    { modalities: undefined, expected: 'text' },
  ])(
    'resolves a personal scoped draft by slug for its configured or default medium, $expected',
    async ({ modalities, expected }) => {
      const config = configFromInput({
        name: 'Storyboard',
        slug: 'storyboard',
        description: 'Scene brief',
        instructions: 'Describe a scene',
        modalities,
      });
      prisma.skill.findMany.mockResolvedValue([
        makeSkillRow({
          organizationId: null,
          ownerKind: 'user',
          ownerUserId: 'owner-1',
          config,
        }),
      ]);
      const lookup = (modality: string) =>
        service.resolveBrandSkills('org-1', 'brand-1', {
          actorUserId: 'owner-1',
          modality,
          requestedSlugs: ['storyboard'],
        });
      await expect(lookup(expected)).resolves.toMatchObject([
        { skill: { slug: 'storyboard', status: 'draft' } },
      ]);
      await expect(
        lookup(expected === 'text' ? 'image' : 'text'),
      ).rejects.toThrow('A selected skill is unavailable');
    },
  );

  it('adds an accessible library selection to persistent brand skills without changing assignments', async () => {
    prisma.brand.findFirst.mockResolvedValue({
      agentConfig: { enabledSkills: ['hook-writer'], useDefaultSkills: false },
    });
    const library = makeSkillRow({
      id: 'library',
      config: {
        ...makeSkillRow().config,
        slug: 'cinema',
        modalities: ['image'],
      },
    });
    prisma.skill.findMany.mockResolvedValue([makeSkillRow(), library]);
    const resolved = await service.resolveBrandSkills('org-1', 'brand-1', {
      modality: 'image',
      requestedSlugs: ['Cinema', 'cinema'],
    });
    expect(resolved.map((entry) => entry.skill.slug)).toEqual([
      'hook-writer',
      'cinema',
    ]);
    expect(prisma.skill.update).not.toHaveBeenCalled();
  });
  it.each([
    { config: { ...makeSkillRow().config, isEnabled: false } },
    { config: { ...makeSkillRow().config, modalities: ['text'] } },
    { organizationId: 'org-foreign' },
    { isDeleted: true },
  ])(
    'rejects unavailable selected skills without exposing foreign content',
    async (overrides) => {
      prisma.brand.findFirst.mockResolvedValue({
        agentConfig: { enabledSkills: [], useDefaultSkills: false },
      });
      prisma.skill.findMany.mockResolvedValue([makeSkillRow(overrides)]);
      await expect(
        service.resolveBrandSkills('org-1', 'brand-1', {
          modality: 'image',
          requestedSlugs: ['hook-writer'],
        }),
      ).rejects.toThrow('A selected skill is unavailable');
    },
  );
  it('keeps explicitly disabled defaults off while allowing a temporary selection', async () => {
    prisma.brand.findFirst.mockResolvedValue({
      agentConfig: { enabledSkills: [], useDefaultSkills: false },
    });
    prisma.skill.findMany.mockResolvedValue([makeSkillRow()]);
    expect(
      await service.resolveBrandSkills('org-1', 'brand-1', {
        fallbackToDefaultCatalog: true,
      }),
    ).toEqual([]);
    expect(
      (
        await service.resolveBrandSkills('org-1', 'brand-1', {
          requestedSlugs: ['hook-writer'],
        })
      ).map((entry) => entry.skill.slug),
    ).toEqual(['hook-writer']);
  });

  it('flags built-in default skills in the organization catalog', async () => {
    prisma.skill.findMany.mockResolvedValue([
      makeSkillRow({
        config: {
          isBuiltIn: true,
          isEnabled: true,
          name: 'Content Writing',
          slug: 'content-writing',
          source: 'built_in',
          status: 'published',
        },
        id: BUILT_IN_CONTENT_WRITING_SKILL_ID,
        organizationId: null,
      }),
      makeSkillRow(),
    ]);

    const docs = await service.listAllForOrg('org-1');

    expect(docs.map((doc) => [doc.slug, doc.isDefault])).toEqual([
      ['content-writing', true],
      ['hook-writer', false],
    ]);
  });

  it('narrows the catalog to one composer surface', async () => {
    prisma.skill.findMany.mockResolvedValue([
      makeSkillRow({
        config: {
          isEnabled: true,
          modalities: ['image'],
          name: 'Image Prompt Engineer',
          slug: 'image-prompt-engineer',
          source: 'built_in',
          status: 'published',
          workflowStage: 'creation',
        },
        id: 'skill-image',
      }),
      makeSkillRow({
        config: {
          isEnabled: true,
          modalities: ['text'],
          name: 'Hook Writer',
          slug: 'hook-writer',
          source: 'custom',
          status: 'published',
          workflowStage: 'creation',
        },
      }),
    ]);

    const docs = await service.listAllForOrg('org-1', {
      surface: SkillSurface.STUDIO,
    });

    expect(docs.map((doc) => doc.slug)).toEqual(['image-prompt-engineer']);
  });

  it('filters by search, source, modality and stage and sorts by name', async () => {
    const row = (slug: string, name: string, config: Record<string, unknown>) =>
      makeSkillRow({
        config: {
          description: `${name} helper`,
          isEnabled: true,
          modalities: ['text'],
          name,
          slug,
          source: 'custom',
          status: 'published',
          workflowStage: 'creation',
          ...config,
        },
        id: `skill-${slug}`,
      });
    prisma.skill.findMany.mockResolvedValue([
      row('zeta', 'Zeta Caption', {}),
      row('alpha', 'Alpha Caption', {}),
      row('video', 'Video Caption', { modalities: ['video'] }),
      row('multi', 'Multi Caption', { modalities: ['multi'] }),
      row('review', 'Review Caption', { workflowStage: 'review' }),
      row('built', 'Built Caption', { source: 'built_in' }),
    ]);

    const slugs = async (
      options: Parameters<typeof service.listAllForOrg>[1],
    ) => (await service.listAllForOrg('org-1', options)).map((doc) => doc.slug);

    expect(await slugs({ search: 'CAPTION', source: 'custom' })).toEqual([
      'alpha',
      'multi',
      'review',
      'video',
      'zeta',
    ]);
    expect(await slugs({ modality: 'text', stage: 'creation' })).toEqual([
      'alpha',
      'built',
      'multi',
      'zeta',
    ]);
    expect(await slugs({ modality: 'video' })).toEqual(['multi', 'video']);
    expect(await slugs({ stage: 'review' })).toEqual(['review']);
    expect(await slugs({ search: 'nothing matches' })).toEqual([]);
  });

  it('filters by where a skill runs and treats a row without a value as web', async () => {
    const row = (slug: string, config: Record<string, unknown>) =>
      makeSkillRow({
        config: {
          isEnabled: true,
          modalities: ['video'],
          name: slug,
          slug,
          source: 'built_in',
          status: 'published',
          workflowStage: 'creation',
          ...config,
        },
        id: `skill-${slug}`,
      });
    prisma.skill.findMany.mockResolvedValue([
      row('motion-video', { runsOn: 'desktop' }),
      row('clip-editor', { runsOn: 'web' }),
      row('x-thread', {}),
    ]);

    const slugs = async (runsOn?: string) =>
      (await service.listAllForOrg('org-1', { runsOn })).map((doc) => doc.slug);

    expect(await slugs('desktop')).toEqual(['motion-video']);
    expect(await slugs('web')).toEqual(['clip-editor', 'x-thread']);
    expect(await slugs()).toEqual(['clip-editor', 'motion-video', 'x-thread']);
    const [stale] = await service.listAllForOrg('org-1', { runsOn: 'web' });
    expect(stale?.runsOn).toBe('web');
  });

  it('honours a surface persisted on the skill over the inferred one', async () => {
    prisma.skill.findMany.mockResolvedValue([
      makeSkillRow({
        config: {
          isEnabled: true,
          modalities: ['image'],
          name: 'Agent Only',
          slug: 'agent-only',
          source: 'custom',
          status: 'published',
          surfaces: ['agent'],
        },
      }),
    ]);

    expect(
      await service.listAllForOrg('org-1', { surface: SkillSurface.STUDIO }),
    ).toEqual([]);
  });

  it('creates an enabled organization-owned custom skill', async () => {
    await service.createSkill('org-1', skillPayload);

    expect(prisma.skill.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        config: expect.objectContaining({
          isBuiltIn: false,
          isEnabled: true,
          source: 'custom',
          status: 'published',
        }),
        isDeleted: false,
        organizationId: 'org-1',
      }),
    });
  });

  it('installs a managed pack into the organization runtime store', async () => {
    prisma.skill.findFirst.mockResolvedValue(null);

    await service.installManagedSkillPackage('org-1', {
      ...skillPayload,
      checksum: 'a'.repeat(64),
      files: [{ content: 'Private instructions', path: 'SKILL.md' }],
      instructions: 'Private instructions',
      version: '1.0.0',
    });

    expect(prisma.skill.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        config: expect.objectContaining({
          integrity: {
            algorithm: 'sha256',
            checksum: 'a'.repeat(64),
          },
          isBuiltIn: false,
          isEnabled: true,
          source: 'imported',
          sourceListingId: 'skills-pro:hook-writer',
          status: 'published',
          systemPromptTemplate: 'Private instructions',
        }),
        organizationId: 'org-1',
      }),
    });
  });

  it('imports a skill as an enabled organization-owned draft', async () => {
    await service.importSkill('org-1', skillPayload);

    expect(prisma.skill.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        config: expect.objectContaining({
          isBuiltIn: false,
          isEnabled: true,
          source: 'imported',
          status: 'draft',
        }),
        organizationId: 'org-1',
      }),
    });
  });

  it('creates a disabled skill with execution disabled', async () => {
    await service.createSkill('org-1', {
      ...skillPayload,
      status: 'disabled',
    });

    expect(prisma.skill.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        config: expect.objectContaining({
          isEnabled: false,
          status: 'disabled',
        }),
      }),
    });
  });

  it('rejects a client request to create a built-in skill', async () => {
    await expect(
      service.createSkill('org-1', { ...skillPayload, isBuiltIn: true }),
    ).rejects.toBeInstanceOf(ValidationException);

    expect(prisma.skill.create).not.toHaveBeenCalled();
  });

  it('rejects the built-in source even when isBuiltIn is false', async () => {
    await expect(
      service.createSkill('org-1', {
        ...skillPayload,
        isBuiltIn: false,
        source: 'built_in',
      }),
    ).rejects.toBeInstanceOf(ValidationException);

    expect(prisma.skill.create).not.toHaveBeenCalled();
  });

  it('rejects client-created customized provenance without a fork', async () => {
    await expect(
      service.createSkill('org-1', {
        ...skillPayload,
        source: 'customized',
      }),
    ).rejects.toBeInstanceOf(ValidationException);

    expect(prisma.skill.create).not.toHaveBeenCalled();
  });

  it('reserves executable built-in slugs from organization-owned creation', async () => {
    await expect(
      service.createSkill('org-1', {
        ...skillPayload,
        slug: 'content-writing',
      }),
    ).rejects.toBeInstanceOf(ValidationException);

    expect(prisma.skill.create).not.toHaveBeenCalled();
  });

  it('reserves first-party SKILL.md slugs from organization-owned creation', async () => {
    await expect(
      service.createSkill('org-1', {
        ...skillPayload,
        slug: 'image-prompt-engineer',
      }),
    ).rejects.toBeInstanceOf(ValidationException);

    expect(prisma.skill.create).not.toHaveBeenCalled();
  });

  it('reserves executable built-in slugs from customization', async () => {
    prisma.skill.findFirst.mockResolvedValue(makeSkillRow());

    await expect(
      service.customizeSkill('org-1', 'skill-1', {
        slug: 'content-writing',
      }),
    ).rejects.toBeInstanceOf(ValidationException);

    expect(prisma.skill.create).not.toHaveBeenCalled();
  });

  it('validates enabled slugs against built-in and organization skills', async () => {
    const builtIn = BUILT_IN_SKILL_CATALOG[1];
    prisma.skill.findMany.mockResolvedValue([
      makeSkillRow({
        config: {
          isBuiltIn: true,
          isEnabled: true,
          slug: builtIn.slug,
          source: 'built_in',
          status: 'published',
        },
        id: builtIn.id,
        organizationId: null,
      }),
      makeSkillRow({
        config: { slug: 'org-skill' },
        id: 'skill-2',
      }),
    ]);

    await expect(
      service.assertAccessibleSkillSlugs('org-1', [builtIn.slug, 'org-skill']),
    ).resolves.toBeUndefined();

    expect(prisma.skill.findMany).toHaveBeenCalledWith({
      where: {
        AND: [
          { isDeleted: false },
          { isQuarantined: false },
          {
            OR: [
              { organizationId: 'org-1' },
              {
                AND: [
                  { organizationId: null },
                  { config: { equals: true, path: ['isBuiltIn'] } },
                  { config: { equals: 'built_in', path: ['source'] } },
                  {
                    OR: BUILT_IN_SKILL_CATALOG.map(({ id, slug }) => ({
                      AND: [
                        { id },
                        { config: { equals: slug, path: ['slug'] } },
                      ],
                    })),
                  },
                ],
              },
            ],
          },
        ],
      },
    });
  });

  it('does not trust a null-owned custom row as a global catalog skill', async () => {
    prisma.skill.findMany.mockResolvedValue([
      makeSkillRow({ organizationId: null }),
    ]);

    await expect(
      service.assertAccessibleSkillSlugs('org-1', ['hook-writer']),
    ).rejects.toBeInstanceOf(ValidationException);
  });

  it.each([null, [''], ['duplicate', 'duplicate']])(
    'rejects malformed enabled skill slugs at the service boundary: %j',
    async (skillSlugs) => {
      await expect(
        service.assertAccessibleSkillSlugs('org-1', skillSlugs as never),
      ).rejects.toBeInstanceOf(ValidationException);

      expect(prisma.skill.findMany).not.toHaveBeenCalled();
    },
  );

  it('accepts an empty enabled-skill list without querying', async () => {
    await expect(
      service.assertAccessibleSkillSlugs('org-1', []),
    ).resolves.toBeUndefined();

    expect(prisma.skill.findMany).not.toHaveBeenCalled();
  });

  it('rejects a missing, deleted, or foreign enabled skill slug', async () => {
    prisma.skill.findMany.mockResolvedValue([makeSkillRow()]);

    await expect(
      service.assertAccessibleSkillSlugs('org-1', ['foreign-skill']),
    ).rejects.toBeInstanceOf(ValidationException);
  });

  it('reports the accessible defaults while a brand has no explicit selection', async () => {
    prisma.skill.findMany.mockResolvedValue([
      makeSkillRow({
        config: {
          isBuiltIn: true,
          isEnabled: true,
          name: 'Content Writing',
          slug: 'content-writing',
          source: 'built_in',
          status: 'published',
        },
        id: BUILT_IN_CONTENT_WRITING_SKILL_ID,
        organizationId: null,
      }),
    ]);

    await expect(
      service.getBrandSkillSelection('org-1', 'brand-1'),
    ).resolves.toEqual({
      enabledSlugs: ['content-writing'],
      isUsingDefaults: true,
    });
  });

  it('treats an explicit empty selection with defaults off as no skills', async () => {
    prisma.brand.findFirst.mockResolvedValue({
      agentConfig: { enabledSkills: [], useDefaultSkills: false },
      id: 'brand-1',
    });

    await expect(
      service.getBrandSkillSelection('org-1', 'brand-1'),
    ).resolves.toEqual({ enabledSlugs: [], isUsingDefaults: false });
    expect(prisma.skill.findMany).not.toHaveBeenCalled();
  });

  it('ignores the explicit list while defaults are switched on', async () => {
    prisma.brand.findFirst.mockResolvedValue({
      agentConfig: { enabledSkills: ['hook-writer'], useDefaultSkills: true },
      id: 'brand-1',
    });
    prisma.skill.findMany.mockResolvedValue([makeSkillRow()]);

    await expect(
      service.getBrandSkillSelection('org-1', 'brand-1'),
    ).resolves.toEqual({ enabledSlugs: [], isUsingDefaults: true });
  });

  it('filters malformed and inaccessible stored enabled-skill slugs', async () => {
    prisma.brand.findFirst.mockResolvedValue({
      agentConfig: {
        enabledSkills: ['hook-writer', 'foreign-skill', '', 42],
      },
      id: 'brand-1',
    });
    prisma.skill.findMany.mockResolvedValue([makeSkillRow()]);

    await expect(
      service.getEnabledSkillSlugs('org-1', 'brand-1'),
    ).resolves.toEqual(['hook-writer']);

    expect(prisma.brand.findFirst).toHaveBeenCalledWith({
      where: { id: 'brand-1', isDeleted: false, organizationId: 'org-1' },
    });
  });

  it.each([
    { isEnabled: false, status: 'published' },
    { isEnabled: undefined, status: 'published' },
    { isEnabled: true, status: 'disabled' },
  ])('filters non-executable stored skill state: %j', async (state) => {
    prisma.brand.findFirst.mockResolvedValue({
      agentConfig: { enabledSkills: ['hook-writer'] },
      id: 'brand-1',
    });
    prisma.skill.findMany.mockResolvedValue([
      makeSkillRow({ config: { slug: 'hook-writer', ...state } }),
    ]);

    await expect(
      service.getEnabledSkillSlugs('org-1', 'brand-1'),
    ).resolves.toEqual([]);
  });

  it('resolves a reserved slug through its canonical catalog id', async () => {
    const builtIn = BUILT_IN_SKILL_CATALOG[1];
    prisma.skill.findFirst.mockResolvedValue(
      makeSkillRow({
        config: {
          isBuiltIn: true,
          isEnabled: true,
          slug: builtIn.slug,
          source: 'built_in',
          status: 'published',
        },
        id: builtIn.id,
        organizationId: null,
      }),
    );

    await expect(
      service.getSkillById('org-1', builtIn.slug),
    ).resolves.toMatchObject({ id: builtIn.id, slug: builtIn.slug });

    expect(prisma.skill.findFirst).toHaveBeenCalledWith({
      where: expect.objectContaining({ id: builtIn.id }),
    });
    expect(prisma.skill.findMany).not.toHaveBeenCalled();
  });

  it.each([
    { name: 'Renamed' },
    { defaultInstructions: 'Revised instructions' },
    { status: 'disabled' as const },
    { status: 'published' as const },
  ])('preserves untouched configuration when patching %j', async (patch) => {
    const original = makeSkillRow({
      config: {
        ...makeSkillRow().config,
        baseSkillId: 'base-skill',
        category: 'copywriting',
        channels: ['youtube'],
        config: { extension: 'must not replace raw config' },
        defaultInstructions: 'Original instructions',
        files: [{ content: 'Reference', path: 'references/guide.md' }],
        id: 'extension-id',
        integrity: { algorithm: 'sha256', checksum: 'abc' },
        isEnabled: false,
        metadata: { provenance: { revision: 7 } },
        modalities: ['text'],
        organizationId: 'extension-org',
        source: 'customized',
        sourceListingId: 'catalog:hook-writer',
        status: 'disabled',
        surfaces: ['agent'],
        systemPromptTemplate: 'Original template',
        version: '2.0.0',
        workflowStage: 'creation',
      },
    });
    const snapshot = structuredClone(original);
    prisma.skill.findFirst.mockResolvedValue(original);

    const updated = await service.updateSkill('org-1', original.id, patch);

    const expectedConfig = {
      ...original.config,
      ...patch,
      ...('status' in patch ? { isEnabled: patch.status !== 'disabled' } : {}),
    };
    expect(prisma.skill.update).toHaveBeenCalledWith({
      data: {
        config: expectedConfig,
        label: 'name' in patch ? patch.name : original.config.name,
        organizationId: 'org-1',
      },
      where: { id: original.id, isDeleted: false, organizationId: 'org-1' },
    });
    expect(updated).toMatchObject({
      ...expectedConfig,
      config: expectedConfig,
      id: original.id,
      organizationId: 'org-1',
    });
    expect(original).toEqual(snapshot);
  });

  it.each(['built_in', 'custom'] as const)(
    'inherits supported content when forking a %s skill',
    async (source) => {
      const inherited = {
        category: 'copywriting',
        channels: ['youtube'],
        configSchema: { type: 'object' },
        defaultInstructions: 'Write with evidence',
        description: 'Source description',
        files: [{ content: 'Reference', path: 'references/guide.md' }],
        inputSchema: { type: 'string' },
        modalities: ['text'],
        outputSchema: { type: 'string' },
        requiredProviders: ['openai'],
        reviewDefaults: { requireApproval: true },
        sourceListingId: 'catalog:writing',
        surfaces: ['agent'],
        systemPromptTemplate: 'Source template',
        toolOverrides: { search: true },
        version: '2.0.0',
        workflowStage: 'creation',
      };
      const original = makeSkillRow({
        config: {
          ...inherited,
          integrity: { algorithm: 'sha256', checksum: 'abc' },
          isBuiltIn: source === 'built_in',
          isEnabled: false,
          name: 'Source Writer',
          slug: source === 'built_in' ? 'content-writing' : 'source-writer',
          source,
          status: 'disabled',
        },
        id:
          source === 'built_in'
            ? BUILT_IN_CONTENT_WRITING_SKILL_ID
            : 'source-skill',
        organizationId: source === 'built_in' ? null : 'org-1',
      });
      const snapshot = structuredClone(original);
      prisma.skill.findFirst.mockResolvedValue(original);

      const fork = await service.customizeSkill('org-1', original.id, {});

      expect(prisma.skill.create).toHaveBeenCalledWith({
        data: {
          config: expect.objectContaining({
            ...inherited,
            baseSkillId: original.id,
            isBuiltIn: false,
            isEnabled: true,
            name: 'Source Writer Custom',
            slug: expect.stringMatching(
              new RegExp(`^${original.config.slug}--custom-`),
            ),
            source: 'customized',
            status: 'draft',
          }),
          isDeleted: false,
          label: 'Source Writer Custom',
          organizationId: 'org-1',
        },
      });
      expect(fork).toMatchObject({ ...inherited, organizationId: 'org-1' });
      expect(fork.id).not.toBe(original.id);
      expect(fork).toHaveProperty('integrity', undefined);
      expect(
        prisma.skill.create.mock.calls[0][0].data.config.integrity,
      ).toBeUndefined();
      expect(prisma.skill.update).not.toHaveBeenCalled();
      expect(prisma.brand.findFirst).not.toHaveBeenCalled();
      expect(original).toEqual(snapshot);
    },
  );

  it('updates a skill the organization owns', async () => {
    prisma.skill.findFirst.mockResolvedValue(makeSkillRow());

    const updated = await service.updateSkill('org-1', 'skill-1', {
      name: 'Hook Writer v2',
    });

    expect(prisma.skill.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'skill-1', isDeleted: false, organizationId: 'org-1' },
      }),
    );
    expect(updated.name).toBe('Hook Writer v2');
  });

  it('keeps execution state aligned when a skill status changes', async () => {
    prisma.skill.findFirst.mockResolvedValue(makeSkillRow());

    await service.updateSkill('org-1', 'skill-1', {
      status: 'disabled',
    });

    expect(prisma.skill.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          config: expect.objectContaining({
            isEnabled: false,
            status: 'disabled',
          }),
        }),
      }),
    );
  });

  it('rejects a null status before mutating an existing skill', async () => {
    await expect(
      service.updateSkill('org-1', 'skill-1', {
        status: null,
      } as never),
    ).rejects.toBeInstanceOf(ValidationException);

    expect(prisma.skill.findFirst).not.toHaveBeenCalled();
    expect(prisma.skill.update).not.toHaveBeenCalled();
  });

  it('lets the owner read and edit a personal skill and hides it from someone else', async () => {
    const personal = makeSkillRow({
      id: 'skill-personal',
      organizationId: null,
      ownerKind: 'user',
      ownerUserId: 'user-1',
    } as Partial<SkillRow>);
    prisma.skill.findFirst.mockResolvedValue(personal);
    prisma.skill.update.mockResolvedValue({
      ...personal,
      config: { ...personal.config, name: 'Mine' },
    });

    await expect(
      service.getSkillById('org-1', 'skill-personal', 'user-1'),
    ).resolves.toMatchObject({ id: 'skill-personal', ownerUserId: 'user-1' });
    expect(JSON.stringify(prisma.skill.findFirst.mock.calls[0]?.[0])).toContain(
      '"ownerUserId":"user-1"',
    );
    prisma.skill.findMany.mockResolvedValue([personal]);
    await expect(service.listAllForOrg('org-1', {}, 'user-1')).resolves.toEqual(
      [
        expect.objectContaining({
          id: 'skill-personal',
          ownerUserId: 'user-1',
        }),
      ],
    );
    await expect(
      service.updateSkill(
        'org-1',
        'skill-personal',
        { name: 'Mine' },
        'user-1',
      ),
    ).resolves.toMatchObject({ id: 'skill-personal' });
    expect(prisma.skill.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.not.objectContaining({ organizationId: 'org-1' }),
        where: { id: 'skill-personal' },
      }),
    );
    expect(prisma.skill.update.mock.calls[0]?.[0].data).not.toHaveProperty(
      'organizationId',
    );

    prisma.skill.findFirst.mockResolvedValue(null);
    await expect(
      service.getSkillById('org-1', 'skill-personal', 'user-2'),
    ).resolves.toBeNull();
    await expect(
      service.updateSkill(
        'org-1',
        'skill-personal',
        { name: 'Stolen' },
        'user-2',
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('resolves the caller personal skill and an active grant, not another personal skill', async () => {
    prisma.skillGrant.findMany.mockResolvedValue([
      { skillId: 'skill-granted' },
    ]);
    prisma.brand.findFirst.mockResolvedValue({
      agentConfig: {
        enabledSkills: ['org-skill', 'mine', 'theirs', 'granted'],
      },
      id: 'brand-1',
    });
    prisma.skill.findMany.mockResolvedValue([
      makeSkillRow({
        config: { isEnabled: true, slug: 'org-skill', source: 'custom' },
        id: 'org-skill',
      }),
      makeSkillRow({
        config: { isEnabled: true, slug: 'mine', source: 'custom' },
        id: 'mine',
        organizationId: null,
        ownerKind: 'user',
        ownerUserId: 'user-1',
      } as Partial<SkillRow>),
      makeSkillRow({
        config: { isEnabled: true, slug: 'theirs', source: 'custom' },
        id: 'theirs',
        organizationId: null,
        ownerKind: 'user',
        ownerUserId: 'user-2',
      } as Partial<SkillRow>),
      makeSkillRow({
        config: { isEnabled: true, slug: 'granted', source: 'custom' },
        id: 'skill-granted',
        organizationId: 'org-9',
      }),
    ]);

    const resolved = await service.resolveBrandSkills('org-1', 'brand-1', {
      actorUserId: 'user-1',
    });

    expect(resolved.map((entry) => String(entry.skill.id)).sort()).toEqual([
      'mine',
      'org-skill',
      'skill-granted',
    ]);
    expect(prisma.skillGrant.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: expect.arrayContaining([
            { recipientKind: 'user', recipientUserId: 'user-1' },
            {
              recipientKind: 'organization',
              recipientOrganizationId: 'org-1',
            },
            {
              recipientBrandId: 'brand-1',
              recipientKind: 'brand',
              recipientOrganizationId: 'org-1',
            },
          ]),
          revokedAt: null,
        }),
      }),
    );
    for (const call of prisma.skillGrant.findMany.mock.calls) {
      const or = (
        call[0] as { where?: { OR?: Array<Record<string, unknown>> } }
      ).where?.OR;
      expect(
        or?.every((clause) => typeof clause.recipientKind === 'string'),
      ).toBe(true);
    }
  });

  it('drops a granted skill after the grant is revoked', async () => {
    prisma.skillGrant.findMany.mockResolvedValue([]);
    prisma.brand.findFirst.mockResolvedValue({
      agentConfig: { enabledSkills: ['mine', 'granted'] },
      id: 'brand-1',
    });
    prisma.skill.findMany.mockResolvedValue([
      makeSkillRow({
        config: { isEnabled: true, slug: 'mine', source: 'custom' },
        id: 'mine',
        organizationId: null,
        ownerKind: 'user',
        ownerUserId: 'user-1',
      } as Partial<SkillRow>),
      makeSkillRow({
        config: { isEnabled: true, slug: 'granted', source: 'custom' },
        id: 'skill-granted',
        organizationId: 'org-9',
      }),
    ]);

    const resolved = await service.resolveBrandSkills('org-1', 'brand-1', {
      actorUserId: 'user-1',
    });

    expect(resolved.map((entry) => String(entry.skill.id))).toEqual(['mine']);
  });

  it('rejects a catalog-global skill instead of attempting the write', async () => {
    // `getSkillById` resolves through `buildAccessibleSkillWhere`, which also
    // returns global rows (`organizationId: null`). The organization-scoped
    // update can never match one, so the request must be rejected as
    // not-found rather than reaching the database and failing there.
    prisma.skill.findFirst.mockResolvedValue(
      makeSkillRow({ id: 'skill-global', organizationId: null }),
    );

    await expect(
      service.updateSkill('org-1', 'skill-global', { name: 'Renamed' }),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(prisma.skill.update).not.toHaveBeenCalled();
  });

  it('rejects a skill owned by another organization', async () => {
    prisma.skill.findFirst.mockResolvedValue(
      makeSkillRow({ id: 'skill-foreign', organizationId: 'org-2' }),
    );

    await expect(
      service.updateSkill('org-1', 'skill-foreign', { name: 'Renamed' }),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(prisma.skill.update).not.toHaveBeenCalled();
  });

  it('rejects an unresolvable skill id', async () => {
    prisma.skill.findFirst.mockResolvedValue(null);

    await expect(
      service.updateSkill('org-1', 'missing', { name: 'Renamed' }),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(prisma.skill.update).not.toHaveBeenCalled();
  });

  it('marks customized forks as customized provenance', async () => {
    prisma.skill.findFirst.mockResolvedValue(
      makeSkillRow({
        config: {
          defaultInstructions: 'Base',
          isBuiltIn: true,
          name: 'Image Prompt Engineer',
          slug: 'image-prompt-engineer',
          source: 'built_in',
        },
        id: 'cskillbuiltinimagepromptengineer',
        organizationId: null,
      }),
    );

    await service.customizeSkill('org-1', 'image-prompt-engineer', {
      name: 'Image Prompt Engineer Custom',
    });

    expect(prisma.skill.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        config: expect.objectContaining({
          isBuiltIn: false,
          source: 'customized',
        }),
        organizationId: 'org-1',
      }),
    });
  });

  it('injects the modality default catalog when enabledSkills is empty', async () => {
    prisma.brand.findFirst.mockResolvedValue({
      agentConfig: { enabledSkills: [] },
      id: 'brand-1',
    });
    prisma.skill.findMany.mockResolvedValue([
      makeSkillRow({
        config: {
          isBuiltIn: true,
          isEnabled: true,
          modalities: ['image'],
          name: 'Image Prompt Engineer',
          slug: 'image-prompt-engineer',
          source: 'built_in',
          status: 'published',
        },
        id: 'cskillbuiltinimagepromptengineer',
        organizationId: null,
      }),
      makeSkillRow({
        config: {
          isBuiltIn: true,
          isEnabled: true,
          modalities: ['image', 'video', 'audio'],
          name: 'Model Selector',
          slug: 'model-selector',
          source: 'built_in',
          status: 'published',
        },
        id: 'cskillbuiltinmodelselector',
        organizationId: null,
      }),
    ]);
    byokProviderFactoryService.hasProviderAccess.mockResolvedValue(true);

    const resolved = await service.resolveBrandSkills('org-1', 'brand-1', {
      fallbackToDefaultCatalog: true,
      modality: 'image',
    });

    expect(resolved.map((entry) => entry.skill.slug)).toEqual([
      'image-prompt-engineer',
      'model-selector',
    ]);
  });

  it('does not leak a foreign-org skill through catalog fallback', async () => {
    prisma.brand.findFirst.mockResolvedValue({
      agentConfig: { enabledSkills: [] },
      id: 'brand-1',
    });
    prisma.skill.findMany.mockResolvedValue([
      makeSkillRow({
        config: { slug: 'secret-skill', source: 'custom' },
        id: 'skill-foreign',
        organizationId: 'org-2',
      }),
    ]);

    await expect(
      service.resolveBrandSkills('org-1', 'brand-1', {
        fallbackToDefaultCatalog: true,
      }),
    ).resolves.toEqual([]);
  });

  it('rejects a slug-resolved skill that belongs to another organization', async () => {
    // The slug fallback scans the accessible set in memory, so it can surface
    // a row the scoped write could never touch.
    prisma.skill.findFirst.mockResolvedValue(null);
    prisma.skill.findMany.mockResolvedValue([
      makeSkillRow({ id: 'skill-foreign', organizationId: 'org-2' }),
    ]);

    await expect(
      service.updateSkill('org-1', 'hook-writer', { name: 'Renamed' }),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(prisma.skill.update).not.toHaveBeenCalled();
  });
});
