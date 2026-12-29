import { NotFoundException } from '@api/exceptions/not-found.exception';
import { ValidationException } from '@api/exceptions/validation.exception';
import { decodeKeysetCursor } from '@api/helpers/utils/keyset-cursor/keyset-cursor.util';
import {
  createRecords,
  RecordService,
} from '@api/shared/services/base/base.world.testing';
import type { Row } from '@api/shared/testing/in-memory-tables';
import { runWithBrandLimit } from '@libs/prisma/brand-limit.context';

vi.unmock('@genfeedai/prisma');

const ORG = 'org-a';
const OTHER_ORG = 'org-b';

const ids = (rows: unknown[]): unknown[] => rows.map((row) => (row as Row).id);

const day = (n: number): Date => new Date(Date.UTC(2026, 9, n));

/** Own, deleted and foreign ingredients, oldest first. */
function library() {
  const records = createRecords();
  records.add('ingredient', {
    createdAt: day(1),
    id: 'old',
    organizationId: ORG,
  });
  records.add('ingredient', {
    createdAt: day(2),
    id: 'new',
    organizationId: ORG,
  });
  records.add('ingredient', {
    createdAt: day(3),
    id: 'gone',
    isDeleted: true,
    organizationId: ORG,
  });
  records.add('ingredient', {
    createdAt: day(4),
    id: 'foreign',
    organizationId: OTHER_ORG,
  });
  const service = records.serviceFor('ingredient');
  const row = (id: string): Row =>
    records.rows('ingredient').find((found) => found.id === id) ?? {};
  return { ...records, row, service };
}

const listed = async (
  service: RecordService,
  where: Row = { organizationId: ORG },
) => ids((await service.findAll({ where }, {})).docs);

describe('BaseService', () => {
  describe('creating', () => {
    it('stores the row and returns it with the relations asked for', async () => {
      const { add, rows, service } = library();
      add('metadata', { id: 'meta', width: 100 });

      const created = await service.create(
        { metadataId: 'meta', organizationId: ORG },
        ['metadata'],
      );

      expect(created).toMatchObject({ metadata: { width: 100 } });
      expect(rows('ingredient').at(-1)).toMatchObject({
        id: created.id,
        organizationId: ORG,
      });
    });

    it('writes enum values as the database spells them', async () => {
      const { row, service } = library();

      const created = await service.create({
        category: 'image-edit',
        status: 'completed',
      });

      expect(row(created.id as string)).toMatchObject({
        category: 'IMAGE_EDIT',
        status: 'GENERATED',
      });
    });

    it('leaves out fields that hold nothing the database accepts', async () => {
      const { row, service } = library();

      const created = await service.create({
        cdnUrl: undefined,
        // A required column cannot be filtered or set to "not null".
        scope: { not: null },
      });

      expect(row(created.id as string).scope).toBe('USER');
      expect(row(created.id as string)).not.toHaveProperty('cdnUrl');
    });

    it.each([null, undefined])('refuses %s as data', async (data) => {
      const { rows, service } = library();

      await expect(
        service.create(data as unknown as Row),
      ).rejects.toBeInstanceOf(ValidationException);
      expect(rows('ingredient')).toHaveLength(4);
    });

    it('passes on and logs a database failure', async () => {
      const { database, log, service } = library();
      database.onQuery = async () => {
        throw new Error('db down');
      };

      await expect(service.create({})).rejects.toThrow('db down');
      expect(log.errors).toEqual(['Failed to create document']);
    });

    it('keeps what a subclass adds to every write', async () => {
      const { prisma, rows } = library();
      class Stamped extends RecordService {
        protected override normalizeData(data: unknown): Row {
          return { ...super.normalizeData(data), cdnUrl: 'stamped' };
        }
      }

      await new Stamped(prisma, 'ingredient').create({});

      expect(rows('ingredient').at(-1)?.cdnUrl).toBe('stamped');
    });
  });

  describe('listing', () => {
    it('pages the live rows, newest first', async () => {
      const { add, service } = library();
      for (let n = 5; n <= 27; n++)
        add('ingredient', {
          createdAt: day(n),
          id: `row-${n}`,
          organizationId: ORG,
        });

      const page = await service.findAll(
        { where: { organizationId: ORG } },
        { limit: 10, page: 2 },
      );

      expect(ids(page.docs)).toEqual(
        Array.from({ length: 10 }, (_, i) => `row-${17 - i}`),
      );
      expect(page).toMatchObject({
        hasNextPage: true,
        hasPrevPage: true,
        nextPage: 3,
        pagingCounter: 11,
        prevPage: 1,
        totalDocs: 25,
        totalPages: 3,
      });
    });

    it('returns everything when pagination is off, up to an explicit limit', async () => {
      const { service } = library();
      const where = { organizationId: ORG };

      const all = await service.findAll({ where }, { pagination: false });
      const capped = await service.findAll(
        { where },
        { limit: 1, pagination: false },
      );

      expect(all).toMatchObject({ totalDocs: 2, totalPages: 1 });
      expect(ids(all.docs)).toEqual(['new', 'old']);
      expect(ids(capped.docs)).toEqual(['new']);
    });

    it.each([
      ['live rows by default', {}, ['new', 'old']],
      ['only deleted rows when asked', { isDeleted: true }, ['gone']],
      [
        'both when the filter is explicitly undefined',
        { isDeleted: undefined },
        ['gone', 'new', 'old'],
      ],
    ])('shows %s', async (_, filter, expected) => {
      const { service } = library();
      const where = { organizationId: ORG, ...filter };

      expect(await listed(service, where)).toEqual(expected);
      expect(ids(await service.find(where)).sort()).toEqual(
        [...expected].sort(),
      );
    });

    it('asks a model without soft delete for nothing it does not have', async () => {
      const { add, serviceFor } = createRecords();
      add('apiKey', { id: 'key', organizationId: ORG });
      const keys = serviceFor('apiKey');

      expect(await listed(keys)).toEqual(['key']);
      expect(ids(await keys.find({ organizationId: ORG }))).toEqual(['key']);
      expect(ids(await keys.findAllByOrganization(ORG))).toEqual(['key']);
      await expect(
        keys.patchAll({ isDeleted: false, organizationId: ORG }, {}),
      ).resolves.toEqual({ modifiedCount: 1 });
    });

    it('applies the where, order, include and select it is given', async () => {
      const { add, row, service } = library();
      add('metadata', { id: 'meta', width: 100 });
      row('old').metadataId = 'meta';

      const included = await service.findAll(
        {
          include: { metadata: true },
          orderBy: { createdAt: 1 },
          where: { organizationId: ORG },
        },
        {},
      );
      const selected = await service.findAll(
        { select: { id: true }, where: { id: 'old' } },
        {},
      );

      expect(ids(included.docs)).toEqual(['old', 'new']);
      expect(included.docs[0]).toMatchObject({ metadata: { width: 100 } });
      expect(selected.docs).toEqual([{ id: 'old' }]);
    });

    it.each(['include', 'select'])(
      'refuses to %s a field the model does not have',
      async (kind) => {
        const { service } = library();

        await expect(
          service.findAll({ [kind]: { nonsense: true }, where: {} }, {}),
        ).rejects.toBeInstanceOf(ValidationException);
      },
    );

    it.each([
      ['ingredient', 'status', 'generated', 'GENERATED'],
      ['ingredient', 'status', 'completed', 'GENERATED'],
      ['ingredient', 'category', 'image', 'IMAGE'],
      ['ingredient', 'category', 'image-edit', 'IMAGE_EDIT'],
      ['ingredient', 'scope', 'public', 'PUBLIC'],
      ['article', 'status', 'public', 'PUBLISHED'],
      ['apiKey', 'category', 'opuspro', 'OPUS_PRO'],
      // A plain string column keeps the value as written.
      ['workflow', 'status', 'active', 'active'],
    ])('finds %s rows by %s=%s', async (model, field, asked, stored) => {
      const { add, serviceFor } = createRecords();
      add(model, { [field]: stored, id: 'match' });
      add(model, { [field]: 'SOMETHING_ELSE', id: 'other' });

      expect(await listed(serviceFor(model), { [field]: asked })).toEqual([
        'match',
      ]);
    });

    it('translates enum values nested in AND clauses and operators', async () => {
      const { row, service } = library();
      Object.assign(row('old'), {
        brandId: 'brand-1',
        category: 'VIDEO',
        status: 'GENERATED',
      });
      Object.assign(row('new'), { category: 'VIDEO', status: 'GENERATED' });

      expect(
        await listed(service, {
          AND: [
            {
              brandId: { not: null },
              category: 'video',
              status: { in: ['completed', 'processing'] },
            },
          ],
        }),
      ).toEqual(['old']);
    });

    it('drops "not null" on a required column and keeps real null filters', async () => {
      const { database, service } = library();

      expect(
        await listed(service, {
          OR: [{ brandId: null, organizationId: ORG }],
          scope: { not: null },
        }),
      ).toEqual(['new', 'old']);
      expect(database.queries[0].args.where).not.toHaveProperty('scope');
    });

    it('filters inside a JSON column', async () => {
      const { row, service } = library();
      row('old').providerData = { handle: '@creator' };

      expect(
        await listed(service, {
          providerData: { equals: '@creator', path: ['handle'] },
        }),
      ).toEqual(['old']);
    });

    it('warns about a filter on a field the model lacks, and only then', async () => {
      const { log, service } = library();

      await listed(service);
      expect(log.warnings).toEqual([]);

      await listed(service, { nonsense: 'x' });
      expect(log.warnings).toEqual([
        [
          expect.stringContaining('unknown field "nonsense"'),
          expect.objectContaining({ field: 'nonsense', model: 'ingredient' }),
        ],
      ]);
    });
  });

  describe('keyset paging', () => {
    const sort = { direction: -1, field: 'createdAt' } as const;

    it('walks every row once, ties included, without counting', async () => {
      const { add, database, service } = library();
      add('ingredient', {
        createdAt: day(2),
        id: 'tied',
        organizationId: ORG,
      });
      const where = { organizationId: ORG };

      const first = await service.findAllByKeyset(
        { where },
        { limit: 2, sort },
      );
      const second = await service.findAllByKeyset(
        { where },
        {
          cursor: decodeKeysetCursor(first.nextCursor ?? '', sort),
          limit: 2,
          sort,
        },
      );

      expect(ids(first.docs)).toEqual(['tied', 'new']);
      expect(first.hasMore).toBe(true);
      expect(ids(second.docs)).toEqual(['old']);
      expect(second).toMatchObject({ hasMore: false, nextCursor: null });
      expect(database.queries.map(({ statement }) => statement)).not.toContain(
        'ingredient.count',
      );
    });
  });

  describe('caching pages', () => {
    /** A page is in the cache, and a row has since appeared behind its back. */
    const cachedPage = async () => {
      const records = library();
      await listed(records.service);
      records.add('ingredient', {
        createdAt: day(5),
        id: 'unseen',
        organizationId: ORG,
      });
      return records;
    };

    it('serves the stored page until something writes through the service', async () => {
      const { service } = await cachedPage();

      expect(await listed(service)).toEqual(['new', 'old']);
      const fresh = await service.findAll(
        { where: { organizationId: ORG } },
        {},
        false,
      );
      expect(ids(fresh.docs)).toContain('unseen');
    });

    it.each([
      ['create', (s: RecordService) => s.create({ organizationId: ORG })],
      ['patch', (s: RecordService) => s.patch('old', { cdnUrl: 'x' })],
      [
        'patchOneWhere',
        (s: RecordService) => s.patchOneWhere({ id: 'old' }, {}),
      ],
      ['remove', (s: RecordService) => s.remove('old')],
      [
        'patchAll',
        (s: RecordService) => s.patchAll({ organizationId: ORG }, {}),
      ],
      [
        'patchAll across organizations',
        (s: RecordService) => s.patchAll({ id: 'old' }, {}),
      ],
    ])('reads again after %s', async (name, write) => {
      const records = library();
      // The cross-organization write can only clear untagged pages.
      const where: Row =
        name === 'patchAll across organizations' ? {} : { organizationId: ORG };
      await listed(records.service, where);
      records.add('ingredient', { id: 'unseen', organizationId: ORG });

      await write(records.service);

      expect(await listed(records.service, where)).toContain('unseen');
    });

    it('keeps one organization’s page when another organization writes', async () => {
      const { service } = await cachedPage();

      await service.create({ organizationId: OTHER_ORG });
      await service.patch('foreign', { cdnUrl: 'x' });

      expect(await listed(service)).toEqual(['new', 'old']);
    });

    it('keeps one model’s pages when another model is written', async () => {
      const { serviceFor, service } = await cachedPage();

      await serviceFor('article').create({ organizationId: ORG });

      expect(await listed(service)).toEqual(['new', 'old']);
    });

    it('does not answer one organization with another’s page', async () => {
      const { service } = library();

      expect(await listed(service)).toEqual(['new', 'old']);
      expect(await listed(service, { organizationId: OTHER_ORG })).toEqual([
        'foreign',
      ]);
    });

    it('neither reads nor stores a shared page for a brand-limited run', async () => {
      const { add, service } = await cachedPage();

      const limited = await runWithBrandLimit(['brand-a'], () =>
        listed(service),
      );
      expect(limited).toContain('unseen');

      add('ingredient', { id: 'later', organizationId: OTHER_ORG });
      await runWithBrandLimit(['brand-a'], () =>
        listed(service, { organizationId: OTHER_ORG }),
      );
      add('ingredient', { id: 'latest', organizationId: OTHER_ORG });
      expect(await listed(service, { organizationId: OTHER_ORG })).toContain(
        'latest',
      );
    });

    it('does not store a page that a write overtook', async () => {
      const { add, cache, database, service } = library();
      database.onQuery = async (statement) => {
        if (statement === 'ingredient.count')
          await cache.invalidateByTags([`collection:ingredient:org:${ORG}`]);
      };
      await listed(service);
      database.onQuery = async () => {};
      add('ingredient', { id: 'unseen', organizationId: ORG });

      expect(await listed(service)).toContain('unseen');
    });
  });

  describe('finding one', () => {
    it('returns the live row that matches, or null', async () => {
      const { service } = library();

      await expect(
        service.findOne({ organizationId: ORG, id: 'old' }),
      ).resolves.toMatchObject({ id: 'old' });
      await expect(service.findOne({ id: 'gone' })).resolves.toBeNull();
      await expect(
        service.findOne({ id: 'gone', isDeleted: true }),
      ).resolves.toMatchObject({ id: 'gone' });
    });

    it.each([undefined, null, ''])(
      'never answers an id of %j with some other row',
      async (id) => {
        const { service } = library();

        await expect(service.findOne({ id })).resolves.toBeNull();
        await expect(
          service.findOneSelect({ id }, { id: true }),
        ).resolves.toBeNull();
      },
    );

    it('still searches when a filter other than the id is undefined', async () => {
      const { service } = library();

      await expect(
        service.findOne({ id: 'old', status: undefined }),
      ).resolves.toMatchObject({ id: 'old' });
    });

    it('returns only the selected columns', async () => {
      const { service } = library();

      await expect(
        service.findOneSelect({ id: 'old' }, { organizationId: true }),
      ).resolves.toEqual({ organizationId: ORG });
    });

    it('loads the selected and nested relations asked for', async () => {
      const { add, row, service } = library();
      add('prompt', { id: 'prompt', original: 'a cat' });
      add('metadata', { id: 'meta', promptId: 'prompt', width: 100 });
      row('old').metadataId = 'meta';

      await expect(
        service.findOne({ id: 'old' }, [
          { path: 'metadata', select: ['width'] },
        ]),
      ).resolves.toMatchObject({ metadata: { width: 100 } });
      const nested = await service.findOne({ id: 'old' }, [
        { path: 'metadata', populate: { path: 'prompt' } },
      ]);
      expect(nested).toMatchObject({
        metadata: { prompt: { original: 'a cat' } },
      });
    });

    it('refuses a search without parameters', async () => {
      const { service } = library();

      await expect(
        service.findOne(null as unknown as Row),
      ).rejects.toBeInstanceOf(ValidationException);
    });

    it.each([
      // A new build that boots before its migration has run.
      ['P2022', 'warnings'],
      ['P2010', 'errors'],
    ] as const)('passes on a %s failure and logs it in %s', async (...args) => {
      const [code, level] = args;
      const { database, log, service } = library();
      const failure = Object.assign(new Error('boom'), { code });
      database.onQuery = async () => {
        throw failure;
      };

      await expect(service.findOne({ id: 'old' })).rejects.toBe(failure);
      expect(log[level]).toHaveLength(1);
      expect([...log.errors, ...log.warnings]).toHaveLength(1);
    });

    it('requires the row to belong to the organization', async () => {
      const { service } = library();

      await expect(service.requireOne('old', ORG)).resolves.toMatchObject({
        id: 'old',
      });
      await expect(service.requireOne('foreign', ORG)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      await expect(service.requireOne('gone', ORG)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('updating and removing', () => {
    it('updates the row by id, translating enums and keeping nulls', async () => {
      const { row, service } = library();
      row('old').brandId = 'brand-1';

      const updated = await service.patch('old', {
        brandId: null,
        status: 'generated',
      });

      expect(updated).toMatchObject({ id: 'old', status: 'GENERATED' });
      expect(row('old')).toMatchObject({ brandId: null, status: 'GENERATED' });
    });

    it.each([
      ['', {}],
      ['old', null],
    ])('refuses to patch %j with %j', async (id, data) => {
      const { service } = library();

      await expect(service.patch(id, data as Row)).rejects.toBeInstanceOf(
        ValidationException,
      );
    });

    it('fails a patch of a row that is not there', async () => {
      const { log, service } = library();

      await expect(service.patch('missing', {})).rejects.toMatchObject({
        code: 'P2025',
      });
      expect(log.errors).toEqual(['Failed to update document']);
    });

    it('updates one row only within the extra scope given', async () => {
      const { row, service } = library();

      await expect(
        service.patchOneWhere(
          { id: 'foreign', organizationId: ORG },
          { cdnUrl: 'x' },
        ),
      ).resolves.toBeNull();
      expect(row('foreign').cdnUrl).toBeUndefined();
    });

    it('updates every live match and says how many', async () => {
      const { row, service } = library();

      await expect(
        service.patchAll({ organizationId: ORG }, { cdnUrl: 'x' }),
      ).resolves.toEqual({ modifiedCount: 2 });
      expect(row('gone').cdnUrl).toBeUndefined();
      expect(row('foreign').cdnUrl).toBeUndefined();
    });

    it.each([
      [{ isDeleted: true }, 1],
      [{ isDeleted: undefined }, 3],
    ])('bulk updates deleted rows with %j', async (filter, count) => {
      const { service } = library();

      await expect(
        service.patchAll({ organizationId: ORG, ...filter }, { cdnUrl: 'x' }),
      ).resolves.toEqual({ modifiedCount: count });
    });

    it.each([
      [null, {}],
      [{}, null],
    ])('refuses a bulk update of %j with %j', async (filter, update) => {
      const { service } = library();

      await expect(
        service.patchAll(filter as Row, update as Row),
      ).rejects.toBeInstanceOf(ValidationException);
    });

    it('soft deletes, keeping the row', async () => {
      const { row, rows, service } = library();

      await expect(service.remove('old')).resolves.toMatchObject({
        id: 'old',
      });
      expect(row('old').isDeleted).toBe(true);
      expect(rows('ingredient')).toHaveLength(4);
      await expect(service.remove('')).rejects.toBeInstanceOf(
        ValidationException,
      );
    });
  });

  describe('organization helpers', () => {
    it('lists the organization’s live rows with the extra filters', async () => {
      const { row, service } = library();
      row('old').brandId = 'brand-1';
      row('new').isFavorite = true;

      const found = async (filters?: Row) =>
        ids(await service.findAllByOrganization(ORG, filters));

      expect(await found()).toEqual(['new', 'old']);
      expect(await found({ brandId: 'brand-1' })).toEqual(['old']);
      expect(await found({ isFavorite: true })).toEqual(['new']);
      expect(await found({ id: ['old', 'foreign'] })).toEqual(['old']);
      expect(await found({ brandId: undefined })).toEqual(['new', 'old']);
    });

    it('sorts by each key in turn', async () => {
      const { row, service } = library();
      Object.assign(row('old'), { order: 1, version: 2 });
      Object.assign(row('new'), { order: 1, version: 1 });

      expect(
        ids(
          await service.findAllByOrganization(
            ORG,
            {},
            { order: 1, version: 1 },
          ),
        ),
      ).toEqual(['new', 'old']);
      expect(
        ids(
          await service.findAllByOrganization(
            ORG,
            {},
            { order: 1, version: -1 },
          ),
        ),
      ).toEqual(['old', 'new']);
    });

    it('sets a flag only on a live row of the organization', async () => {
      const { row, service } = library();
      const flag = (id: string) =>
        service.updateEntityFlag(id, ORG, 'isFavorite');

      await expect(flag('old')).resolves.toMatchObject({ isFavorite: true });
      await expect(flag('foreign')).resolves.toBeNull();
      await expect(flag('gone')).resolves.toBeNull();
      expect(row('foreign').isFavorite).toBeUndefined();
      expect(row('gone').isFavorite).toBeUndefined();
    });

    it('sets a flag in bulk only on the organization’s live rows', async () => {
      const { row, service } = library();

      await expect(
        service.bulkUpdateEntityFlag(
          ['old', 'new', 'gone', 'foreign'],
          ORG,
          'isFavorite',
        ),
      ).resolves.toEqual({ modifiedCount: 2 });
      expect(row('foreign').isFavorite).toBeUndefined();
      expect(row('gone').isFavorite).toBeUndefined();
    });
  });

  describe('subclass extension points', () => {
    it('logs an operation under the subclass name', () => {
      const { log, service } = library();

      service.logOperation('sync', 'started');
      service.logOperation('sync', 'failed', 'boom');

      expect(log.lines).toEqual(['RecordService sync started']);
      expect(log.errors).toEqual(['RecordService sync failed']);
    });

    it('follows a subclass that says a column is not there', async () => {
      const { prisma } = library();
      class NoSoftDelete extends RecordService {
        protected override modelHasField(field: string): boolean {
          return field !== 'isDeleted' && super.modelHasField(field);
        }
      }

      const found = await new NoSoftDelete(prisma, 'ingredient').find({
        organizationId: ORG,
      });

      expect(ids(found)).toContain('gone');
    });

    it('applies a subclass filter rewrite inside AND and OR clauses', async () => {
      const { prisma } = library();
      class Aliased extends RecordService {
        protected override normalizeWhere(where: Row = {}): Row {
          const { key, ...rest } = where;
          return super.normalizeWhere(
            key === undefined ? rest : { ...rest, id: key },
          );
        }
      }
      const service = new Aliased(prisma, 'ingredient');

      expect(ids(await service.find({ OR: [{ key: 'old' }] }))).toEqual([
        'old',
      ]);
      expect(ids(await service.find({ AND: [{ key: 'new' }] }))).toEqual([
        'new',
      ]);
    });
  });
});
