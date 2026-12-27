import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { TaskCommentsController } from '@api/collections/task-comments/controllers/task-comments.controller';
import { TaskCommentsService } from '@api/collections/task-comments/services/task-comments.service';
import { MemberRole } from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { ForbiddenException } from '@nestjs/common';

type Where = Record<string, unknown>;

function setup() {
  const roles: Record<string, MemberRole> = {
    admin: MemberRole.ADMIN,
    author: MemberRole.CREATOR,
    colleague: MemberRole.CREATOR,
    owner: MemberRole.OWNER,
  };
  const comment = {
    authorUserId: 'author' as string | null,
    id: 'comment-1',
    isDeleted: false,
    organizationId: 'org-1',
    taskId: 'task-1',
  };
  const isMatch = (where: Where) =>
    Object.entries(where).every(
      ([key, value]) => comment[key as keyof typeof comment] === value,
    );
  const prisma = asPrismaService({
    member: {
      findFirst: async ({
        where,
      }: {
        where: { role: { is: { key: { in: MemberRole[] } } }; userId: string };
      }) =>
        where.role.is.key.in.includes(roles[where.userId])
          ? { id: where.userId }
          : null,
    },
    taskComment: {
      findFirst: async ({ where }: { where: Where }) =>
        isMatch(where) ? comment : null,
      update: async ({ data }: { data: Where }) => Object.assign(comment, data),
    },
  });
  const service = new TaskCommentsService(
    prisma,
    createMockLogger(),
    {} as never,
    {} as never,
  );
  const controller = new TaskCommentsController(service, {} as never);
  return {
    comment,
    deleteAs: async (
      userId: string,
      taskId = 'task-1',
      organizationId = 'org-1',
    ) => {
      const user = { id: userId, organizationId, userId } as AuthenticatedUser;
      return (await controller.remove(taskId, 'comment-1', user)).deleted;
    },
  };
}

describe('deleting a task comment', () => {
  it.each(['author', 'owner', 'admin'])(
    'is allowed for the %s',
    async (who) => {
      const { comment, deleteAs } = setup();

      await expect(deleteAs(who)).resolves.toBe(true);
      expect(comment.isDeleted).toBe(true);
    },
  );

  it('is refused for another member', async () => {
    const { comment, deleteAs } = setup();

    await expect(deleteAs('colleague')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(comment.isDeleted).toBe(false);
  });

  it('leaves a comment an agent wrote to owners and admins', async () => {
    const { comment, deleteAs } = setup();
    comment.authorUserId = null;

    await expect(deleteAs('author')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(deleteAs('owner')).resolves.toBe(true);
  });

  it('finds nothing on another task or in another organization', async () => {
    const { comment, deleteAs } = setup();

    await expect(deleteAs('author', 'task-2')).resolves.toBe(false);
    await expect(deleteAs('owner', 'task-1', 'org-2')).resolves.toBe(false);
    expect(comment.isDeleted).toBe(false);
  });
});
