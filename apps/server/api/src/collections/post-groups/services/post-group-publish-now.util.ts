import type {
  SchedulerPostGroup,
  SchedulerPostTarget,
  SchedulerTx,
} from '@api/collections/post-groups/services/post-group.types';
import type { PostGroupContractService } from '@api/collections/post-groups/services/post-group-contract.service';
import type { PostGroupReadinessService } from '@api/collections/post-groups/services/post-group-readiness.service';
import { readTikTokBookingOptions } from '@api/collections/posts/services/tiktok-booking-check.util';
import type { CredentialPlatform } from '@genfeedai/contracts';
import { validateChannelTargetSettings } from '@genfeedai/contracts/api-types/contracts/channel-capabilities.contract';
import { traced } from '@libs/tracing/traced';

/**
 * Refuses an immediate publish when any target it would send fails its channel.
 *
 * Readiness is resolved inside the write transaction, exactly as
 * `scheduleTarget` does, so the verdict and the rows it gates come from one
 * snapshot. Drafts are saved ungated on purpose, so for the agent's
 * immediate-publish path — draft group, then publish-now — this is the only
 * readiness gate the release ever passes through. Only the targets the call
 * transitions are gated: a cancelled or already-published sibling is never
 * queued, so its channel cannot block the rest.
 */
export const assertTargetsPublishable = traced(
  'assertTargetsPublishable',
  async (
    tx: SchedulerTx,
    {
      contractService,
      readinessService,
    }: {
      contractService: PostGroupContractService;
      readinessService: PostGroupReadinessService;
    },
    organizationId: string,
    group: SchedulerPostGroup,
    targets: readonly SchedulerPostTarget[],
  ): Promise<void> => {
    const readinessByCredential = await readinessService.resolveForCredentials(
      tx,
      organizationId,
      targets.map((target) => target.credentialId),
    );
    const tiktokOptionsFor = await readTikTokBookingOptions(
      tx,
      organizationId,
      targets,
    );
    for (const target of targets) {
      const validation = validateChannelTargetSettings({
        caption: contractService.readPostCaption(group, target),
        credentialId: target.credentialId,
        media: contractService.toValidationMedia(
          contractService.asMedia(group.media),
        ),
        platform: target.platform,
        publishMode: 'publish_now',
        settings: contractService.asRecord(target.targetSettings),
        ...tiktokOptionsFor(target),
        visibility: contractService.toPostVisibility(target.visibility),
      });

      if (!validation.valid) {
        throw contractService.invalidTargetException(
          {
            credentialId: target.credentialId,
            platform: target.platform as CredentialPlatform,
          },
          validation,
        );
      }

      readinessService.assertSchedulable(
        { credentialId: target.credentialId, platform: target.platform },
        readinessByCredential.get(target.credentialId),
      );
    }
  },
);
