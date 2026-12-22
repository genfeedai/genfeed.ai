import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { AgentMemoriesService } from '@api/collections/agent-memories/services/agent-memories.service';
import { AgentMemoryRevisionsService } from '@api/collections/agent-memories/services/agent-memory-revisions.service';
import { KnowledgeMemoryScope } from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

vi.mock('@genfeedai/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/config')>()),
  hasOrganizationBilling: () => true,
}));

type Row = Record<string, unknown>;

/** The Prisma filters these reads use, as Postgres applies them to a row. */
function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, condition]) => {
    if (condition === undefined) return true;
    if (key === 'AND')
      return (condition as Row[]).every((part) => matches(row, part));
    if (key === 'OR')
      return (condition as Row[]).some((part) => matches(row, part));
    const value = row[key] ?? null;
    if (condition === null || typeof condition !== 'object')
      return value === condition;
    const filter = condition as {
      equals?: unknown;
      in?: unknown[];
      notIn?: unknown[];
      path?: string[];
    };
    if (filter.path)
      return (value as Row | null)?.[filter.path[0]] === filter.equals;
    if (filter.notIn) return value !== null && !filter.notIn.includes(value);
    return filter.in?.includes(value) ?? false;
  });
}

describe('agent memories outside the app', () => {
  const memory = (id: string, fields: Row = {}): Row => ({
    brandId: 'brand-1',
    campaignId: 'campaign-1',
    id,
    isDeleted: false,
    kind: 'instruction',
    organizationId: 'org-1',
    scope: KnowledgeMemoryScope.BRAND,
    userId: 'user-1',
    ...fields,
  });
  let rows: Row[];
  let hasYoutube: boolean;
  let memories: AgentMemoriesService;
  let revisions: AgentMemoryRevisionsService;

  beforeEach(() => {
    hasYoutube = true;
    rows = [
      memory('note'),
      memory('video', { platform: 'youtube' }),
      memory('winner', { kind: 'winner' }),
      memory('measured', { sourceType: 'campaign-winner-extraction' }),
      memory('proven', {
        kind: 'winner',
        metadata: { isFromOutsideApp: true },
      }),
    ];
    const none = { findFirst: async () => null };
    const find = async ({ where }: { where: Row }) =>
      rows.filter((row) => matches(row, where));
    const agentMemory = {
      count: async (args: { where: Row }) => (await find(args)).length,
      create: async ({ data }: { data: Row }) => {
        const row = { ...data, id: 'created' };
        rows.push(row);
        return row;
      },
      findFirst: async (args: { where: Row }) => (await find(args))[0] ?? null,
      findMany: find,
      update: async ({ where }: { where: Row }) =>
        rows.find(({ id }) => id === where.id),
    };
    const agentMemoryRevision = {
      ...none,
      create: async () => ({ id: 'revision-1' }),
      findMany: async () => [],
    };
    const prisma = asPrismaService({
      $transaction: async (run: (tx: unknown) => unknown) =>
        run({ agentMemory, agentMemoryRevision }),
      agentMemory,
      agentMemoryRevision,
      brand: { findFirst: async () => ({ id: 'brand-1' }) },
      contentPerformance: none,
      credential: {
        findFirst: async () => (hasYoutube ? { id: 'channel' } : null),
      },
      post: none,
      sourcePost: none,
    });
    memories = new AgentMemoriesService(prisma, createMockLogger());
    revisions = new AgentMemoryRevisionsService(prisma, {} as never);
  });

  const idsOf = (found: ReadonlyArray<{ id: string }>) =>
    found.map(({ id }) => id).sort();
  const lists = async () => [
    idsOf(await memories.listForUser('user-1', 'org-1')),
    idsOf(await memories.listForBrand('brand-1', 'org-1')),
    idsOf(await memories.getCampaignMemories('campaign-1', 'org-1')),
    idsOf(
      (
        await memories.listForOrganization('org-1', {
          limit: 9,
          page: 1,
          skip: 0,
        })
      ).docs,
    ),
    idsOf(
      await memories.getMemoriesForPrompt('user-1', 'org-1', {
        brandId: 'brand-1',
      }),
    ),
  ];

  it.each(OUTSIDE_CALLERS)(
    'every list shows %s only what is known to be free of YouTube',
    async (_caller, origin) => {
      for (const ids of await runWithActionOrigin(origin, lists))
        expect(ids).toEqual(['note', 'proven']);
      hasYoutube = false;
      for (const ids of await runWithActionOrigin(origin, lists))
        expect(ids).toEqual(['measured', 'note', 'proven']);
    },
  );

  it('applies to personal memories too', async () => {
    rows = rows.map((row) => ({
      ...row,
      scope: KnowledgeMemoryScope.PERSONAL,
    }));
    const found = await runWithActionOrigin(OUTSIDE_CALLERS[0][1], () =>
      memories.listPersonalForUser('user-1', 'org-1'),
    );
    expect(idsOf(found)).toEqual(['note', 'proven']);
  });

  it('shows the app every memory', async () => {
    const [ofUser, ofBrand] = await runWithActionOrigin(
      IN_APP_CALLERS[0][1],
      lists,
    );
    expect(ofUser).toHaveLength(5);
    expect(ofBrand).toHaveLength(5);
  });

  it('keeps a conclusion an outside caller saved readable to that caller', async () => {
    rows = [];
    const save = () =>
      memories.createMemory('user-1', 'org-1', {
        brandId: 'brand-1',
        content: 'Short hooks win',
        kind: 'winner',
        scope: KnowledgeMemoryScope.BRAND,
      });
    const read = () => memories.listForUser('user-1', 'org-1');
    const [[, outside]] = OUTSIDE_CALLERS;
    await runWithActionOrigin(outside, save);
    await expect(runWithActionOrigin(outside, read)).resolves.toHaveLength(1);
    rows = [];
    await runWithActionOrigin(IN_APP_CALLERS[0][1], save);
    await expect(runWithActionOrigin(outside, read)).resolves.toEqual([]);
  });

  it('gives no history of a memory the caller may not read', async () => {
    const actor = { organizationId: 'org-1', userId: 'user-1' } as never;
    const history = (id: string) => () => revisions.list(actor, id);
    const [[, outside]] = OUTSIDE_CALLERS;
    await expect(
      runWithActionOrigin(outside, history('winner')),
    ).rejects.toThrow('Memory entry');
    await expect(
      runWithActionOrigin(IN_APP_CALLERS[0][1], history('winner')),
    ).resolves.toBeDefined();
  });
});
