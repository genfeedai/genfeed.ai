import type { ImageGenerationDispatchClaimService } from '@api/collections/images/services/image-generation-dispatch-claim.service';
import { vi } from 'vitest';

export function imageDispatchClaimsFixture() {
  return {
    findReplay: vi
      .fn<ImageGenerationDispatchClaimService['findReplay']>()
      .mockResolvedValue(null),
    claim: vi
      .fn<ImageGenerationDispatchClaimService['claim']>()
      .mockResolvedValue(true),
    bindOutput: vi
      .fn<ImageGenerationDispatchClaimService['bindOutput']>()
      .mockResolvedValue(undefined),
    markSubmissionStarted: vi
      .fn<ImageGenerationDispatchClaimService['markSubmissionStarted']>()
      .mockResolvedValue(undefined),
    isSubmissionStarted: vi
      .fn<ImageGenerationDispatchClaimService['isSubmissionStarted']>()
      .mockResolvedValue(false),
    markUncertain:
      vi.fn<ImageGenerationDispatchClaimService['markUncertain']>(),
    releaseIfUnfenced: vi
      .fn<ImageGenerationDispatchClaimService['releaseIfUnfenced']>()
      .mockResolvedValue(undefined),
    releaseFailed: vi
      .fn<ImageGenerationDispatchClaimService['releaseFailed']>()
      .mockResolvedValue(undefined),
  };
}
