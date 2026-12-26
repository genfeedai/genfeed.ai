/**
 * Evaluations have no brand column, so the service itself keeps a caller
 * limited to some brands to the evaluations of their content. The statement
 * that decides runs on PostgreSQL in `brand-limit-statements.postgres.spec.ts`.
 */

import { EvaluationsService } from '@api/collections/evaluations/services/evaluations.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { Status } from '@genfeedai/contracts';
import {
  getBrandLimit,
  isRawSqlHandled,
  runWithBrandLimit,
} from '@libs/prisma/brand-limit.context';

const organizationId = 'org-1';
const row = (id: string, overallScore: number) => ({
  data: { overallScore, scores: {}, status: Status.COMPLETED },
  id,
  isDeleted: false,
  organizationId,
  updatedAt: new Date('2026-08-20T00:00:00.000Z'),
});
const ROWS = [row('evaluation-a', 40), row('evaluation-b', 90)];

/** Answers like the database would: brand A holds only `evaluation-a`. */
function createService() {
  const matching = (where: { id?: string | { in: string[] } }) =>
    ROWS.filter(({ id }) =>
      where.id === undefined
        ? true
        : typeof where.id === 'string'
          ? where.id === id
          : where.id.in.includes(id),
    );
  const update = vi.fn(async () => ROWS[0]);
  const prisma = {
    $queryRaw: async (statement: { sql: string; values: unknown[] }) => {
      expect(isRawSqlHandled()).toBe(true);
      expect(statement.values).toContainEqual(getBrandLimit());
      return statement.sql.includes('COUNT(*)')
        ? [{ total: 1 }]
        : [{ id: 'evaluation-a' }];
    },
    evaluation: {
      count: async ({ where }: { where: object }) => matching(where).length,
      findFirst: async ({ where }: { where: object }) =>
        matching(where)[0] ?? null,
      findMany: async ({ where }: { where: object }) => matching(where),
      update,
    },
  };
  const logger = {
    debug: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };
  const none = {} as never;
  return {
    service: new EvaluationsService(
      prisma as never,
      logger as never,
      none,
      none,
      none,
      none,
    ),
    update,
  };
}

const limited = <T>(work: () => Promise<T>) =>
  runWithBrandLimit(['brand-a'], work);

describe('evaluations of a caller limited to some brands', () => {
  it('lists and counts only their evaluations', async () => {
    const { service } = createService();
    const list = () =>
      service.findAll(
        {
          orderBy: { updatedAt: 'desc' },
          where: { isDeleted: false, organizationId },
        },
        { limit: 10, page: 1 },
      );

    const everything = await list();
    const page = await limited(list);

    expect(everything.docs.map(({ id }) => id)).toEqual([
      'evaluation-a',
      'evaluation-b',
    ]);
    expect(page.docs.map(({ id }) => id)).toEqual(['evaluation-a']);
    expect(page).toMatchObject({
      hasNextPage: false,
      nextPage: null,
      page: 1,
      totalDocs: 1,
      totalPages: 1,
    });
  });

  it('finds none of another brand by id', async () => {
    const { service } = createService();
    const find = (id: string) => () => service.findOne({ id, organizationId });

    expect(await find('evaluation-b')()).toMatchObject({ id: 'evaluation-b' });
    expect(await limited(find('evaluation-a'))).toMatchObject({
      id: 'evaluation-a',
    });
    expect(await limited(find('evaluation-b'))).toBeNull();
  });

  it('builds trends from their evaluations only', async () => {
    const { service } = createService();
    const trends = () => service.getEvaluationTrends(organizationId, {});

    const everything = JSON.stringify(await trends());
    const narrowed = JSON.stringify(await limited(trends));

    expect(everything).toContain('65');
    expect(narrowed).toContain('40');
    expect(narrowed).not.toContain('65');
  });

  it('neither compares nor reviews one of another brand', async () => {
    const { service, update } = createService();

    await expect(
      limited(() =>
        service.compareEvaluations(organizationId, {
          evaluationIds: ['evaluation-a', 'evaluation-b'],
        }),
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      limited(() =>
        service.recordReviewerFeedback(
          'evaluation-b',
          organizationId,
          'user-1',
          { reviewerScore: 10 },
        ),
      ),
    ).rejects.toThrow('not found');
    expect(update).not.toHaveBeenCalled();
  });
});
