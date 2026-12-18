import type { VideoGenerationBrief } from '@genfeedai/contracts/api-types/contracts/generation-brief.contract';
import type { AvatarRenderQuality } from '@genfeedai/contracts/constants';
import {
  CLIPPER_RESULT_STATUSES,
  type ClipperLibraryLinkStatus,
  type ClipperReadinessContract,
  type ClipperReferenceProvenance,
  type ClipperResultMode,
  type ClipRawCutFramingContract,
  type ClipRawCutMediaValidationContract,
  type ClipperResultStatus as SharedClipperResultStatus,
} from '@genfeedai/contracts/interfaces';
import type { ClipperResult as PrismaClipperResult } from '@genfeedai/prisma';

export const ClipperResultStatus = CLIPPER_RESULT_STATUSES;

export type ClipperResultStatusType = (typeof ClipperResultStatus)[number];

type ClipperResultRecord = Omit<
  PrismaClipperResult,
  'ingredientId' | 'isSelected' | 'mode' | 'readiness' | 'status' | 'terminalAt'
>;

/** The quality a run requested for a result; `auto` means the look chose it. */
export type ClipperResultAvatarQuality = AvatarRenderQuality | 'auto';

export interface ClipperResultDocument extends ClipperResultRecord {
  /**
   * Frozen when the result is created so a retry renders at its original tier.
   * Absent on results created before this field existed.
   */
  avatarQuality?: ClipperResultAvatarQuality;
  isSelected: boolean;
  /** `avatar` (default) vs deterministic `raw-cut`. Real column; see #1239. */
  mode: ClipperResultMode;
  readiness: ClipperReadinessContract | Record<string, unknown>;
  referenceProvenance?: ClipperReferenceProvenance;
  generationBrief?: VideoGenerationBrief;
  status: SharedClipperResultStatus;
  terminalAt?: Date | null;
  // Raw-cut data contract. Persisted in the `data` blob and flattened by the
  // ClipperResultsService read codec so orchestrators and serializers consume a
  // typed shape rather than storage details.
  startTime?: number | null;
  endTime?: number | null;
  duration?: number | null;
  videoUrl?: string | null;
  videoS3Key?: string | null;
  captionedVideoUrl?: string | null;
  captionedVideoS3Key?: string | null;
  captionSrt?: string | null;
  thumbnailUrl?: string | null;
  isProjectReconciliationPending?: boolean;
  room?: string | null;
  sourceVideoS3Key?: string | null;
  sourceVideoUrl?: string | null;
  ingredientId?: string | null;
  libraryLinkStatus?: ClipperLibraryLinkStatus | null;
  libraryLinkError?: string | null;
  framing?:
    | ClipRawCutFramingContract
    | {
        aspectRatio: '9:16';
        height: 1920;
        strategy: 'center-crop';
        subjectSafety: 'center-only';
        version: 1;
        width: 1080;
      };
  mediaValidation?: ClipRawCutMediaValidationContract;
  [key: string]: unknown;
}

export type { PrismaClipperResult as ClipperResult };
