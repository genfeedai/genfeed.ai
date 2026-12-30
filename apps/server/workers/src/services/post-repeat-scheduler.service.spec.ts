import { PostRepeatSchedulerService } from '@workers/services/post-repeat-scheduler.service';
import { describe, expect, it } from 'vitest';

const ORG = 'organization-1';

async function materialize(
  post: Record<string, unknown>,
  isRecurringRelease: boolean,
) {
  const workflows: unknown[] = [];
  const service = new PostRepeatSchedulerService(
    {
      runWorkflow: async (workflow: unknown) => {
        workflows.push(workflow);
      },
    } as never,
    { shouldMaterialize: async () => isRecurringRelease } as never,
  );
  await service.materializeRecurrence({
    groupId: 'release-1',
    id: 'post-1',
    organizationId: ORG,
    userId: 'user-1',
    ...post,
  } as never);
  return workflows;
}

describe('PostRepeatSchedulerService', () => {
  it('expands a release that recurs through its workflow', async () => {
    expect(await materialize({}, true)).toEqual([
      expect.objectContaining({
        canonicalId: 'evergreen.release.expand',
        inputValues: {
          groupId: 'release-1',
          organizationId: ORG,
          sourcePostId: 'post-1',
        },
        organizationId: ORG,
      }),
    ]);
  });

  it.each([
    ['whose release does not recur', {}, false],
    ['outside a release', { groupId: null }, true],
    ['without an organization', { organizationId: null }, true],
  ])('creates nothing for a post %s', async (_name, post, isRecurring) => {
    expect(await materialize(post, isRecurring)).toEqual([]);
  });
});
