import {
  type BrandLifecycleWorld,
  createBrandLifecycleWorld,
} from '@api/collections/brands/services/brand-lifecycle.world.testing';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { ValidationException } from '@api/exceptions/validation.exception';
import { paginatedQueryCacheTag } from '@api/shared/utils/query-cache/query-cache.util';
import {
  ApiKeyScope,
  MemberRole,
  PersonaAvailabilityMode,
} from '@genfeedai/contracts';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const STORED = [
  'brand',
  'contentLearningAccount',
  'contentLearningDependency',
  'libraryElement',
  'member',
] as const;
const ALL_CACHES = ['access', 'context', 'identity', 'membership'];
const DELETED_SLUG = /^deleted-[0-9a-f-]{36}$/;
const day = (date: number) => new Date(Date.UTC(2026, 0, date));

describe('BrandLifecycleService', () => {
  let world: BrandLifecycleWorld;

  beforeEach(() => {
    world = createBrandLifecycleWorld();
    for (const key of [MemberRole.OWNER, MemberRole.CREATOR])
      world.seed('role', { id: key, key });
    for (const id of ['acme', 'other']) world.seed('organization', { id });
    // The oldest brand is stored last: the age decides, not the order.
    world.seed('brand', {
      createdAt: day(3),
      id: 'shop',
      organizationId: 'acme',
      slug: 'shop',
    });
    world.seed('brand', {
      createdAt: day(2),
      id: 'blog',
      organizationId: 'acme',
      slug: 'blog',
    });
    world.seed('brand', {
      createdAt: day(1),
      id: 'main',
      organizationId: 'acme',
      slug: 'main',
    });
    world.seed('brand', {
      createdAt: day(1),
      id: 'theirs',
      organizationId: 'other',
      slug: 'theirs',
    });
    const member = (
      id: string,
      userId: string,
      currentBrandId: string,
      more: Record<string, unknown> = {},
    ) =>
      world.seed('member', {
        currentBrandId,
        id,
        organizationId: 'acme',
        roleId: MemberRole.OWNER,
        userId,
        ...more,
      });
    member('ada-acme', 'ada', 'shop');
    member('bob-acme', 'bob', 'shop', { roleId: MemberRole.CREATOR });
    member('eve-acme', 'eve', 'blog');
    member('ada-other', 'ada', 'theirs', { organizationId: 'other' });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    expect(world.errors).toEqual([]);
  });

  const currentBrands = () =>
    Object.fromEntries(
      world.snapshot('member')[0].map((row) => [row.id, row.currentBrandId]),
    );
  const liveBrands = () =>
    world
      .snapshot('brand')[0]
      .filter((row) => !row.isDeleted)
      .map((row) => row.id);

  describe('deleting a brand', () => {
    it('hides it, frees its slug and moves its members to the oldest brand left', async () => {
      const deleted = await world.service.remove('acme', 'shop');

      expect(world.row('brand', 'shop')).toMatchObject({
        deletedSlug: 'shop',
        isDeleted: true,
        slug: expect.stringMatching(DELETED_SLUG),
      });
      expect(deleted).toMatchObject({ id: 'shop', isDeleted: true });
      expect(liveBrands()).toEqual(['blog', 'main', 'theirs']);
      expect(currentBrands()).toEqual({
        'ada-acme': 'main',
        'ada-other': 'theirs',
        'bob-acme': 'main',
        'eve-acme': 'blog',
      });
    });

    it('moves its members to the next oldest brand when it is the oldest', async () => {
      world.seed('member', {
        currentBrandId: 'main',
        id: 'dan-acme',
        organizationId: 'acme',
        userId: 'dan',
      });

      await world.service.remove('acme', 'main');

      expect(currentBrands()).toMatchObject({
        'ada-acme': 'shop',
        'dan-acme': 'blog',
      });
    });

    it.each([
      { more: { isDeleted: true }, what: 'a removed membership' },
      {
        more: { organizationId: 'other' },
        what: 'a membership of another organization',
      },
    ])('leaves $what as it was', async ({ more }) => {
      world.seed('member', {
        currentBrandId: 'shop',
        id: 'outside',
        organizationId: 'acme',
        userId: 'dan',
        ...more,
      });
      await world.rememberUser('dan', 'other');

      await world.service.remove('acme', 'shop');

      expect(currentBrands().outside).toBe('shop');
      expect(await world.rememberedOf('dan', 'other')).toEqual(ALL_CACHES);
    });

    it('deletes its library elements and no others', async () => {
      for (const [id, brandId, organizationId] of [
        ['logo', 'shop', 'acme'],
        ['photo', 'blog', 'acme'],
        ['foreign', 'shop', 'other'],
      ])
        world.seed('libraryElement', { brandId, id, organizationId });

      await world.service.remove('acme', 'shop');

      expect(
        world
          .snapshot('libraryElement')[0]
          .map((row) => [row.id, row.isDeleted]),
      ).toEqual([
        ['logo', true],
        ['photo', false],
        ['foreign', false],
      ]);
    });

    it('invalidates what was learned from it', async () => {
      for (const brandId of ['shop', 'blog']) {
        world.seed('contentLearningAccount', {
          brandId,
          credentialId: 'x',
          evidenceRevision: 3,
          id: `account-${brandId}`,
          organizationId: 'acme',
        });
        world.seed('contentLearningDependency', {
          derivedId: `decision-${brandId}`,
          derivedKind: 'decision',
          derivedOrganizationId: 'acme',
          id: `edge-${brandId}`,
          sourceId: brandId,
          sourceKind: 'brand',
          sourceOrganizationId: 'acme',
          valid: true,
        });
      }

      await world.service.remove('acme', 'shop');

      const [accounts, edges] = world.snapshot(
        'contentLearningAccount',
        'contentLearningDependency',
      );
      expect(accounts.map((row) => [row.id, row.evidenceRevision])).toEqual([
        ['account-shop', 4],
        ['account-blog', 3],
      ]);
      expect(edges.map((row) => [row.id, row.valid])).toEqual([
        ['edge-shop', false],
        ['edge-blog', true],
      ]);
    });

    it('takes the locks of characters, learning and brands before it decides', async () => {
      world.seed('contentLearningAccount', {
        brandId: 'shop',
        credentialId: 'x',
        id: 'account',
        organizationId: 'acme',
      });

      await world.service.remove('acme', 'shop');

      const isLock = (statement: string) => statement.startsWith('lock ');
      expect(world.statements.filter(isLock)).toEqual([
        'lock persona-handle:acme',
        'lock learning',
        'lock contentLearningAccount account',
        'lock organization acme',
        'lock brand blog',
        'lock brand main',
        'lock brand shop',
      ]);
      expect(world.statements.slice(0, 2).every(isLock)).toBe(true);
      expect(world.statements.lastIndexOf('lock brand shop')).toBeLessThan(
        world.statements.indexOf('persona.findMany'),
      );
    });

    it.each([
      { brandId: 'theirs', what: 'a brand of another organization' },
      { brandId: 'missing', what: 'an unknown brand' },
    ])('refuses $what', async ({ brandId }) => {
      const stored = world.snapshot(...STORED);

      await expect(world.service.remove('acme', brandId)).rejects.toThrow(
        NotFoundException,
      );

      expect(world.snapshot(...STORED)).toEqual(stored);
    });

    it('refuses to run without an organization', async () => {
      const failure = await world.service
        .remove('', 'shop')
        .catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(ValidationException);
      expect((failure as ValidationException).getResponse()).toEqual({
        detail: 'Brand deletion requires an organization',
        source: { pointer: '/data/attributes/organizationId' },
        title: 'Validation Error',
      });
      expect(world.statements).toEqual([]);
    });

    it('refuses the last brand of an organization', async () => {
      await world.rememberUser('ada', 'other');
      const stored = world.snapshot(...STORED);

      await expect(world.service.remove('other', 'theirs')).rejects.toThrow(
        new ConflictException(
          "Cannot delete an organization's last brand. Create another brand first.",
        ),
      );

      expect(world.snapshot(...STORED)).toEqual(stored);
      expect(await world.rememberedOf('ada', 'other')).toEqual(ALL_CACHES);
    });

    it('keeps one brand when all are deleted at once', async () => {
      const outcomes = await Promise.allSettled(
        ['shop', 'blog', 'main'].map((id) => world.service.remove('acme', id)),
      );

      expect(outcomes.map(({ status }) => status)).toEqual([
        'fulfilled',
        'fulfilled',
        'rejected',
      ]);
      expect(liveBrands()).toEqual(['main', 'theirs']);
      expect(currentBrands()).toMatchObject({
        'ada-acme': 'main',
        'bob-acme': 'main',
        'eve-acme': 'main',
      });
    });

    it('dates the YouTube data of its channels and of no other brand', async () => {
      for (const [id, brandId, platform] of [
        ['channel', 'shop', 'YOUTUBE'],
        ['photos', 'shop', 'INSTAGRAM'],
        ['other-channel', 'blog', 'YOUTUBE'],
      ])
        world.seed('credential', {
          brandId,
          dataDeletionDueAt: null,
          id,
          isDeleted: false,
          organizationId: 'acme',
          platform,
        });

      await world.service.remove('acme', 'shop');

      expect(
        Object.fromEntries(
          world
            .snapshot('credential')[0]
            .map((row) => [row.id, row.dataDeletionDueAt]),
        ),
      ).toEqual({
        channel: expect.any(Date),
        'other-channel': null,
        photos: null,
      });
    });

    it.each([
      'contentLearningDependency.findMany',
      'libraryElement.updateMany',
      'credential.updateMany',
    ])(
      'undoes everything and keeps the caches when %s fails',
      async (statement) => {
        world.seed('libraryElement', {
          brandId: 'shop',
          id: 'logo',
          organizationId: 'acme',
        });
        await world.rememberUser('ada', 'acme');
        await world.cache.set('brands:single:shop', {});
        const stored = world.snapshot(...STORED);
        world.world.onQuery = (current) => {
          if (current === statement) throw new Error('connection lost');
        };

        await expect(world.service.remove('acme', 'shop')).rejects.toThrow(
          'connection lost',
        );

        expect(world.snapshot(...STORED)).toEqual(stored);
        expect(await world.rememberedOf('ada', 'acme')).toEqual(ALL_CACHES);
        expect(await world.cache.get('brands:single:shop')).toEqual({});
      },
    );

    describe('that owns characters', () => {
      const character = (more: Record<string, unknown> = {}) =>
        world.seed('persona', {
          availabilityMode: PersonaAvailabilityMode.OWNING_BRAND,
          // Counts only while the character is shared with selected brands.
          availableBrandIds: ['blog'],
          brandId: 'shop',
          handle: 'mia',
          id: 'mia',
          label: 'Mia',
          organizationId: 'acme',
          ...more,
        });
      const grant = (more: Record<string, unknown> = {}) =>
        world.seed('personaGrant', { personaId: 'mia', ...more });
      const MIA = { handle: 'mia', id: 'mia', label: 'Mia' };

      it('names the characters others use, each once and by name', async () => {
        character({
          availabilityMode: PersonaAvailabilityMode.SELECTED_BRANDS,
          availableBrandIds: ['shop', 'blog'],
        });
        character({
          availabilityMode: PersonaAvailabilityMode.ALL_BRANDS,
          handle: 'abe',
          id: 'abe',
          label: 'Abe',
        });
        character({ handle: 'zoe', id: 'zoe', label: 'Zoe' });
        character({ handle: 'own', id: 'own', label: 'Own' });
        grant();
        grant({ personaId: 'zoe' });
        const stored = world.snapshot(...STORED);

        const failure = await world.service
          .remove('acme', 'shop')
          .catch((error: unknown) => error);

        expect(failure).toBeInstanceOf(ConflictException);
        expect((failure as ConflictException).getResponse()).toEqual({
          code: 'brand_owns_shared_characters',
          detail:
            'This brand owns characters other brands use: Abe, Mia, Zoe. Move their ownership to another brand first.',
          source: {
            characters: [
              { handle: 'abe', id: 'abe', label: 'Abe' },
              MIA,
              { handle: 'zoe', id: 'zoe', label: 'Zoe' },
            ],
          },
          title: 'Brand owns shared characters',
        });
        expect(world.snapshot(...STORED)).toEqual(stored);
      });

      it.each([
        {
          setup: () =>
            character({ availabilityMode: PersonaAvailabilityMode.ALL_BRANDS }),
          why: 'all brands use',
        },
        {
          setup: () =>
            character({
              availabilityMode: PersonaAvailabilityMode.SELECTED_BRANDS,
            }),
          why: 'a selected brand uses',
        },
        {
          setup: () => {
            character();
            grant();
          },
          why: 'another organization uses',
        },
      ])('is refused for a single character $why', async ({ setup }) => {
        setup();

        await expect(
          world.service.remove('acme', 'shop'),
        ).rejects.toMatchObject({
          response: { source: { characters: [MIA] } },
        });

        expect(world.row('brand', 'shop')?.isDeleted).toBe(false);
      });

      it.each([
        {
          setup: () => character(),
          why: 'nobody else uses them',
        },
        {
          setup: () => {
            world.seed('brand', {
              id: 'old',
              isDeleted: true,
              organizationId: 'acme',
              slug: 'old',
            });
            character({
              availabilityMode: PersonaAvailabilityMode.SELECTED_BRANDS,
              availableBrandIds: ['shop', 'old'],
            });
          },
          why: 'they are shared with a deleted brand only',
        },
        {
          setup: () =>
            character({
              availabilityMode: PersonaAvailabilityMode.SELECTED_BRANDS,
              availableBrandIds: null,
            }),
          why: 'they are shared with no brand yet',
        },
        {
          setup: () =>
            character({
              availabilityMode: PersonaAvailabilityMode.ALL_BRANDS,
              isDeleted: true,
            }),
          why: 'the shared one was deleted',
        },
        {
          setup: () =>
            character({
              availabilityMode: PersonaAvailabilityMode.ALL_BRANDS,
              brandId: 'blog',
            }),
          why: 'the shared one belongs to another brand',
        },
        {
          setup: () => {
            character();
            grant({ revokedAt: day(5) });
          },
          why: 'the grant to another organization was revoked',
        },
        {
          setup: () => {
            character({ isDeleted: true });
            grant();
          },
          why: 'the granted one was deleted',
        },
        {
          setup: () => {
            character({ brandId: 'blog' });
            grant();
          },
          why: 'the granted one belongs to another brand',
        },
      ])('is possible when $why', async ({ setup }) => {
        setup();

        await world.service.remove('acme', 'shop');

        expect(world.row('brand', 'shop')?.isDeleted).toBe(true);
      });
    });

    describe('and the caches', () => {
      it('drops what was cached about it', async () => {
        const entries: Record<string, string[]> = {
          'agent:acme': ['brand-ctx:acme'],
          'agent:other': ['brand-ctx:other'],
          'brands:list': ['brand'],
          'brands:collection': ['collection:brand'],
          'brands:page': [paginatedQueryCacheTag('brand')],
          'brands:query': ['query:brand'],
          'brands:single:blog': [],
          'brands:single:shop': [],
          'public:models': ['models', 'public'],
          'public:shop': ['brands', 'public-brand-content'],
        };
        for (const [key, tags] of Object.entries(entries))
          await world.cache.set(key, {}, { tags });

        await world.service.remove('acme', 'shop');

        const kept = await Promise.all(
          Object.keys(entries).map(async (key) =>
            (await world.cache.get(key)) ? [key] : [],
          ),
        );
        expect(kept.flat()).toEqual([
          'agent:other',
          'brands:single:blog',
          'public:models',
        ]);
      });

      it('does not keep a public page that was being read during the delete', async () => {
        const read = (key: string, meanwhile: () => Promise<unknown>) =>
          world.cache.getOrSet(
            key,
            async () => {
              await meanwhile();
              return { slug: 'shop' };
            },
            { tags: ['public-brand-content'] },
          );

        await read('public:shop', () => world.service.remove('acme', 'shop'));
        await read('public:blog', async () => {});

        expect(await world.cache.get('public:shop')).toBeNull();
        expect(await world.cache.get('public:blog')).toEqual({ slug: 'shop' });
      });

      it('makes every moved member load their access again', async () => {
        for (const userId of ['ada', 'bob', 'eve'])
          await world.rememberUser(userId, 'acme');

        await world.service.remove('acme', 'shop');

        expect(await world.rememberedOf('ada', 'acme')).toEqual([]);
        expect(await world.rememberedOf('bob', 'acme')).toEqual([]);
        // Eve worked on another brand; only the organization's brand list goes.
        expect(await world.rememberedOf('eve', 'acme')).toEqual([
          'context',
          'identity',
          'membership',
        ]);
      });
    });
  });

  describe('switching to a brand', () => {
    const switchTo = (
      brandId: string,
      {
        organizationId = 'acme',
        userId = 'ada',
        ...actor
      }: Partial<Parameters<typeof world.service.selectBrandForUser>[3]> = {},
    ) =>
      world.service.selectBrandForUser(brandId, userId, organizationId, {
        organizationId,
        userId,
        ...actor,
      });

    describe.each(['1', '0'])('with GENFEED_CLOUD=%s', (cloud) => {
      beforeEach(() => {
        vi.stubEnv('GENFEED_CLOUD', cloud);
      });

      it('changes the brand of this member in this organization only', async () => {
        const brand = await switchTo('blog');

        expect(brand).toMatchObject({ id: 'blog', slug: 'blog' });
        expect(currentBrands()).toEqual({
          'ada-acme': 'blog',
          'ada-other': 'theirs',
          'bob-acme': 'shop',
          'eve-acme': 'blog',
        });
      });

      it('locks the brand before it reads it', async () => {
        await switchTo('blog');

        expect(world.statements[0]).toBe('lock brand blog');
      });

      it('leaves nobody on a brand that is deleted at the same time', async () => {
        const [deleted, switched] = await Promise.allSettled([
          world.service.remove('acme', 'blog'),
          switchTo('blog'),
        ]);

        expect(deleted.status).toBe('fulfilled');
        expect(switched.status).toBe('rejected');
        expect(currentBrands()).toMatchObject({
          'ada-acme': 'shop',
          'eve-acme': 'main',
        });
      });
    });

    it.each([
      { brandId: 'theirs', what: 'of another organization' },
      { brandId: 'missing', what: 'that does not exist' },
      { brandId: 'old', what: 'that was deleted' },
    ])('self-hosted: does not find a brand $what', async ({ brandId }) => {
      vi.stubEnv('GENFEED_CLOUD', '0');
      world.seed('brand', {
        id: 'old',
        isDeleted: true,
        organizationId: 'acme',
        slug: 'old',
      });
      const before = currentBrands();

      await expect(switchTo(brandId)).rejects.toThrow(
        new NotFoundException('Brand', brandId),
      );

      expect(currentBrands()).toEqual(before);
    });

    it('self-hosted: refuses a brand outside the limit of the API key', async () => {
      vi.stubEnv('GENFEED_CLOUD', '0');
      world.seed('apiKey', {
        id: 'key',
        isRevoked: false,
        metadata: { allowedBrandIds: ['shop'] },
        organizationId: 'acme',
        userId: 'ada',
      });
      const before = currentBrands();

      await expect(
        switchTo('blog', {
          apiKeyId: 'key',
          isApiKey: true,
          scopes: [ApiKeyScope.BRANDS_READ],
        }),
      ).rejects.toThrow(new ForbiddenException('Brand access denied'));

      expect(currentBrands()).toEqual(before);
    });

    it('self-hosted: does not find a member who is gone', async () => {
      vi.stubEnv('GENFEED_CLOUD', '0');
      world.seed('member', {
        currentBrandId: 'shop',
        id: 'gone-acme',
        isDeleted: true,
        organizationId: 'acme',
        userId: 'gone',
      });

      await expect(switchTo('blog', { userId: 'gone' })).rejects.toThrow(
        new NotFoundException('Member', 'gone'),
      );

      expect(currentBrands()['gone-acme']).toBe('shop');
    });

    it('cloud: lets a creator switch to an assigned brand only', async () => {
      vi.stubEnv('GENFEED_CLOUD', '1');
      const blog = world.row('brand', 'blog');
      if (blog) blog.assignedMemberId = 'bob-acme';

      await expect(switchTo('main', { userId: 'bob' })).rejects.toThrow(
        new ForbiddenException('Brand access denied'),
      );
      expect(currentBrands()['bob-acme']).toBe('shop');

      await switchTo('blog', { userId: 'bob' });
      expect(currentBrands()['bob-acme']).toBe('blog');
    });

    it.each(['theirs', 'missing'])(
      'cloud: does not say whether the brand %s exists elsewhere',
      async (brandId) => {
        vi.stubEnv('GENFEED_CLOUD', '1');

        await expect(switchTo(brandId)).rejects.toThrow(
          new ForbiddenException('Brand access denied'),
        );
      },
    );
  });
});
