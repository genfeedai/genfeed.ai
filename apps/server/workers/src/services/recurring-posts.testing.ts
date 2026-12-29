import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';

type Delegate = Record<string, (args: Row) => Promise<Row>>;

/** What a recurring post is stored in, with the keys that stop a second copy. */
export function createPostTables(): ReturnType<typeof createInMemoryTables> {
  return createInMemoryTables({
    relations: {
      post: {
        campaign: { from: 'campaignId', table: 'campaign', to: 'id' },
        children: { from: 'id', isMany: true, table: 'post', to: 'parentId' },
        credential: { from: 'credentialId', table: 'credential', to: 'id' },
        ingredientLinks: {
          from: 'id',
          isMany: true,
          table: 'postIngredient',
          to: 'postId',
        },
        parent: { from: 'parentId', table: 'post', to: 'id' },
        publishApproval: {
          from: 'publishApprovalId',
          table: 'publishApproval',
          to: 'id',
        },
        publishFinalizations: {
          from: 'id',
          isMany: true,
          table: 'postPublishFinalization',
          to: 'postId',
        },
      },
      postIngredient: {
        ingredient: { from: 'ingredientId', table: 'ingredient', to: 'id' },
      },
    },
    unique: {
      post: ['organizationId', 'targetIdempotencyKey'],
      postGroup: ['organizationId', 'idempotencyKey'],
      postPublishFinalization: {
        columns: ['organizationId', 'postId'],
      },
    },
  });
}

/** The approvals of a repeated post; a name given to a source is read back. */
export function createApprovals(
  tables: ReturnType<typeof createInMemoryTables>,
): {
  approve: (request: Row) => Promise<Row>;
  onApprove: () => void;
  readApprover: (
    organizationId: string,
    postId: string,
  ) => Promise<string | undefined>;
} {
  const reader = createInMemoryPrisma(tables) as Record<string, Delegate>;
  const approvals = {
    approve: async ({ transaction, ...request }: Row): Promise<Row> => {
      approvals.onApprove();
      const client = (transaction ?? reader) as Record<string, Delegate>;
      return client.publishApproval.create({ data: request });
    },
    onApprove: (): void => {},
    readApprover: async (
      organizationId: string,
      postId: string,
    ): Promise<string | undefined> => {
      const approval = tables
        .table('publishApproval')
        .find(
          (row) =>
            row.organizationId === organizationId && row.postId === postId,
        );
      return approval ? String(approval.actorUserId) : undefined;
    },
  };
  return approvals;
}
