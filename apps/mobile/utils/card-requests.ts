import { PostVisibility, RouterPriority } from '@genfeedai/contracts';
import type { AgentUiActionOf } from '@genfeedai/contracts/interfaces';

/** An image as the agent asked for it. */
export interface ImageRequest {
  aspectRatio: string;
  harness?: boolean;
  model?: string;
  outputs: number;
  prioritize: string;
  prompt: string;
  references?: string[];
  requestedSkillSlugs?: string[];
  resolution?: string;
}

/**
 * What confirming the post sends, or null when it still needs something the
 * app cannot fill in. Nothing here differs from what the card shows.
 */
export function publishRequest(
  card: AgentUiActionOf<'publish_post_card'>,
  now: number,
): Record<string, unknown> | null {
  const targets = (card.targets ?? []).filter(
    ({ isSelected }) => isSelected !== false,
  );
  const time = card.scheduledAt ? Date.parse(card.scheduledAt) : null;
  const shared = card.textContent?.trim() ?? '';
  if (
    !card.contentId ||
    targets.length === 0 ||
    (time !== null && !(time > now)) ||
    targets.some(
      (target) =>
        target.blockers.length > 0 ||
        // The web adds the signature's text to the post.
        (target.signatureIds?.length ?? 0) > 0 ||
        !(target.caption?.trim() || shared),
    )
  ) {
    return null;
  }

  return {
    caption: shared || undefined,
    contentId: card.contentId,
    platforms: [...new Set(targets.map(({ platform }) => platform))],
    scheduledAt: time === null ? undefined : new Date(time).toISOString(),
    sourceActionId: card.id,
    targets: targets.map((target) => ({
      caption: target.caption?.trim() || shared,
      credentialId: target.credentialId,
      platform: target.platform,
      settings: target.settings,
      visibility: target.visibility,
    })),
    visibility: card.visibility ?? PostVisibility.PUBLIC,
  };
}

/**
 * What an image card asks for, or null when the app cannot run it. A video
 * starts with a draft whose settings are chosen on the web.
 */
export function imageRequest(
  card: AgentUiActionOf<'generation_action_card'>,
): ImageRequest | null {
  const params = card.generationParams;
  const prompt = params?.prompt?.trim();
  if (card.generationType !== 'image' || !prompt) return null;
  return {
    aspectRatio: params?.aspectRatio ?? '1:1',
    harness: params?.harness,
    model: params?.model,
    outputs: Math.min(8, Math.max(1, Math.round(params?.outputs ?? 1))),
    prioritize: params?.prioritize ?? RouterPriority.QUALITY,
    prompt,
    references: params?.references,
    requestedSkillSlugs: params?.requestedSkillSlugs,
    resolution: params?.resolution,
  };
}
