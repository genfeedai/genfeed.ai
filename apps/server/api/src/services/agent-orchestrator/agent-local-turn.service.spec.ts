import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import type { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { AgentLocalTurnCardsService } from '@api/collections/agent-threads/services/agent-local-turn-cards.service';
import { AgentThreadAccessService } from '@api/collections/agent-threads/services/agent-thread-access.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import {
  type AgentLocalTurnRef,
  AgentLocalTurnService,
} from '@api/services/agent-orchestrator/agent-local-turn.service';
import type { AgentStreamPublisherService } from '@api/services/agent-orchestrator/agent-stream-publisher.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { AgentUiAction } from '@genfeedai/contracts/interfaces';
import type { LoggerService } from '@libs/logger/logger.service';
import type { RedisService } from '@libs/redis/redis.service';

const card = (id: string) =>
  ({ id, title: id, type: 'ingredient_card' }) as unknown as AgentUiAction;

interface ThreadRow {
  brandId: string | null;
  id: string;
  kind: string;
  organizationId: string;
  status: string;
  userId: string;
}

const threads: ThreadRow[] = [
  {
    brandId: 'brand-a',
    id: 'thread-own',
    kind: 'thread',
    organizationId: 'org-1',
    status: 'active',
    userId: 'user-1',
  },
  {
    brandId: 'brand-a',
    id: 'thread-foreign',
    kind: 'thread',
    organizationId: 'org-2',
    status: 'active',
    userId: 'user-1',
  },
  {
    brandId: 'brand-a',
    id: 'thread-colleague',
    kind: 'thread',
    organizationId: 'org-1',
    status: 'active',
    userId: 'user-2',
  },
];

function build(options: { keyBrandIds?: string[] } = {}) {
  // The real access service over a store that answers like Prisma does: the
  // organization is part of the lookup, so a thread of another one is not found.
  const prisma = {
    agentThread: {
      findFirst: vi.fn(
        async ({ where }: { where: { id: string; organizationId: string } }) =>
          threads.find(
            (thread) =>
              thread.id === where.id &&
              thread.organizationId === where.organizationId,
          ) ?? null,
      ),
    },
  } as unknown as PrismaService;
  const brandAccess = {
    resolve: vi.fn(async () => ({
      brandIds: options.keyBrandIds,
      role: 'owner',
    })),
  } as unknown as BrandAccessService;
  const access = new AgentThreadAccessService(prisma, brandAccess);
  const cards = new AgentLocalTurnCardsService(
    { getPublisher: () => null } as unknown as RedisService,
    { error: vi.fn() } as unknown as LoggerService,
  );
  const publisher = {
    projectMediaPayload: vi.fn(
      async ({ uiActions }: { uiActions: AgentUiAction[] }) => ({ uiActions }),
    ),
  } as unknown as AgentStreamPublisherService;
  return {
    cards,
    service: new AgentLocalTurnService(access, cards, publisher),
  };
}

const user = {
  id: 'user-1',
  isApiKey: false,
  organizationId: 'org-1',
  userId: 'user-1',
} as User;

const ref = (threadId: string): AgentLocalTurnRef => ({
  organizationId: 'org-1',
  threadId,
  turnId: 'turn-1',
  userId: 'user-1',
});

describe('AgentLocalTurnService', () => {
  it('lets the owner of a thread run a turn in it', async () => {
    const { service } = build();

    await expect(
      service.assertOwner(user, ref('thread-own')),
    ).resolves.toBeUndefined();
  });

  it('refuses a thread of another organization, keeps nothing and shows nothing', async () => {
    const { cards, service } = build();

    await expect(
      service.assertOwner(user, ref('thread-foreign')),
    ).rejects.toBeInstanceOf(NotFoundException);
    // The tools run only after this check passes, so nothing is stored for it.
    expect(await cards.list('thread-foreign', 'turn-1')).toEqual([]);
  });

  it('shows a reader limited to some brands only the cards of those brands', async () => {
    const { service } = build();
    await service.keep(ref('thread-own'), [card('a')], 'brand-a');
    await service.keep(ref('thread-own'), [card('b')], 'brand-b');
    await service.keep(ref('thread-own'), [card('c')]);

    expect(
      (await service.read(ref('thread-own'), ['brand-a'])).map((c) => c.id),
    ).toEqual(['a', 'c']);
    // An unrestricted reader sees every card, in the order the tools ran.
    expect((await service.read(ref('thread-own'))).map((c) => c.id)).toEqual([
      'a',
      'b',
      'c',
    ]);
  });
});
