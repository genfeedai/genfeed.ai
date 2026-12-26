import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { EvaluationsController } from '@api/collections/evaluations/controllers/evaluations.controller';
import { PostsController } from '@api/collections/posts/controllers/posts.controller';
import { PostsQueryDto } from '@api/collections/posts/dto/posts-query.dto';
import { TagsController } from '@api/collections/tags/controllers/tags.controller';
import { TagsQueryDto } from '@api/collections/tags/dto/tags-query.dto';
import { TrainingsOperationsController } from '@api/collections/trainings/controllers/operations/trainings-operations.controller';
import { TrainingsController } from '@api/collections/trainings/controllers/trainings.controller';
import { TrainingsQueryDto } from '@api/collections/trainings/dto/trainings-query.dto';
import { TrainingsService } from '@api/collections/trainings/services/trainings.service';

type Row = {
  brandId: string | null;
  category?: string;
  id: string;
  organizationId: string | null;
  userId: string | null;
};

/** Works in organization B now; made the `a-mine` rows while in A. */
const user: AuthenticatedUser = {
  brandId: 'brand-b',
  id: 'user-1',
  isSuperAdmin: false,
  organizationId: 'org-b',
  userId: 'user-1',
};

const rows: Row[] = [
  {
    brandId: 'brand-a',
    id: 'a-mine',
    organizationId: 'org-a',
    userId: 'user-1',
  },
  {
    brandId: null,
    id: 'a-mine-unbranded',
    organizationId: 'org-a',
    userId: 'user-1',
  },
  {
    brandId: 'brand-a',
    id: 'a-other',
    organizationId: 'org-a',
    userId: 'user-2',
  },
  {
    brandId: 'brand-b',
    id: 'b-mine',
    organizationId: 'org-b',
    userId: 'user-1',
  },
  {
    brandId: 'brand-b',
    id: 'b-other',
    organizationId: 'org-b',
    userId: 'user-3',
  },
];

const OWNER_FIELDS = ['brandId', 'category', 'id', 'organizationId', 'userId'];

/** Applies the ownership part of a Prisma filter to the made-up rows. */
function matches(row: Row, where: Record<string, unknown>): boolean {
  const and = [where.AND ?? []].flat() as Record<string, unknown>[];
  const or = where.OR as Record<string, unknown>[] | undefined;
  return (
    and.every((part) => matches(row, part)) &&
    (!or || or.some((part) => matches(row, part))) &&
    OWNER_FIELDS.filter((field) => where[field] !== undefined).every(
      (field) => {
        const expected = where[field] as { in?: unknown[] } | string | null;
        const actual = row[field as keyof Row];
        return expected !== null && typeof expected === 'object'
          ? expected.in?.includes(actual)
          : actual === expected;
      },
    )
  );
}

function found(where: unknown, from = rows): string[] {
  return from
    .filter((row) => matches(row, where as Record<string, unknown>))
    .map(({ id }) => id);
}

const prototypeOf = <T>(type: { prototype: T }, fields: object = {}): T =>
  Object.assign(Object.create(type.prototype as object), fields) as T;

describe('records of the current organization', () => {
  it('lists the posts of the current organization', () => {
    const { where } = prototypeOf(PostsController).buildFindAllQuery(
      user,
      new PostsQueryDto(),
    );
    // The platform filter sits in AND and is covered by the controller's spec.
    expect(found({ ...where, AND: undefined })).toEqual(['b-mine', 'b-other']);
  });

  it('lists the trainings of the current organization', () => {
    const { where } = prototypeOf(TrainingsController).buildFindAllQuery(
      user,
      new TrainingsQueryDto(),
    );
    expect(found(where)).toEqual(['b-mine', 'b-other']);
  });

  it('keeps trainings of another brand hidden unless they are yours', () => {
    const own: Row = { ...rows[3], brandId: 'brand-b2', id: 'b2-mine' };
    const other: Row = { ...rows[4], brandId: 'brand-b2', id: 'b2-other' };
    const unbranded: Row = { ...rows[4], brandId: null, id: 'b-unbranded' };
    const { where } = prototypeOf(TrainingsController).buildFindAllQuery(
      user,
      new TrainingsQueryDto(),
    );
    expect(found(where, [own, other, unbranded])).toEqual([
      'b2-mine',
      'b-unbranded',
    ]);
  });

  it('lists the tags of the current organization and the shared defaults', () => {
    const shared: Row = {
      brandId: null,
      id: 'shared',
      organizationId: null,
      userId: null,
    };
    const { where } = prototypeOf(TagsController).buildFindAllQuery(
      user,
      new TagsQueryDto(),
    );
    expect(found(where, [...rows, shared])).toEqual([
      'b-mine',
      'b-other',
      'shared',
    ]);
  });

  it.each([
    ['a-mine', []],
    ['b-other', ['b-other']],
  ])('relaunches %s only from its own organization', async (id, relaunched) => {
    const started: string[] = [];
    const controller = prototypeOf(TrainingsOperationsController, {
      loggerService: { error: vi.fn() },
      processAndLaunchTraining: async () => ({ data: null }),
      trainingsService: {
        findOne: async (where: unknown) =>
          rows.find((row) => found(where).includes(row.id)) ?? null,
        relaunchTrainingWithSources: async (training: Row) => {
          started.push(training.id);
          return { sourceImages: [], training };
        },
      },
    });

    await controller
      .relaunchTraining({} as never, user, id)
      .catch((error: Error) => error);

    expect(started).toEqual(relaunched);
  });

  it('trains only on images of the current organization', async () => {
    const image = (id: string, organizationId: string): Row => ({
      brandId: null,
      category: 'image',
      id,
      organizationId,
      userId: 'user-1',
    });
    const images = [
      ...Array.from({ length: 10 }, (_, i) => image(`b-image-${i}`, 'org-b')),
      ...Array.from({ length: 2 }, (_, i) => image(`a-image-${i}`, 'org-a')),
    ];
    let updated: string[] = [];
    const service = prototypeOf(TrainingsService, {
      create: async () => ({ id: 'training-1' }),
      ingredientsService: {
        findAll: async ({ where }: { where: Record<string, unknown> }) => ({
          docs: images.filter((row) =>
            matches(row, { ...where, category: undefined }),
          ),
        }),
        patchAll: async (where: unknown) => {
          // Offer every requested image, so the update's own filter decides.
          const { id: _id, ...owner } = where as Record<string, unknown>;
          updated = found(owner, images);
        },
      },
    });

    const { sourceImages } = await service.createTrainingWithSources(
      { model: 'trainer', sources: images.map(({ id }) => id) } as never,
      user as never,
    );

    const current = images.slice(0, 10).map(({ id }) => id);
    expect(sourceImages.map(({ id }) => id)).toEqual(current);
    expect(updated).toEqual(current);
  });

  it.each([
    ['a-mine', []],
    ['b-other', ['b-other']],
  ])(
    'deletes evaluation %s only from its own organization',
    async (id, deleted) => {
      const removed: string[] = [];
      const controller = prototypeOf(EvaluationsController, {
        evaluationsService: {
          findOneSelect: async (where: unknown) =>
            rows.find((row) => found(where).includes(row.id)) ?? null,
          patch: async (evaluationId: string) => {
            removed.push(evaluationId);
          },
        },
      });

      await controller
        .deleteEvaluation(id, user)
        .catch((error: Error) => error);

      expect(removed).toEqual(deleted);
    },
  );
});
