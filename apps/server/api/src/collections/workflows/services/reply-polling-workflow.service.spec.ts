import { TwitterSocialAdapter } from '@api/collections/workflows/services/adapters/twitter-social.adapter';
import { ReplyPollingWorkflowService } from '@api/collections/workflows/services/reply-polling-workflow.service';
import { actionContractFor } from '@api/shared/testing/action-contract.fixture';
import type { Prisma } from '@genfeedai/prisma';
import { describe, expect, it, vi } from 'vitest';

type StoredConfig = {
  metadata?: { pollState?: Record<string, string> };
  [key: string]: unknown;
};

/**
 * In-memory workflow row that applies the poll-state statement the way
 * Postgres does: it sets only this node's key and `lastPolledAt` inside the
 * stored JSON and leaves every other part of the stored config alone.
 */
function buildPollStateStore(
  initial: StoredConfig,
  stored: {
    id: string;
    nodes: object[];
    organizationId: string;
    [key: string]: unknown;
  }[] = [],
  accounts: Record<string, unknown>[] = [],
) {
  const row = { config: structuredClone(initial) };
  const prisma = {
    credential: {
      findMany: vi.fn(
        async ({ where }: { where: { organizationId: string } }) =>
          accounts.filter(
            (account) => account.organizationId === where.organizationId,
          ),
      ),
    },
    workflow: {
      findMany: vi.fn(
        async ({ where }: { where: { id?: string; organizationId: string } }) =>
          stored
            .filter(
              (workflow) =>
                workflow.organizationId === where.organizationId &&
                (!where.id || workflow.id === where.id),
            )
            .map(({ nodes, ...workflow }) => ({
              ...workflow,
              config: row.config,
              currentVersion: { graph: { nodes } },
            })),
      ),
    },
    $executeRaw: vi.fn(async (sql: Prisma.Sql) => {
      const values = sql.values as string[];
      const polledAt = values[0];
      const hasCursor = values.length === 5;
      const pollState = {
        ...(row.config.metadata?.pollState ?? {}),
        lastPolledAt: polledAt,
        ...(hasCursor ? { [values[1]]: values[2] } : {}),
      };
      row.config = {
        ...row.config,
        metadata: { ...(row.config.metadata ?? {}), pollState },
      };
      return 1;
    }),
  };
  return { prisma, row };
}

describe('ReplyPollingWorkflowService atomic actions', () => {
  function buildService() {
    return new ReplyPollingWorkflowService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
  }

  it('adapts one credential into the registered reply-bot workflow request', () => {
    expect(
      buildService().prepareReplyBotTarget('org-1', {
        item: { credentialId: 'credential-1' },
      }),
    ).toEqual({ credentialId: 'credential-1', organizationId: 'org-1' });
  });

  it('summarizes one child workflow result without invoking reply orchestration', () => {
    expect(
      buildService().finalizeReplyBotTarget({
        results: [
          { errors: 1, repliesSent: 2 },
          { errors: 0, repliesSent: 1 },
        ],
      }),
    ).toEqual({ errors: 1, status: 'processed', triggered: 3 });
  });

  describe('processSocialTriggerWorkflow', () => {
    const nodeA = { id: 'node-a', type: 'mentionTrigger' };
    const nodeB = { id: 'node-b', type: 'mentionTrigger' };
    const baseWorkflow = {
      config: { keep: 'original' },
      id: 'wf-1',
      organizationId: 'org-1',
      userId: 'user-1',
    };
    const storedWorkflow = { ...baseWorkflow, nodes: [nodeA, nodeB] };

    function buildPoller(
      store: ReturnType<typeof buildPollStateStore>,
      eventIds: Record<string, string | null>,
      data: Record<string, unknown> = {},
    ) {
      const queued: Array<{ event: unknown; jobId?: string }> = [];
      const queue = {
        queueTriggerEvent: vi.fn(
          async (event: unknown, options?: { jobId?: string }) => {
            queued.push({ event, jobId: options?.jobId });
            return options?.jobId ?? 'job';
          },
        ),
      };
      const service = new ReplyPollingWorkflowService(
        {} as never,
        store.prisma as never,
        queue as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        { error: vi.fn(), warn: vi.fn() } as never,
      );
      vi.spyOn(
        service as unknown as {
          checkTrigger: (...args: unknown[]) => Promise<unknown>;
        },
        'checkTrigger',
      ).mockImplementation(async (_workflow, node, lastEventId) => {
        const eventId = eventIds[(node as { id: string }).id];
        if (!eventId || eventId === lastEventId) return null;
        return { data, lastEventId: eventId, platform: 'twitter' };
      });
      return { queued, service };
    }

    it('keeps every trigger node cursor when two nodes of one workflow are polled', async () => {
      const store = buildPollStateStore(baseWorkflow.config, [storedWorkflow]);
      const { service } = buildPoller(store, {
        'node-a': 'evt-a',
        'node-b': 'evt-b',
      });

      await service.processSocialTriggerWorkflow('org-1', {
        item: { node: nodeA, workflow: baseWorkflow },
      });
      await service.processSocialTriggerWorkflow('org-1', {
        item: { node: nodeB, workflow: baseWorkflow },
      });

      expect(store.row.config.metadata?.pollState).toMatchObject({
        'node-a': 'evt-a',
        'node-b': 'evt-b',
      });
      expect(store.row.config.keep).toBe('original');
    });

    it('enqueues nothing on a second poll with no new events', async () => {
      const store = buildPollStateStore(baseWorkflow.config, [storedWorkflow]);
      const { queued, service } = buildPoller(store, { 'node-a': 'evt-a' });

      await service.processSocialTriggerWorkflow('org-1', {
        item: { node: nodeA, workflow: baseWorkflow },
      });
      const stored = store.row.config.metadata?.pollState ?? {};
      const second = await service.processSocialTriggerWorkflow('org-1', {
        item: {
          node: nodeA,
          workflow: {
            ...baseWorkflow,
            config: { metadata: { pollState: stored } },
          },
        },
      });

      expect(queued).toHaveLength(1);
      expect(second.triggered).toBe(0);
      expect(store.row.config.metadata?.pollState?.['node-a']).toBe('evt-a');
    });

    it.each(['mentionedAt', 'commentedAt', 'detectedAt'])(
      'moves past an event older than a day by %s without running it',
      async (timeKey) => {
        const pollEventAged = async (hours: number) => {
          const store = buildPollStateStore(baseWorkflow.config, [
            storedWorkflow,
          ]);
          const { queued, service } = buildPoller(
            store,
            { 'node-a': 'evt-a' },
            {
              [timeKey]: new Date(
                Date.now() - hours * 60 * 60 * 1000,
              ).toISOString(),
            },
          );
          const result = await service.processSocialTriggerWorkflow('org-1', {
            item: { node: nodeA, workflow: baseWorkflow },
          });
          return {
            cursor: store.row.config.metadata?.pollState?.['node-a'],
            queued: queued.length,
            result,
          };
        };

        expect(await pollEventAged(25)).toEqual({
          cursor: 'evt-a',
          queued: 0,
          result: { errors: 0, status: 'processed', triggered: 0 },
        });
        expect(await pollEventAged(23)).toEqual({
          cursor: 'evt-a',
          queued: 1,
          result: { errors: 0, status: 'processed', triggered: 1 },
        });
      },
    );

    it('never lets two brands with reply workflows answer each other', async () => {
      const accounts = ['brand-a', 'brand-b'].map((brandId) => ({
        brandId,
        externalHandle: `@${brandId}`,
        externalId: `id-${brandId}`,
        organizationId: 'org-1',
        username: null,
      }));
      /** The brand's mention workflow finds a post by this author. */
      const mentionedBy = async (brandId: string, author: string) => {
        const store = buildPollStateStore(
          baseWorkflow.config,
          [{ ...storedWorkflow, brandId }],
          accounts,
        );
        const { queued, service } = buildPoller(
          store,
          { 'node-a': 'evt-a' },
          { authorId: author, authorUsername: author },
        );
        await service.processSocialTriggerWorkflow('org-1', {
          item: { node: nodeA, workflow: baseWorkflow },
        });
        return {
          cursor: store.row.config.metadata?.pollState?.['node-a'],
          queued: queued.length,
        };
      };

      // Past the event, but no run: the next poll reads on.
      const skipped = { cursor: 'evt-a', queued: 0 };
      expect(await mentionedBy('brand-a', 'Brand-B')).toEqual(skipped);
      expect(await mentionedBy('brand-b', 'Brand-A')).toEqual(skipped);
      expect(await mentionedBy('brand-b', 'customer')).toEqual({
        cursor: 'evt-a',
        queued: 1,
      });
    });

    it('starts nothing and reads the event again when the account lookup fails', async () => {
      const store = buildPollStateStore(baseWorkflow.config, [storedWorkflow]);
      const author = { authorId: 'customer', authorUsername: 'customer' };
      const { queued, service } = buildPoller(
        store,
        { 'node-a': 'evt-a' },
        author,
      );
      const poll = () =>
        service.processSocialTriggerWorkflow('org-1', {
          item: { node: nodeA, workflow: baseWorkflow },
        });
      const cursorBefore = store.row.config.metadata?.pollState?.['node-a'];
      store.prisma.credential.findMany.mockRejectedValueOnce(
        new Error('no database'),
      );

      expect(await poll()).toMatchObject({ errors: 1, triggered: 0 });
      expect(queued).toHaveLength(0);
      expect(store.row.config.metadata?.pollState?.['node-a']).toBe(
        cursorBefore,
      );

      expect(await poll()).toMatchObject({ errors: 0, triggered: 1 });
      expect(queued).toHaveLength(1);
    });

    it('keeps config saved by a user between the read and the write', async () => {
      const store = buildPollStateStore(baseWorkflow.config, [storedWorkflow]);
      const { service } = buildPoller(store, { 'node-a': 'evt-a' });
      const snapshot = { ...baseWorkflow, config: { keep: 'original' } };

      store.row.config = { ...store.row.config, keep: 'edited by user' };
      await service.processSocialTriggerWorkflow('org-1', {
        item: { node: nodeA, workflow: snapshot },
      });

      expect(store.row.config.keep).toBe('edited by user');
      expect(store.row.config.metadata?.pollState?.['node-a']).toBe('evt-a');
    });

    it('gives the same platform event the same job id', async () => {
      const first = buildPoller(
        buildPollStateStore(baseWorkflow.config, [storedWorkflow]),
        {
          'node-a': 'evt-a',
        },
      );
      const second = buildPoller(
        buildPollStateStore(baseWorkflow.config, [storedWorkflow]),
        {
          'node-a': 'evt-a',
        },
      );

      await first.service.processSocialTriggerWorkflow('org-1', {
        item: { node: nodeA, workflow: baseWorkflow },
      });
      await second.service.processSocialTriggerWorkflow('org-1', {
        item: { node: nodeA, workflow: baseWorkflow },
      });

      expect(first.queued[0].jobId).toBe('social-trigger-wf-1-node-a-evt-a');
      expect(second.queued[0].jobId).toBe(first.queued[0].jobId);
    });

    it('polls the stored workflow, whatever else the item holds', async () => {
      const store = buildPollStateStore(baseWorkflow.config, [storedWorkflow]);
      const { queued, service } = buildPoller(store, { 'node-a': 'evt-a' });

      await service.processSocialTriggerWorkflow('org-1', {
        item: {
          node: { id: 'node-a', type: 'keywordTrigger' },
          workflow: { id: 'wf-1', organizationId: 'org-2', userId: 'user-2' },
        },
      });

      expect(queued.map((entry) => entry.event)).toEqual([
        expect.objectContaining({
          organizationId: 'org-1',
          type: 'mentionTrigger',
          userId: 'user-1',
        }),
      ]);
    });

    it.each([
      ['another organization', 'org-2', 'node-a'],
      ['a step it no longer has', 'org-1', 'node-z'],
    ])('polls nothing for %s', async (_case, organizationId, nodeId) => {
      const store = buildPollStateStore(baseWorkflow.config, [
        { ...storedWorkflow, organizationId },
      ]);
      const { queued, service } = buildPoller(store, {
        'node-a': 'evt-a',
        'node-z': 'evt-z',
      });

      const result = await service.processSocialTriggerWorkflow('org-1', {
        item: {
          node: { id: nodeId, type: 'mentionTrigger' },
          workflow: { ...baseWorkflow, organizationId },
        },
      });

      expect(result).toEqual({
        errors: 0,
        status: 'processed',
        triggered: 0,
      });
      expect(queued).toHaveLength(0);
      expect(store.row.config).toEqual(baseWorkflow.config);
    });

    describe('which X account is watched', () => {
      const accounts = [
        { brandId: 'brand-1', externalHandle: 'first', id: 'cred-1' },
        { brandId: 'brand-2', externalHandle: 'second', id: 'cred-2' },
        { brandId: 'brand-2', externalHandle: 'third', id: 'cred-3' },
      ];

      /** Polls one trigger with the real X adapter over in-memory accounts. */
      async function poll(
        type: string,
        config: Record<string, unknown>,
        brandId: string | null,
      ) {
        const watched: string[] = [];
        const logger = { debug: vi.fn(), error: vi.fn(), warn: vi.fn() };
        const twitterAdapter = new TwitterSocialAdapter(
          {
            getUserByUsername: async (username: string) => {
              watched.push(username);
              return null;
            },
            searchRecentTweets: async (query: string) => {
              watched.push(query);
              return [];
            },
          } as never,
          {
            findOne: async () => accounts[0],
            resolveBrandAccount: async (scope: {
              brandId: string;
              credentialId?: string;
            }) =>
              accounts.find(
                (account) =>
                  account.brandId === scope.brandId &&
                  (!scope.credentialId || account.id === scope.credentialId),
              ) ?? null,
          } as never,
          logger as never,
        );
        const service = new ReplyPollingWorkflowService(
          {} as never,
          buildPollStateStore(baseWorkflow.config, [
            {
              ...baseWorkflow,
              brandId,
              nodes: [{ data: { config }, id: 'node-a', type }],
            },
          ]).prisma as never,
          {} as never,
          twitterAdapter,
          {} as never,
          {} as never,
          {} as never,
          logger as never,
        );
        const result = await service.processSocialTriggerWorkflow('org-1', {
          item: { node: nodeA, workflow: { id: 'wf-1' } },
        });
        return { result, watched };
      }

      it.each([
        ['mentionTrigger', '@'],
        ['newFollowerTrigger', ''],
      ])('%s watches the brand it belongs to', async (type, prefix) => {
        const inherited = await poll(type, {}, 'brand-2');
        const named = await poll(type, { credentialId: 'cred-3' }, 'brand-2');
        const own = await poll(type, { brandId: 'brand-1' }, 'brand-2');

        expect(inherited.watched).toEqual([`${prefix}second`]);
        expect(named.watched).toEqual([`${prefix}third`]);
        expect(own.watched).toEqual([`${prefix}first`]);
      });

      it.each(['mentionTrigger', 'newFollowerTrigger'])(
        '%s fails and watches nobody without a brand',
        async (type) => {
          const { result, watched } = await poll(type, {}, null);

          expect(watched).toEqual([]);
          expect(result).toMatchObject({ errors: 1, status: 'failed' });
        },
      );
    });
  });
});

describe('ReplyPollingWorkflowService social trigger contracts', () => {
  it('passes stored workflow rows through the contracts the engine enforces', async () => {
    const store = buildPollStateStore({}, [
      {
        createdAt: new Date(),
        id: 'workflow-1',
        nodes: [
          {
            data: { config: {}, inputVariableKeys: [] },
            id: 'node-a',
            position: { x: 0, y: 0 },
            type: 'mentionTrigger',
          },
        ],
        organizationId: 'org-1',
        userId: 'user-1',
      },
    ]);
    const service = new ReplyPollingWorkflowService(
      {} as never,
      store.prisma as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const discovery = await service.discoverSocialTriggerWorkflows('org-1', {
      state: { acquired: true },
    });

    actionContractFor('reply.polling.social.discover-workflows').validateOutput(
      discovery,
    );
    const [item] = discovery.items as unknown[];
    expect(item).toEqual({
      node: { id: 'node-a', type: 'mentionTrigger' },
      workflow: { id: 'workflow-1' },
    });
    actionContractFor('reply.polling.social.process-trigger').validateInput({
      item,
      organizationId: 'org-1',
    });
  });
});
