import { ONBOARDING_DRAFT_PLATFORMS } from '@genfeedai/contracts/constants';
import type { IOnboardingFirstDraftsResult } from '@genfeedai/contracts/interfaces';
import type { LoggerService } from '@libs/logger/logger.service';

/**
 * A new organization pays before its first posts are written, so a run that
 * ends without one of them, or without its image, is reported as an error even
 * though every step handled its own failure. An image the wallet could not pay
 * for is not a failure.
 */
export function reportMissingFirstPosts(
  logger: Pick<LoggerService, 'error'>,
  brandId: string,
  result: IOnboardingFirstDraftsResult,
): void {
  const missingPosts = ONBOARDING_DRAFT_PLATFORMS.filter(
    (platform) => !result.drafts.some((draft) => draft.platform === platform),
  );
  const missingImages = (result.campaignImages ?? [])
    .filter((image) => image.status === 'failed')
    .map((image) => image.id);
  if (missingPosts.length === 0 && missingImages.length === 0) return;

  const message = 'Onboarding finished without all first posts';
  logger.error(message, new Error(message), {
    brandId,
    missingImages,
    missingPosts,
  });
}
