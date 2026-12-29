/**
 * Lists a brand-restricted API key (#9130) reaches without naming a record.
 * Each real handler builds its query for the key; the query's brand conditions
 * are then applied to a row of the key's brand, of a sibling brand and of no
 * brand.
 */
import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { AvatarsController } from '@api/collections/avatars/controllers/avatars.controller';
import { GifsController } from '@api/collections/gifs/controllers/gifs.controller';
import { buildImageListAggregate } from '@api/collections/images/controllers/image-list-query.util';
import { MusicsController } from '@api/collections/musics/controllers/musics.controller';
import { OrganizationsRelationshipsController } from '@api/collections/organizations/controllers/organizations-relationships.controller';
import { PersonasContentController } from '@api/collections/personas/controllers/personas-content.controller';
import { ContentMentionsController } from '@api/collections/posts/controllers/content-mentions.controller';
import { TrainingsOperationsController } from '@api/collections/trainings/controllers/operations/trainings-operations.controller';
import { VoiceLibraryService } from '@api/collections/voices/services/voice-library.service';
import { IngredientCategory } from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';

const ORGANIZATION = testId('organization');
const OWN_BRAND = testId('ownbrand');
const SIBLING_BRAND = testId('siblingbrand');
const USER = testId('user');
const PERSONA = testId('persona');

const restrictedKey = {
  allowedBrandIds: [OWN_BRAND],
  brandId: OWN_BRAND,
  id: USER,
  isApiKey: true,
  organizationId: ORGANIZATION,
  userId: USER,
} as unknown as AuthenticatedUser;

const request = { originalUrl: '/', params: {}, query: {} } as never;

/** Whether `where` lets a row of `brandId` through, judging brand conditions only. */
function admitsBrand(where: unknown, brandId: string | null): boolean {
  if (Array.isArray(where)) {
    return where.every((clause) => admitsBrand(clause, brandId));
  }
  return Object.entries(where as Record<string, unknown>).every(
    ([field, condition]) => {
      if (field === 'AND') return admitsBrand(condition, brandId);
      if (field === 'OR') {
        return (condition as unknown[]).some((arm) =>
          admitsBrand(arm, brandId),
        );
      }
      if (field !== 'brandId') return true;
      if (typeof condition === 'string' || condition === null) {
        return condition === brandId;
      }
      const filter = condition as { in?: string[]; not?: null };
      if (filter.in) return brandId !== null && filter.in.includes(brandId);
      return filter.not === null ? brandId !== null : true;
    },
  );
}

/** Runs a handler and returns the `where` of the first record query it makes. */
async function queriedWhere(
  run: (read: (query: unknown) => Promise<unknown>) => unknown,
): Promise<unknown> {
  let captured: unknown;
  const read = async (query: unknown) => {
    captured ??= (query as { where?: unknown }).where ?? query;
    return { docs: [] };
  };
  // Only the query matters here; rendering an empty page may still throw.
  await Promise.resolve(run(read)).catch(() => undefined);
  expect(captured).toBeDefined();
  return captured;
}

const logger = { debug: vi.fn(), error: vi.fn(), log: vi.fn(), warn: vi.fn() };

function trainings(read: (query: unknown) => Promise<unknown>) {
  return Object.assign(Object.create(TrainingsOperationsController.prototype), {
    ingredientsService: { findAll: read },
    metadataService: {
      findAll: async () => ({ docs: [{ id: 'metadata-1' }] }),
    },
    trainingsService: {
      findOne: async () => ({ model: 'model', sources: ['source-1'] }),
    },
  }) as TrainingsOperationsController;
}

/** Lists that also show records shared by every brand. */
const SHARED_LISTS: Array<[string, () => Promise<unknown>]> = [
  [
    'GET /images',
    async () =>
      (
        await buildImageListAggregate(
          {} as never,
          restrictedKey,
          {
            brandId: OWN_BRAND,
            isOrganizationOverride: false,
            organizationId: ORGANIZATION,
          } as never,
          IngredientCategory.IMAGE as never,
          {} as never,
        )
      ).where,
  ],
  [
    'GET /gifs',
    () =>
      queriedWhere((read) =>
        GifsController.prototype.findAll.call(
          {
            gifsService: { findAll: read },
            loggerService: logger,
          } as never,
          request,
          restrictedKey,
          {} as never,
        ),
      ),
  ],
  [
    'GET /musics',
    async () =>
      MusicsController.prototype.buildFindAllQuery.call(
        {} as never,
        restrictedKey,
        {} as never,
      ).where,
  ],
  [
    'GET /voices',
    () =>
      queriedWhere((read) =>
        new VoiceLibraryService(
          { findAll: read } as never,
          {
            findRange: async () => ({ docs: [], totalDocs: 0 }),
          } as never,
        ).findAll(restrictedKey, {} as never),
      ),
  ],
  [
    'GET /voices/cloned',
    () =>
      queriedWhere((read) =>
        new VoiceLibraryService(
          { findAll: read } as never,
          {} as never,
        ).findCloned(restrictedKey, {} as never),
      ),
  ],
  [
    'GET /avatars',
    () =>
      queriedWhere((read) =>
        AvatarsController.prototype.findAll.call(
          { avatarsService: { findAll: read } } as never,
          request,
          restrictedKey,
          {} as never,
        ),
      ),
  ],
  [
    'GET /organizations/:organizationId/ingredients',
    () =>
      queriedWhere((read) =>
        OrganizationsRelationshipsController.prototype.findAllIngredients.call(
          {
            ingredientsService: { findAll: read },
            inOrganizationScope: (_id: string, work: () => unknown) => work(),
            verifyOrganizationAccess: async () => undefined,
          } as never,
          request,
          ORGANIZATION,
          restrictedKey,
          {} as never,
        ),
      ),
  ],
  [
    'GET /trainings/:trainingId/images',
    () =>
      queriedWhere((read) =>
        trainings(read).getTrainingImages(
          request,
          restrictedKey,
          'training-1',
          {} as never,
        ),
      ),
  ],
  [
    'GET /trainings/:trainingId/sources',
    () =>
      queriedWhere((read) =>
        trainings(read).getTrainingSources(
          request,
          restrictedKey,
          'training-1',
          {} as never,
        ),
      ),
  ],
];

/** Posts always belong to a brand. */
const POST_LISTS: Array<[string, () => Promise<unknown>]> = [
  [
    'GET /personas/:id/posts',
    () =>
      queriedWhere((read) =>
        PersonasContentController.prototype.getPersonaPosts.call(
          Object.assign(Object.create(PersonasContentController.prototype), {
            loggerService: logger,
            postsService: { findAll: read },
          }),
          request,
          PERSONA,
          1,
          10,
          restrictedKey,
        ),
      ),
  ],
  [
    'GET /content/mentions',
    async () => {
      let brandId: unknown;
      await new ContentMentionsController({
        listContentMentions: async (
          _organizationId: string,
          brand: unknown,
        ) => {
          brandId = brand;
          return [];
        },
      } as never).getMentions(restrictedKey);
      return { brandId };
    },
  ],
];

describe('lists for a brand-restricted API key', () => {
  it.each([...SHARED_LISTS, ...POST_LISTS])(
    '%s leaves out a sibling brand',
    async (_route, where) => {
      const query = await where();

      expect(admitsBrand(query, SIBLING_BRAND)).toBe(false);
      expect(admitsBrand(query, OWN_BRAND)).toBe(true);
    },
  );

  it.each(SHARED_LISTS)('%s keeps shared records', async (_route, where) => {
    expect(admitsBrand(await where(), null)).toBe(true);
  });
});
