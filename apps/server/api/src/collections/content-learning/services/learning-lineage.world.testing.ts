import {
  LearningDependencyService,
  learningOrgFence,
} from '@api/collections/content-learning/services/learning-dependency.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import type { LearningDependencyKindV1 } from '@genfeedai/contracts/interfaces/analytics/content-learning.interface';
import { asPrismaService } from '@libs/prisma/prisma.mock';

export const ORG = 'org-a';
export const OTHER_ORG = 'org-b';

type SourceRef = {
  id: string;
  kind: LearningDependencyKindV1;
  /** Left out for a kind that belongs to no organization. */
  organizationId?: string;
};

/**
 * The real dependency service over in-memory tables. Postgres keeps the locks,
 * so the world lists them next to the queries, in the order they were sent.
 */
export function createLineageWorld() {
  const tables = createInMemoryTables({
    defaults: {
      contentLearningDependency: { valid: true },
      contentLearningRelease: {
        activeCells: [],
        invalidationRevision: 0,
        revision: 0,
        stage: 'candidate',
        synthetic: false,
      },
    },
    unique: {
      contentLearningDependency: [
        'sourceKind',
        'sourceId',
        'sourceVersion',
        'derivedKind',
        'derivedId',
      ],
      contentLearningExperimentEvent: [
        { columns: ['experimentId', 'organizationId', 'eventKey'] },
        { columns: ['fingerprint'] },
      ],
      contentLearningOperation: ['actorId', 'scope', 'requestId'],
    },
  });
  const statements: string[] = [];
  const database = { failure: undefined as Error | undefined };
  const prisma = asPrismaService(
    createInMemoryPrisma(tables, {
      methods: {
        $queryRaw: async (sql: TemplateStringsArray, ...values: unknown[]) => {
          if (database.failure) throw database.failure;
          statements.push(
            sql.reduce((text, part, i) => `${text}${values[i - 1]}${part}`),
          );
          return [];
        },
      },
      onQuery: (statement) => {
        statements.push(statement);
      },
    }) as object,
  );
  const dependencies = new LearningDependencyService(prisma);

  return {
    database,
    dependencies,
    prisma,
    statements,
    tables,
    /** Stores that one row was derived from another, as the services do. */
    link: (source: SourceRef, derived: SourceRef) =>
      prisma.$transaction(async (tx) => {
        await learningOrgFence(tx, ORG, 'shared');
        const [from, to] = [source, derived].map((ref) =>
          dependencies.resolve(
            ref.kind,
            ref.id,
            ref.organizationId ?? null,
            tx,
          ),
        );
        return dependencies.link(tx, await from, await to);
      }),
    /** The sources a row was derived from, with the version it used. */
    sourcesOf: (kind: LearningDependencyKindV1, id: string): Row[] =>
      tables
        .table('contentLearningDependency')
        .filter((row) => row.derivedKind === kind && row.derivedId === id)
        .map(
          ({ sourceId, sourceKind, sourceOrganizationId, sourceVersion }) => ({
            id: sourceId,
            kind: sourceKind,
            organizationId: sourceOrganizationId,
            version: sourceVersion,
          }),
        ),
  };
}
