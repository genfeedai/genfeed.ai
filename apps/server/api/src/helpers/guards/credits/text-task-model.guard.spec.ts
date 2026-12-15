import { Credits } from '@api/helpers/decorators/credits/credits.decorator';
import { TextTaskModelGuard } from '@api/helpers/guards/credits/text-task-model.guard';
import { testTextTaskModel } from '@api/services/text-task-model/text-task-model.fixture';
import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';

class Routes {
  @Credits({ description: 'Write', textTask: 'copywriting' })
  write(): void {}

  @Credits({ description: 'No task' })
  untasked(): void {}
}

/** One post, owned by org-1. */
const prisma = {
  post: {
    findFirst: vi.fn(
      async ({ where }: { where: { id: string; organizationId: string } }) =>
        where.id === 'post-1' && where.organizationId === 'org-1'
          ? { brandId: 'brand-1', platform: 'twitter' }
          : null,
    ),
  },
};

async function run(
  organizationId: string,
  handler: () => void = Routes.prototype.write,
) {
  const request = {
    body: { model: 'x/from-body' },
    params: { postId: 'post-1' },
    textTaskModelKey: undefined as string | undefined,
    user: { organizationId },
  };
  const textTaskModel = testTextTaskModel({ copywriting: 'x/saved' });
  await new TextTaskModelGuard(
    prisma as never,
    new Reflector(),
    textTaskModel,
  ).canActivate({
    getHandler: () => handler,
    switchToHttp: () => ({ getRequest: () => request }),
  } as never);
  return { request, textTaskModel };
}

describe('TextTaskModelGuard', () => {
  it('leaves the model saved for the post brand on the request', async () => {
    const { request, textTaskModel } = await run('org-1');

    expect(request.textTaskModelKey).toBe('x/saved');
    expect(textTaskModel.resolve).toHaveBeenCalledWith('copywriting', {
      brandId: 'brand-1',
      organizationId: 'org-1',
      platform: 'twitter',
    });
  });

  it('does not read the brand of a post in another organization', async () => {
    const { textTaskModel } = await run('org-2');

    expect(textTaskModel.resolve).toHaveBeenCalledWith('copywriting', {
      brandId: undefined,
      organizationId: 'org-2',
      platform: undefined,
    });
  });

  it('refuses a route that names no task', async () => {
    await expect(run('org-1', Routes.prototype.untasked)).rejects.toThrow(
      'needs a @Credits textTask',
    );
  });
});
