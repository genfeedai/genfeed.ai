import { readDomainPlatform } from '@api/services/agent-orchestrator/tools/agent-publish-target.util';
import { IngredientStatus } from '@genfeedai/contracts';
import type {
  AgentChannelCaption,
  AgentPublishTargetPayload,
  AgentPublishTargetProposal,
} from '@genfeedai/contracts/interfaces';

/** Reads `create_post` `channelCaptions`, keeping the first copy per channel. */
export function readAgentChannelCaptions(
  value: unknown,
): AgentChannelCaption[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const captions = new Map<string, string>();
  for (const item of value) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    const record = item as Record<string, unknown>;
    const platform = readDomainPlatform(record.platform);
    const caption =
      typeof record.caption === 'string' ? record.caption.trim() : '';
    if (platform && caption && !captions.has(platform)) {
      captions.set(platform, caption);
    }
  }
  return Array.from(captions, ([platform, caption]) => ({ caption, platform }));
}

/** The copy for one account: its own, then its channel's, then the shared one. */
export function resolveAgentTargetCaption(
  target: { credentialId: string; platform: string },
  copy: {
    caption?: string;
    channelCaptions?: readonly AgentChannelCaption[];
    targets?: readonly AgentPublishTargetPayload[];
  },
): string | undefined {
  return (
    copy.targets?.find((item) => item.credentialId === target.credentialId)
      ?.caption ??
    copy.channelCaptions?.find((item) => item.platform === target.platform)
      ?.caption ??
    copy.caption
  );
}

/** The confirmed targets, each with the copy it will post. */
export function applyAgentTargetCaptions(
  targets: readonly AgentPublishTargetPayload[],
  copy: { caption: string; channelCaptions?: readonly AgentChannelCaption[] },
): AgentPublishTargetPayload[] {
  return targets.map((target) => ({
    ...target,
    caption: resolveAgentTargetCaption(target, { ...copy, targets: [target] }),
  }));
}

/**
 * Deselects channels this asset cannot go to. A copy problem keeps a channel
 * selected, because the person can fix the copy on the card.
 */
export function recommendAgentPublishTargets(
  proposals: readonly AgentPublishTargetProposal[],
): AgentPublishTargetProposal[] {
  return proposals.map((proposal) => ({
    ...proposal,
    isSelected:
      proposal.isSelected !== false &&
      proposal.blockers.every((blocker) => blocker.field === 'caption'),
  }));
}

/** Why an asset has nothing to post yet, or `undefined` when it has. */
export function readUnpostableAssetError(
  ingredient: Record<string, unknown>,
): string | undefined {
  if (ingredient.status === IngredientStatus.PROCESSING) {
    return 'This content is still being made. Offer the post again when it is ready.';
  }
  if (ingredient.status === IngredientStatus.FAILED) {
    return 'This content could not be made, so there is nothing to post. Offer to make it again.';
  }
  return undefined;
}
