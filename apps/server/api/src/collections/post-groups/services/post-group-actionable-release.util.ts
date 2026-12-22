import type {
  SchedulerPostGroup,
  SchedulerPostTarget,
  SchedulerTx,
} from '@api/collections/post-groups/services/post-group.types';
import type { PostGroupPersistenceService } from '@api/collections/post-groups/services/post-group-persistence.service';
import { assertTargetsAvailable } from '@api/collections/post-groups/services/post-group-release-projection.util';
import { traced } from '@libs/tracing/traced';

/**
 * Loads a release and its targets for an action, refusing a caller outside the
 * Genfeed app when one of the targets is on YouTube.
 */
export const getActionableRelease = traced(
  'getActionableRelease',
  async (
    persistenceService: PostGroupPersistenceService,
    tx: SchedulerTx,
    organizationId: string,
    groupId: string,
  ): Promise<{ group: SchedulerPostGroup; targets: SchedulerPostTarget[] }> => {
    const group = await persistenceService.getGroupOrThrow(
      tx,
      organizationId,
      groupId,
    );
    const targets = await persistenceService.getTargets(
      tx,
      organizationId,
      group.id,
    );
    assertTargetsAvailable(targets);
    return { group, targets };
  },
);
