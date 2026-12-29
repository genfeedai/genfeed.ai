import {
  createTurboProjectsWorld,
  SCOPE,
  type TurboProjectsWorld,
} from '@api/collections/turbo-projects/services/turbo-projects.world.testing';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import {
  TurboProjectItemStatus,
  TurboProjectKind,
  TurboProjectStatus,
  TurboProjectStep,
} from '@genfeedai/contracts';
import type { ITurboProjectScope } from '@genfeedai/contracts/interfaces';
import {
  BadRequestException,
  ConflictException,
  HttpException,
} from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

let world: TurboProjectsWorld;
beforeEach(() => {
  world = createTurboProjectsWorld();
  world.project({
    kind: TurboProjectKind.IDEAS,
    revision: 3,
    step: TurboProjectStep.IDEAS,
    workflowId: null,
  });
});

const stored = () => world.row('turboProject', 'project-1');
const storedItem = (id: string) => world.row('turboProjectItem', id);
const storedQuote = () => stored().quote as Record<string, unknown>;
const addIdea = (id: string, overrides: Record<string, unknown> = {}) =>
  world.projectItem(id, {
    idea: {
      format: 'image',
      hook: 'Hook',
      id: `idea-${id}`,
      visualPrompt: 'A product on a table',
    },
    inputIngredientId: null,
    ...overrides,
  });
/** The project and its items as the Turbo service hands them over. */
const load = async () => {
  const project = await world.prisma.turboProject.findFirst({
    include: { items: { orderBy: { position: 'asc' } } },
    where: { id: 'project-1', organizationId: 'org-1' },
  });
  if (!project) throw new Error('No project');
  return project;
};
const quote = async (itemIds?: string[], scope: ITurboProjectScope = SCOPE) =>
  world.ideaGeneration.quote(await load(), itemIds, scope);
const start = async (quoteId: string | undefined, scope = SCOPE) => {
  const project = await load();
  return world.ideaGeneration.start(project, project.items, quoteId, scope);
};
const retry = async (quoteId: string, scope = SCOPE) => {
  const project = await load();
  return world.ideaGeneration.retry(project, project.items[0], quoteId, scope);
};
const statusOf = async (operation: Promise<unknown>) => {
  const error = await operation.catch((caught: unknown) => caught);
  return error instanceof HttpException ? error.getStatus() : error;
};
const jobKeys = () => world.jobs.map(({ key }) => key);

describe('quoting ideas', () => {
  it('prices every pending idea of a draft at its revision and stores it', async () => {
    addIdea('item-1');
    addIdea('item-2');

    const result = await quote();

    expect(result).toMatchObject({
      items: [
        { attempt: 1, credits: 4, itemId: 'item-1', model: 'model-image' },
        { attempt: 1, credits: 4, itemId: 'item-2' },
      ],
      revision: 3,
      total: 8,
    });
    expect(storedQuote()).toEqual(result);
  });

  it('prices a failed idea at the attempt after its last dispatch', async () => {
    stored().status = TurboProjectStatus.PARTIAL_FAILURE;
    addIdea('item-1', {
      dispatch: {
        attempt: 1,
        billingMode: 'platform',
        credits: 4,
        key: 'turbo-project-item:item-1:dispatch:1',
        model: 'model-image',
        state: 'released',
      },
      status: TurboProjectItemStatus.FAILED,
    });

    const result = await quote(['item-1']);

    expect(result.items).toEqual([
      expect.objectContaining({ attempt: 2, itemId: 'item-1' }),
    ]);
  });

  it.each([
    [
      'two failed ideas at once',
      ['item-1', 'item-2'],
      TurboProjectItemStatus.FAILED,
      'one failed idea',
    ],
    [
      'an idea that did not fail',
      ['item-1'],
      TurboProjectItemStatus.PENDING,
      'Only failed ideas',
    ],
  ])('refuses a retry quote for %s', async (_label, ids, status, message) => {
    addIdea('item-1', { status });
    addIdea('item-2', { status });

    await expect(quote(ids)).rejects.toThrow(message);
    expect(stored().quote).toBeNull();
  });

  it('refuses to quote a project that is no longer a draft', async () => {
    stored().status = TurboProjectStatus.REVIEWING;
    addIdea('item-1');

    await expect(quote()).rejects.toThrow(BadRequestException);
  });
});

describe('starting a quoted project', () => {
  let quoteId: string;
  beforeEach(async () => {
    addIdea('item-1');
    addIdea('item-2');
    quoteId = (await quote()).id;
  });

  it('claims the draft, accepts the quote and queues one job per idea', async () => {
    await start(quoteId);

    expect(stored()).toMatchObject({
      status: TurboProjectStatus.GENERATING,
      step: TurboProjectStep.REVIEW,
    });
    expect(storedQuote().acceptedAt).toEqual(expect.any(String));
    expect(storedItem('item-2')).toMatchObject({
      dispatch: {
        key: 'turbo-project-item:item-2:dispatch:1',
        state: 'queued',
      },
      status: TurboProjectItemStatus.GENERATING,
    });
    expect(jobKeys()).toEqual([
      'turbo-project-item:item-1:dispatch:1',
      'turbo-project-item:item-2:dispatch:1',
    ]);
    expect(world.jobs[0]).toMatchObject({
      organizationId: 'org-1',
      projectId: 'project-1',
      userId: 'user-1',
    });
  });

  it('refuses with 402 when the balance cannot cover the quote', async () => {
    world.credits.wallet.balance = 7;

    expect(await statusOf(start(quoteId))).toBe(402);
    expect(stored().status).toBe(TurboProjectStatus.DRAFT);
    expect(world.jobs).toEqual([]);
  });

  it('accepts a quote once', async () => {
    await start(quoteId);

    await expect(start(quoteId)).rejects.toThrow('already used');
    expect(world.jobs).toHaveLength(2);
  });

  it('queues nothing when another start claimed the draft first', async () => {
    world.world.onQuery = (statement) => {
      if (statement === 'turboProject.updateMany')
        stored().status = TurboProjectStatus.GENERATING;
    };

    await expect(start(quoteId)).rejects.toThrow(ConflictException);
    expect(world.jobs).toEqual([]);
    expect(storedItem('item-1').status).toBe(TurboProjectItemStatus.PENDING);
  });

  it.each([
    ['no quote', () => undefined, BadRequestException],
    ['another quote', () => 'quote-other', BadRequestException],
    [
      'a stale revision',
      (id: string) => {
        stored().revision = 4;
        return id;
      },
      ConflictException,
    ],
    [
      'an expired quote',
      (id: string) => {
        storedQuote().expiresAt = new Date(Date.now() - 1).toISOString();
        return id;
      },
      ConflictException,
    ],
    [
      'a quote for other ideas',
      (id: string) => {
        addIdea('item-3');
        return id;
      },
      ConflictException,
    ],
  ])('refuses %s', async (_label, arrange, errorType) => {
    await expect(start(arrange(quoteId))).rejects.toThrow(errorType);
    expect(stored().status).toBe(TurboProjectStatus.DRAFT);
    expect(world.jobs).toEqual([]);
  });

  it('fails an idea whose job could not be queued and queues the rest', async () => {
    let attempts = 0;
    Object.defineProperty(world.queue, 'error', {
      get: () => (++attempts === 1 ? new Error('Redis down') : null),
    });

    await start(quoteId);

    expect(storedItem('item-1')).toMatchObject({
      error: 'Generation could not be queued',
      status: TurboProjectItemStatus.FAILED,
    });
    expect(jobKeys()).toEqual(['turbo-project-item:item-2:dispatch:1']);
  });
});

describe('ideas billed to the organization key', () => {
  it('start with no platform credits', async () => {
    world.byok.isActive = true;
    world.credits.wallet.balance = 0;
    addIdea('item-1');
    const { id, total } = await quote();

    await start(id);

    expect(total).toBe(0);
    expect(world.jobs).toHaveLength(1);
  });
});

describe('retrying a failed idea', () => {
  const dispatch = {
    attempt: 1,
    billingMode: 'platform',
    credits: 4,
    key: 'turbo-project-item:item-1:dispatch:1',
    model: 'model-image',
    state: 'released',
  };
  let quoteId: string;
  beforeEach(async () => {
    stored().status = TurboProjectStatus.PARTIAL_FAILURE;
    addIdea('item-1', {
      dispatch,
      error: 'timed out',
      status: TurboProjectItemStatus.FAILED,
    });
    quoteId = (await quote(['item-1'])).id;
  });

  it('claims the next attempt and queues it', async () => {
    let claimedBeforeQueue: unknown;
    Object.defineProperty(world.queue, 'error', {
      get: () => {
        claimedBeforeQueue = structuredClone(storedItem('item-1'));
        return null;
      },
    });

    await retry(quoteId);

    expect(claimedBeforeQueue).toMatchObject({
      dispatch: {
        attempt: 2,
        key: 'turbo-project-item:item-1:dispatch:2',
        state: 'queued',
      },
      error: null,
      retryCount: 1,
      status: TurboProjectItemStatus.GENERATING,
    });
    expect(storedQuote().acceptedAt).toEqual(expect.any(String));
    expect(jobKeys()).toEqual(['turbo-project-item:item-1:dispatch:2']);
  });

  it('refuses a quote priced before the project changed', async () => {
    stored().revision = 9;

    await expect(retry(quoteId)).rejects.toThrow(
      'The project changed after this quote',
    );
    expect(world.jobs).toEqual([]);
  });

  it('needs a quote line priced for the next attempt', async () => {
    const item = storedItem('item-1');
    item.dispatch = { ...(item.dispatch as object), attempt: 4 };

    await expect(retry(quoteId)).rejects.toThrow('The quote does not match');
    expect(world.jobs).toEqual([]);
  });

  it('refuses with 402 when the balance cannot cover it', async () => {
    world.credits.wallet.balance = 3;

    expect(await statusOf(retry(quoteId))).toBe(402);
    expect(storedItem('item-1').status).toBe(TurboProjectItemStatus.FAILED);
    expect(world.jobs).toEqual([]);
  });

  it('does not queue a retry another request already claimed', async () => {
    world.world.onQuery = (statement) => {
      if (statement === 'turboProjectItem.updateMany')
        storedItem('item-1').retryCount = 1;
    };

    await expect(retry(quoteId)).rejects.toThrow(ConflictException);
    expect(world.jobs).toEqual([]);
  });
});

describe('the idea projects switch', () => {
  beforeEach(() => {
    addIdea('item-1');
  });

  it('stops quoting, starting and retrying', async () => {
    const { id } = await quote();
    world.settings.areIdeasEnabled = false;

    for (const operation of [quote, () => start(id), () => retry(id)])
      await expect(operation()).rejects.toThrow(NotFoundException);
    expect(stored().status).toBe(TurboProjectStatus.DRAFT);
    expect(world.jobs).toEqual([]);
  });

  it('does not stop a superadmin', async () => {
    world.settings.areIdeasEnabled = false;
    const admin = { ...SCOPE, isSuperAdmin: true };

    const { id } = await quote(undefined, admin);
    await start(id, admin);
    storedItem('item-1').status = TurboProjectItemStatus.FAILED;
    const next = await quote(['item-1'], admin);
    await retry(next.id, admin);

    expect(world.jobs).toHaveLength(2);
  });
});
