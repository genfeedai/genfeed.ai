import type { ChannelVideoService } from '@api/services/channel-video/channel-video.service';
import {
  formatMediaReadinessBlockers,
  readBlockingDiagnostics,
  readWarningDiagnostics,
} from '@api/services/media-readiness/media-readiness.evaluator';
import { parsePlatform } from '@genfeedai/contracts';
import type { MediaReadinessDiagnostic } from '@genfeedai/contracts/api-types/contracts/media-readiness.contract';
import type {
  AgentPublishTargetMedia,
  AgentToolResult,
  IMediaReadinessGate,
} from '@genfeedai/contracts/interfaces';

/**
 * Deterministic media readiness for the agent publish tools (#4878).
 *
 * Kept out of `AgentPublishToolHandler` because that file is under the
 * decomposition ratchet (#519/#520) and may only shrink.
 */

export type AgentPublishMediaGate = {
  /** Attached asset ids, for the publish policy's media assessment (#4881). */
  assetIds: string[];
  /** The tool result to return instead of publishing, or null to proceed. */
  blockedResult: AgentToolResult | null;
  /** Warning diagnostics for the publish card, as a spreadable fragment. */
  cardData: { mediaDiagnostics?: MediaReadinessDiagnostic[] };
};

type PublishTarget = { credentialId: string; platform: string };

/**
 * The blockers scheduling will resolve by itself: every target account on the
 * platform uses a converted copy of the video.
 */
async function readConvertedBlockers(params: {
  blockers: readonly MediaReadinessDiagnostic[];
  converter: Pick<ChannelVideoService, 'usesConvertedCopy'> | undefined;
  organizationId: string;
  targets: readonly PublishTarget[];
}): Promise<Set<MediaReadinessDiagnostic>> {
  const { blockers, converter, organizationId, targets } = params;
  const converted = new Set<MediaReadinessDiagnostic>();
  if (!converter) {
    return converted;
  }
  const answers = new Map<string, boolean>();
  for (const blocker of blockers) {
    const key = `${blocker.platform}:${blocker.assetId}`;
    let isConverted = answers.get(key);
    if (isConverted === undefined) {
      const accounts = targets.filter(
        (target) => parsePlatform(target.platform) === blocker.platform,
      );
      const results = await Promise.all(
        accounts.map((target) =>
          converter.usesConvertedCopy({
            assetId: blocker.assetId,
            credentialId: target.credentialId,
            organizationId,
          }),
        ),
      );
      isConverted = results.length > 0 && results.every(Boolean);
      answers.set(key, isConverted);
    }
    if (isConverted) {
      converted.add(blocker);
    }
  }
  return converted;
}

/**
 * Evaluate the attached media and translate the report into what the publish
 * tool needs: a refusal, or the warnings to show on the card.
 */
export async function resolveAgentPublishMediaGate(params: {
  contentId: string;
  converter?: Pick<ChannelVideoService, 'usesConvertedCopy'>;
  gate: IMediaReadinessGate | undefined;
  media: readonly AgentPublishTargetMedia[];
  organizationId: string;
  targets: readonly PublishTarget[];
}): Promise<AgentPublishMediaGate> {
  const assetIds = params.media.flatMap((item) => (item.id ? [item.id] : []));
  const platforms = [
    ...new Set(
      params.targets.flatMap(({ platform }) => {
        const parsed = parsePlatform(platform);
        return parsed ? [parsed] : [];
      }),
    ),
  ];
  if (!params.gate || assetIds.length === 0 || platforms.length === 0) {
    return { assetIds, blockedResult: null, cardData: {} };
  }

  const report = await params.gate.evaluatePublishReadiness({
    assetIds,
    organizationId: params.organizationId,
    platforms,
  });
  const found = readBlockingDiagnostics(report);
  const converted = await readConvertedBlockers({
    blockers: found,
    converter: params.converter,
    organizationId: params.organizationId,
    targets: params.targets,
  });
  const blockers = found.filter((diagnostic) => !converted.has(diagnostic));
  if (blockers.length > 0) {
    return {
      assetIds,
      blockedResult: {
        creditsUsed: 0,
        data: { contentId: params.contentId, mediaDiagnostics: blockers },
        error: formatMediaReadinessBlockers(blockers),
        success: false,
      },
      cardData: {},
    };
  }

  const warnings = [
    ...[...converted].map(
      (diagnostic): MediaReadinessDiagnostic => ({
        ...diagnostic,
        message: `${diagnostic.message} A converted copy will be used.`,
        severity: 'warning',
      }),
    ),
    ...readWarningDiagnostics(report),
  ];
  return {
    assetIds,
    blockedResult: null,
    cardData: warnings.length > 0 ? { mediaDiagnostics: warnings } : {},
  };
}
