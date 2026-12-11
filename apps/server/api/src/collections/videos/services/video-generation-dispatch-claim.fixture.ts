import type { VideoGenerationDispatchClaimService } from '@api/collections/videos/services/video-generation-dispatch-claim.service';
import { vi } from 'vitest';

export function videoDispatchClaimsFixture() {
  return {
    findReplay: vi
      .fn<VideoGenerationDispatchClaimService['findReplay']>()
      .mockResolvedValue(null),
    claim: vi
      .fn<VideoGenerationDispatchClaimService['claim']>()
      .mockResolvedValue(true),
    bindOutputs: vi
      .fn<VideoGenerationDispatchClaimService['bindOutputs']>()
      .mockResolvedValue(undefined),
    markSubmissionStarted: vi
      .fn<VideoGenerationDispatchClaimService['markSubmissionStarted']>()
      .mockResolvedValue(undefined),
    releaseFailed: vi
      .fn<VideoGenerationDispatchClaimService['releaseFailed']>()
      .mockResolvedValue(undefined),
  };
}
