import { TargetExecutionState } from '@genfeedai/contracts';
import { loadScheduledActionPost } from '@workers/services/scheduled-post-action-load.util';
import { describe, expect, it, vi } from 'vitest';

function prismaReturning(post: unknown) {
  return {
    post: {
      findFirst: vi.fn().mockResolvedValue(post),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
}

const input = { organizationId: 'org-1', postId: 'post-1' } as Parameters<
  typeof loadScheduledActionPost
>[1];

const link = (id: string, category = 'IMAGE') => ({
  ingredient: { category, id },
  ingredientId: id,
});

type Row = Record<string, unknown>;

/** Prisma `where` over scalars, `in`, the parent relation and a JSON path. */
function matches(row: Row, where: Row, posts: readonly Row[]): boolean {
  return Object.entries(where).every(([key, condition]) => {
    if (condition === null || typeof condition !== 'object') {
      return (row[key] ?? null) === condition;
    }
    const filter = condition as Row;
    if ('is' in filter) {
      const parent = posts.find((post) => post.id === row.parentId);
      return parent !== undefined && matches(parent, filter.is as Row, posts);
    }
    if ('in' in filter) {
      return (filter.in as unknown[]).includes(row[key]);
    }
    const value = (filter.path as string[]).reduce<unknown>(
      (current, segment) => (current as Row | undefined)?.[segment],
      row[key],
    );
    return value === filter.equals;
  });
}

/** An in-memory posts table that applies the filters delivery asks for. */
function prismaOver(posts: Row[]) {
  return {
    post: {
      findFirst: async (args: {
        include: { children: { where: Row } };
        where: Row;
      }) => {
        const root = posts.find((row) => matches(row, args.where, posts));
        return root
          ? {
              ...root,
              children: posts.filter(
                (row) =>
                  row.parentId === root.id &&
                  matches(row, args.include.children.where, posts),
              ),
            }
          : null;
      },
      updateMany: async ({ data, where }: { data: Row; where: Row }) => {
        const hit = posts.filter((row) => matches(row, where, posts));
        for (const row of hit) Object.assign(row, data);
        return { count: hit.length };
      },
    },
  } as unknown as Parameters<typeof loadScheduledActionPost>[0];
}

describe('loadScheduledActionPost', () => {
  it('delivers the replies that failed only because this post had failed', async () => {
    const row = (id: string, fields: Row): Row => ({
      category: 'TEXT',
      id,
      ingredientLinks: [],
      isDeleted: false,
      organizationId: 'org-1',
      parentId: 'post-1',
      targetExecutionState: TargetExecutionState.FAILED,
      ...fields,
    });
    const prisma = prismaOver([
      row('post-1', {
        parentId: null,
        targetExecutionState: TargetExecutionState.SCHEDULED,
      }),
      row('reply-waiting', {
        targetExecutionState: TargetExecutionState.SCHEDULED,
      }),
      row('reply-parent-failed', { targetError: { code: 'parent_failed' } }),
      row('reply-own-failure', { targetError: { code: 'media_rejected' } }),
      row('reply-already-sent', {
        externalId: 'provider-reply-1',
        targetError: { code: 'parent_failed' },
      }),
      row('reply-published', {
        externalId: 'provider-reply-2',
        targetExecutionState: TargetExecutionState.PUBLISHED,
      }),
    ]);

    const post = (await loadScheduledActionPost(prisma, input)) as unknown as {
      children: Array<{ id: string }>;
    };

    expect(post.children.map((child) => child.id)).toEqual([
      'reply-waiting',
      'reply-parent-failed',
    ]);
  });

  it('loads root and child media in the slide order the user arranged', async () => {
    const prisma = prismaReturning({
      category: 'IMAGE',
      children: [],
      id: 'post-1',
      ingredientLinks: [link('ing-1')],
    });

    await loadScheduledActionPost(
      prisma as unknown as Parameters<typeof loadScheduledActionPost>[0],
      input,
    );

    const args = prisma.post.findFirst.mock.calls[0]?.[0] as {
      include: {
        children: { include: { ingredientLinks: unknown } };
        ingredientLinks: unknown;
      };
    };
    const order = {
      include: { ingredient: true },
      orderBy: [{ position: 'asc' }, { id: 'asc' }],
    };
    expect(args.include.ingredientLinks).toEqual(order);
    expect(args.include.children.include.ingredientLinks).toEqual(order);
  });

  it('delivers the media in position order, not id order', async () => {
    // The database returns the links by position: slide 0 has the highest id.
    const prisma = prismaReturning({
      category: 'IMAGE',
      children: [
        {
          id: 'child-1',
          ingredientLinks: [link('ing-9'), link('ing-3')],
        },
      ],
      id: 'post-1',
      ingredientLinks: [link('ing-c'), link('ing-a'), link('ing-b')],
    });

    const post = await loadScheduledActionPost(
      prisma as unknown as Parameters<typeof loadScheduledActionPost>[0],
      input,
    );

    expect(
      (
        post as unknown as { ingredients: Array<{ id: string }> }
      ).ingredients.map((ingredient) => ingredient.id),
    ).toEqual(['ing-c', 'ing-a', 'ing-b']);
    expect(
      (
        post as unknown as {
          children: Array<{ ingredients: Array<{ id: string }> }>;
        }
      ).children[0]?.ingredients.map((ingredient) => ingredient.id),
    ).toEqual(['ing-9', 'ing-3']);
    expect(post).not.toHaveProperty('ingredientLinks');
  });

  it('corrects and persists a category the linked media disprove', async () => {
    const prisma = prismaReturning({
      category: 'TEXT',
      children: [],
      id: 'post-1',
      ingredientLinks: [link('ing-1', 'VIDEO')],
    });

    const post = await loadScheduledActionPost(
      prisma as unknown as Parameters<typeof loadScheduledActionPost>[0],
      input,
    );

    expect(post).toMatchObject({ category: 'VIDEO' });
    expect(prisma.post.updateMany).toHaveBeenCalledWith({
      data: { category: 'VIDEO' },
      where: expect.objectContaining({ id: 'post-1' }),
    });
  });

  it('returns null when no scheduled root post matches', async () => {
    const prisma = prismaReturning(null);

    await expect(
      loadScheduledActionPost(
        prisma as unknown as Parameters<typeof loadScheduledActionPost>[0],
        input,
      ),
    ).resolves.toBeNull();
  });
});
