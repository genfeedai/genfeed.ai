import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  AD_MULTIPLIER_RUN_CONTRACT,
  AD_MULTIPLIER_SOURCE_ACTION_PREFIX,
} from '@genfeedai/contracts/api-types/contracts/ad-multiplier-run.contract';
import { STORYBOARD_ASSET_SOURCE_ACTION_PREFIX } from '@genfeedai/contracts/api-types/contracts/storyboard-asset-bible.contract';
import { STORYBOARD_RUN_CONTRACT } from '@genfeedai/contracts/api-types/contracts/storyboard-run.contract';
import { STORYBOARD_SHOT_RENDER_SOURCE_ACTION_PREFIX } from '@genfeedai/contracts/api-types/contracts/storyboard-shot-render.contract';
import { STORYBOARD_STILL_SOURCE_ACTION_PREFIX } from '@genfeedai/contracts/api-types/contracts/storyboard-still.contract';
import { traced } from '@libs/tracing/traced';

/**
 * Only runs touched in this window keep a live journal operation's hold. A paid
 * hold lives two hours, so an operation still live after three days belongs to
 * a run nobody will reopen: its hold expires like any other.
 */
export const RUN_JOURNAL_LIVE_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;

/** `randomUUID()` length: the tail of every journaled source action id. */
const OPERATION_ID_LENGTH = 36;

/** Where each kind of hold is journaled, and the key that names its operation. */
const JOURNALS = [
  {
    contract: STORYBOARD_RUN_CONTRACT,
    idKey: 'operationId',
    journal: 'stillOperations',
    prefix: STORYBOARD_STILL_SOURCE_ACTION_PREFIX,
  },
  {
    contract: STORYBOARD_RUN_CONTRACT,
    idKey: 'operationId',
    journal: 'shotRenderOperations',
    prefix: STORYBOARD_SHOT_RENDER_SOURCE_ACTION_PREFIX,
  },
  {
    contract: STORYBOARD_RUN_CONTRACT,
    idKey: 'operationId',
    journal: 'assetOperations',
    prefix: STORYBOARD_ASSET_SOURCE_ACTION_PREFIX,
  },
  {
    contract: AD_MULTIPLIER_RUN_CONTRACT,
    idKey: 'id',
    journal: 'operations',
    prefix: AD_MULTIPLIER_SOURCE_ACTION_PREFIX,
  },
] as const;

/**
 * True while the paid run journal operation that keyed this hold has no
 * provider verdict yet, so only the journal reconcilers may settle or release
 * it. The generic expiry must never decide for them: a render that finished
 * while the creator was away is charged by the reconciler, and a sweep that
 * did not reach the run this tick, or threw, must not cost the hold (#10449).
 *
 * A source action id is `<prefix><runId>-<operationId>`, and every hold the
 * image and video pipelines open for a journal operation is keyed by it.
 */
export const isLiveJournaledRunHold = traced(
  'isLiveJournaledRunHold',
  async (
    prisma: Pick<PrismaService, 'contentRun'>,
    reservation: { organizationId: string; workloadId: string | null },
    now: Date = new Date(),
  ): Promise<boolean> => {
    const workloadId = reservation.workloadId;
    if (!workloadId) return false;
    const match = JOURNALS.find(({ prefix }) => workloadId.startsWith(prefix));
    if (!match) return false;
    const { contract, idKey, journal, prefix } = match;
    const rest = workloadId.slice(prefix.length);
    const runId = rest.slice(0, -(OPERATION_ID_LENGTH + 1));
    const operationId = rest.slice(-OPERATION_ID_LENGTH);
    if (!runId || rest.at(-(OPERATION_ID_LENGTH + 1)) !== '-') return false;
    const run = await prisma.contentRun.findFirst({
      select: { id: true },
      where: {
        id: runId,
        organizationId: reservation.organizationId,
        isDeleted: false,
        contract,
        updatedAt: {
          gte: new Date(now.getTime() - RUN_JOURNAL_LIVE_WINDOW_MS),
        },
        OR: (['pending', 'submitted'] as const).map((state) => ({
          config: {
            path: [journal],
            array_contains: [{ [idKey]: operationId, state }],
          },
        })),
      },
    });
    return run !== null;
  },
);
