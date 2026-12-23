import { measurePlatformText } from '@genfeedai/contracts/api-types/contracts';
import type {
  ICredential,
  IPostPlatformConfig,
} from '@genfeedai/contracts/interfaces';
import {
  resolvePlatformCharLimit,
  resolvePlatformLabel,
} from '@ui-constants/platform-char-limit.constant';
import type { PostCharacterUsageItem } from '@/props/posts/post-character-usage.props';

/**
 * Characters a caption uses on a provider, counted the way the channel counts
 * them: weighted on X, code points elsewhere.
 */
export function countCaptionCharacters(
  caption: string | undefined,
  platform: string,
): number {
  return measurePlatformText(caption ?? '', platform);
}

/**
 * One usage row per enabled channel, using the caption that channel will
 * actually publish — its own override when set, the shared caption otherwise.
 */
export function buildPostCharacterUsageItems(
  platformConfigs: IPostPlatformConfig[],
  globalDescription: string | undefined,
  credentials: ICredential[] = [],
): PostCharacterUsageItem[] {
  return platformConfigs
    .filter((config) => config.enabled && config.credentialId.trim().length > 0)
    .map((config) => {
      const credential = credentials.find(
        (candidate) => candidate.id === config.credentialId,
      );
      const accountLabel =
        config.handle?.trim() ||
        credential?.externalName?.trim() ||
        credential?.label?.trim() ||
        credential?.externalHandle?.trim() ||
        'Account';

      return {
        accountLabel,
        id: config.credentialId,
        platform: config.platform,
        limit: resolvePlatformCharLimit(config.platform),
        platformLabel: resolvePlatformLabel(config.platform),
        used: countCaptionCharacters(
          config.description || globalDescription,
          config.platform,
        ),
      };
    });
}
