import { randomUUID } from 'node:crypto';
import {
  isPublicSlugUniqueViolation,
  mapPublicSlugConflict,
} from '@api/collections/articles/utils/article-slug.util';
import type { CreateLibraryElementDto } from '@api/collections/library-elements/dto/create-library-element.dto';
import { LibraryElementsService } from '@api/collections/library-elements/services/library-elements.service';
import { ListeningTopicsService } from '@api/collections/listening-topics/services/listening-topics.service';
import type { CreateOrganizationDto } from '@api/collections/organizations/dto/create-organization.dto';
import { OrganizationsService } from '@api/collections/organizations/services/organizations.service';
import { PersonaGrantReadService } from '@api/collections/personas/services/persona-grant-read.service';
import { PersonasService } from '@api/collections/personas/services/personas.service';
import { isSlugUniqueConstraintError } from '@api/collections/shared/slug-allocation.util';
import { isSignalUniqueViolation } from '@api/collections/social-warmup-enrollments/services/social-warmup-enrollment.helpers';
import { SocialWarmupEnrollmentsService } from '@api/collections/social-warmup-enrollments/services/social-warmup-enrollments.service';
import type { CacheInvalidationService } from '@api/common/services/cache-invalidation.service';
import { uniqueViolation } from '@api/shared/testing/unique-violation.fixture';
import { uniqueViolationIndex } from '@api/shared/utils/unique-violation.util';
import { PrismaClient } from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { ConflictException, type HttpException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: an isolated migrated database, never DATABASE_URL.
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;

/** Lost races for a unique index, against the real indexes and driver. */
describe.skipIf(!connectionString)('unique violations in PostgreSQL', () => {
  const raw = new PrismaClient({
    adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
  });
  const [user, org, brandA, brandB, credentialId] = Array.from(
    { length: 5 },
    () => randomUUID(),
  );
  const scope = { brandId: brandA, organizationId: org, userId: user };
  const cache = {
    invalidate: async () => undefined,
    invalidateByTags: async () => undefined,
  } as unknown as CacheInvalidationService;

  /**
   * A client on which another request commits `rival` after the service has
   * checked for an existing row, and just before it writes its own.
   */
  const losingTo = (rival: () => Promise<unknown>) => {
    let isPending = true;
    return asPrismaService(
      raw.$extends({
        query: {
          $allModels: {
            async create({ args, query }) {
              if (isPending) {
                isPending = false;
                await rival();
              }
              return query(args);
            },
          },
        },
      }),
    );
  };
  const failureOf = (work: Promise<unknown>): Promise<unknown> =>
    work.then(
      () => {
        throw new Error('The write was expected to fail');
      },
      (error: unknown) => error,
    );

  beforeAll(async () => {
    await raw.user.create({ data: { handle: user, id: user } });
    await raw.organization.create({
      data: { id: org, label: 'Races', slug: org, userId: user },
    });
    await raw.brand.createMany({
      data: [brandA, brandB].map((id) => ({
        id,
        label: id,
        organizationId: org,
        slug: id,
        userId: user,
      })),
    });
    await raw.credential.create({
      data: {
        ...scope,
        id: credentialId,
        isConnected: true,
        platform: 'TIKTOK',
      },
    });
  });

  afterAll(async () => {
    const where = { organizationId: org };
    await raw.contentLearningBaseline.deleteMany({ where });
    await raw.socialWarmupSignal.deleteMany({ where });
    await raw.socialWarmupEnrollment.deleteMany({ where });
    await raw.listeningTopicSource.deleteMany({ where });
    await raw.listeningTopic.deleteMany({ where });
    await raw.socialSource.deleteMany({ where });
    await raw.libraryElement.deleteMany({ where });
    await raw.persona.deleteMany({ where });
    await raw.article.deleteMany({ where });
    await raw.credential.deleteMany({ where });
    await raw.brand.deleteMany({ where });
    await raw.organization.deleteMany({ where: { userId: user } });
    await raw.user.delete({ where: { id: user } });
    await raw.$disconnect();
  });

  it('matches the error shape the unit specs use', async () => {
    const failure = await failureOf(
      raw.brand.create({
        data: {
          label: 'Copy',
          organizationId: org,
          slug: brandA,
          userId: user,
        },
      }),
    );

    expect(failure).toMatchObject({
      code: 'P2002',
      meta: {
        driverAdapterError: {
          cause: {
            constraint: { index: 'brands_slug_key' },
            kind: 'UniqueConstraintViolation',
            originalCode: '23505',
          },
        },
      },
    });
    expect(uniqueViolationIndex(failure)).toBe(
      uniqueViolationIndex(uniqueViolation('brands_slug_key')),
    );
    expect(failure).not.toHaveProperty('meta.target');
  });

  describe('listening topics', () => {
    const topicFor = async (brandId: string) => {
      const source = await raw.socialSource.create({
        data: { ...scope, brandId, handle: randomUUID(), platform: 'twitter' },
      });
      return {
        dto: {
          keywords: [randomUUID()],
          label: 'Topic',
          sourceIds: [source.id],
        },
        scope: { ...scope, brandId },
      };
    };

    it('returns the topic the other request created', async () => {
      const topic = await topicFor(brandA);
      let winner: { id: string } | undefined;
      const service = new ListeningTopicsService(
        losingTo(async () => {
          winner = await new ListeningTopicsService(
            asPrismaService(raw),
            cache,
          ).createScoped(topic.dto, topic.scope);
        }),
        cache,
      );

      const created = await service.createScoped(topic.dto, topic.scope);

      expect(winner?.id).toBeTruthy();
      expect(created).toMatchObject({
        brandId: brandA,
        id: winner?.id,
        organizationId: org,
      });
    });

    it('refuses an edit that makes two topics equal', async () => {
      const service = new ListeningTopicsService(asPrismaService(raw), cache);
      const topic = await topicFor(brandA);
      const kept = await service.createScoped(topic.dto, topic.scope);
      const edited = await service.createScoped(
        { ...topic.dto, keywords: ['other'] },
        topic.scope,
      );
      // The check before the write sees nothing: the rival commits after it.
      const late = new ListeningTopicsService(
        asPrismaService(
          raw.$extends({
            query: {
              listeningTopic: {
                async findFirst({ args, query }) {
                  const row = await query(args);
                  return row?.id === kept.id ? null : row;
                },
              },
            },
          }),
        ),
        cache,
      );

      await expect(
        late.updateScoped(
          edited.id,
          { keywords: topic.dto.keywords },
          topic.scope,
        ),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  it('returns the warm-up the other request started, in the same brand', async () => {
    let winner: { id: string } | undefined;
    const service = new SocialWarmupEnrollmentsService(
      losingTo(async () => {
        winner = await new SocialWarmupEnrollmentsService(
          asPrismaService(raw),
        ).enrollScoped({ credentialId }, scope);
      }),
    );

    const enrollment = await service.enrollScoped({ credentialId }, scope);

    expect(winner?.id).toBeTruthy();
    expect(enrollment).toMatchObject({
      brandId: brandA,
      id: winner?.id,
      organizationId: org,
    });

    const signal = {
      brandId: brandA,
      enrollmentId: enrollment.id,
      key: randomUUID(),
      organizationId: org,
      source: 'USER' as const,
      status: 'AVAILABLE' as const,
    };
    await raw.socialWarmupSignal.create({ data: signal });
    expect(
      isSignalUniqueViolation(
        await failureOf(raw.socialWarmupSignal.create({ data: signal })),
      ),
    ).toBe(true);
  });

  describe('handles', () => {
    const detail = (failure: unknown) =>
      JSON.stringify((failure as HttpException).getResponse());

    it('says a character handle is taken, and not where or by whom', async () => {
      const handle = `c-${randomUUID().slice(0, 8)}`;
      const db = losingTo(() =>
        raw.persona.create({
          data: { ...scope, handle, label: 'Secret character' },
        }),
      );

      const failure = await failureOf(
        new PersonasService(
          db,
          createMockLogger(),
          new PersonaGrantReadService(db),
        ).create({
          ...scope,
          handle,
          label: 'Mine',
        } as unknown as Parameters<PersonasService['create']>[0]),
      );

      expect(detail(failure)).toContain(
        `The handle @${handle} is already taken`,
      );
      expect(detail(failure)).not.toMatch(/Secret character|this brand/);
    });

    it('says an element handle is taken, and not where or by whom', async () => {
      const handle = `e-${randomUUID().slice(0, 8)}`;
      const db = losingTo(() =>
        raw.libraryElement.create({
          data: { ...scope, handle, label: 'Secret place', type: 'LOCATION' },
        }),
      );
      const personas = new PersonasService(
        db,
        createMockLogger(),
        new PersonaGrantReadService(db),
      );

      const failure = await failureOf(
        new LibraryElementsService(
          db,
          personas,
          new PersonaGrantReadService(db),
        ).create(scope, {
          handle,
          label: 'Mine',
          type: 'LOCATION',
        } as unknown as CreateLibraryElementDto),
      );

      expect(detail(failure)).toContain(
        `The handle @${handle} is already taken`,
      );
      expect(detail(failure)).not.toMatch(/Secret place|this brand/);
    });
  });

  it('maps a lost race for a public article slug to a conflict', async () => {
    const slug = randomUUID();
    const publish = () =>
      raw.article.create({
        data: { ...scope, label: 'Post', slug, status: 'PUBLISHED' },
      });
    await publish();

    expect(isPublicSlugUniqueViolation(await failureOf(publish()))).toBe(true);
    await expect(mapPublicSlugConflict(publish)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  describe('organization slugs', () => {
    it('takes the next free slug after losing the race', async () => {
      // Ends in letters: a slug that ends in a number is counted up instead.
      const slug = `${randomUUID()}-race`;
      const service = new OrganizationsService(
        losingTo(() =>
          raw.organization.create({
            data: { label: 'Rival', slug, userId: user },
          }),
        ),
        createMockLogger(),
      );

      const created = await service.create({
        label: 'Mine',
        slug,
        userId: user,
      } as unknown as CreateOrganizationDto);

      expect(created.slug).toBe(`${slug}-2`);
    });

    it('does not take another duplicate for a slug race', async () => {
      const sameId = raw.organization.create({
        data: { id: org, label: 'Copy', slug: randomUUID(), userId: user },
      });

      expect(isSlugUniqueConstraintError(await failureOf(sameId))).toBe(false);
    });
  });

  it('names the baseline fingerprint index the learning retry waits for', async () => {
    const create = () =>
      raw.contentLearningBaseline.create({
        data: {
          brandId: brandA,
          configVersion: '1',
          count: 0,
          credentialId,
          cutoff: new Date(),
          fingerprint: org,
          medianExposure: 0,
          organizationId: org,
          samples: [],
          scopeKey: 'scope',
          validity: 'insufficient',
        },
      });
    await create();

    expect(uniqueViolationIndex(await failureOf(create()))).toBe(
      'content_learning_baselines_fingerprint_key',
    );
  });
});
