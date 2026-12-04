import type { SnapshotContextStage } from '@api/services/harness/branded-generation-compiler';
import type { PerformanceWinnerHit } from '@api/services/harness/harness-context-sources.util';

/**
 * A promoted winner rides the knowledge layer with its measured post as the
 * identity, so branded generation sees what performed instead of dropping it
 * for lacking a Knowledge citation. The content stays untrusted brand data.
 */
export function performanceWinnerStage(
  winner: PerformanceWinnerHit,
): SnapshotContextStage {
  return [
    {
      kind: 'knowledge',
      id: winner.id,
      status: 'not_applicable',
      evidenceIds: [],
      omittedIds: [],
    },
    [
      {
        header: '',
        content: JSON.stringify({
          content: winner.content,
          performanceWinner: {
            postId: winner.postId,
            ...(winner.platform ? { platform: winner.platform } : {}),
            ...(winner.engagementRate !== undefined
              ? { engagementRate: winner.engagementRate }
              : {}),
          },
        }),
        untrusted: true,
        isAtomic: true,
      },
    ],
    [[winner.id]],
  ];
}
