import { CREDITS_KEY } from '@api/helpers/decorators/credits/credits.decorator';
import {
  TextTaskCreditsGuard,
  UseTextTaskCredits,
} from '@api/helpers/guards/credits/text-task-credits.guard';
import { testTextTaskModel } from '@api/services/text-task-model/text-task-model.fixture';
import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';

class Routes {
  @UseTextTaskCredits('copywriting')
  write(): void {}
}
Reflect.defineMetadata(
  CREDITS_KEY,
  { description: 'Write' },
  Routes.prototype.write,
);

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

async function run(organizationId: string) {
  const request = {
    body: { model: 'x/from-body' },
    creditsConfig: undefined as { modelKey?: string } | undefined,
    params: { postId: 'post-1' },
    user: { organizationId },
  };
  const creditsGuard = {
    admit: vi.fn(
      async (target: typeof request, config: { modelKey: string }) => {
        target.creditsConfig = { ...config };
        return true;
      },
    ),
  };
  const textTaskModel = testTextTaskModel({ copywriting: 'x/saved' });
  const isAdmitted = await new TextTaskCreditsGuard(
    creditsGuard as never,
    prisma as never,
    new Reflector(),
    textTaskModel,
  ).canActivate({
    getHandler: () => Routes.prototype.write,
    switchToHttp: () => ({ getRequest: () => request }),
  } as never);
  return { creditsGuard, isAdmitted, request, textTaskModel };
}

describe('TextTaskCreditsGuard', () => {
  it('prices the saved model of the post brand and leaves that key for the route', async () => {
    const { creditsGuard, isAdmitted, request, textTaskModel } =
      await run('org-1');

    expect(isAdmitted).toBe(true);
    expect(textTaskModel.resolve).toHaveBeenCalledWith('copywriting', {
      brandId: 'brand-1',
      organizationId: 'org-1',
      platform: 'twitter',
    });
    expect(creditsGuard.admit.mock.calls[0]?.[1]).toMatchObject({
      description: 'Write',
      isBodyModelIgnored: true,
      modelKey: 'x/saved',
    });
    expect(request.creditsConfig?.modelKey).toBe('x/saved');
  });

  it('does not read the brand of a post from another organization', async () => {
    const { textTaskModel } = await run('org-2');

    expect(textTaskModel.resolve).toHaveBeenCalledWith('copywriting', {
      brandId: undefined,
      organizationId: 'org-2',
      platform: undefined,
    });
  });
});
