import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { ClipperProjectsService } from '@api/collections/clipper-projects/clipper-projects.service';
import { ClipperLibraryLinkService } from '@api/collections/clipper-projects/services/clipper-library-link.service';
import { UploadedStorageQuotaExceededException } from '@api/collections/ingredients/utils/uploaded-storage-quota.util';
import type { StoredPublicYoutubeClipperSession } from '@api/services/public-clipper-tool/public-clipper-tool-store.service';
import { PresignedUploadService } from '@api/services/uploads/presigned-upload.service';
import {
  CLIPPER_SOURCE_SCHEMA_VERSION,
  type ClipperSourceContract,
  type ClipperSourceFailure,
} from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const SOURCE_STORAGE_FULL: ClipperSourceFailure = {
  code: 'clipper_source_storage_full',
  message:
    'Your upload storage is full, so the original video was not saved to your Library. The rest of this project is saved.',
  retryable: false,
};
const SOURCE_NOT_SAVED: ClipperSourceFailure = {
  code: 'clipper_source_not_saved',
  message:
    'The original video could not be saved to your Library, so it cannot be played here. Upload it again if you need it.',
  retryable: false,
};

interface ClaimedLibraryInput {
  readonly brandId?: string;
  /** Absent when the visitor claimed before making a preview clip. */
  readonly clipperResultId?: string;
  readonly projectId: string;
  readonly session: StoredPublicYoutubeClipperSession;
  readonly user: AuthenticatedUser;
}

/** The project source a claimed free-tool session starts with. */
export function claimedClipperSource(
  session: StoredPublicYoutubeClipperSession,
): ClipperSourceContract | undefined {
  if (!session.sourceArtifact) {
    return undefined;
  }
  return {
    artifact: session.sourceArtifact,
    fingerprint: session.sourceFingerprint,
    flow: 'review',
    kind: session.uploadArtifactId ? 'upload' : 'youtube',
    maxRetries: 3,
    retryCount: 0,
    schemaVersion: CLIPPER_SOURCE_SCHEMA_VERSION,
    status: 'completed',
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Gives a claimed free-tool project its Library records, which its media links
 * are signed through. A failure here never undoes the claim.
 */
@Traced()
@Injectable()
export class PublicYoutubeClipperLibraryService {
  constructor(
    private readonly clipperLibraryLinkService: ClipperLibraryLinkService,
    private readonly clipperProjectsService: ClipperProjectsService,
    private readonly logger: LoggerService,
    private readonly uploads: PresignedUploadService,
  ) {}

  async save(input: ClaimedLibraryInput): Promise<void> {
    if (input.clipperResultId) {
      await this.saveClip(input.clipperResultId, input.user.organizationId);
    }
    await this.saveSource(input);
  }

  /** A failed link stays on the clip, where the member can retry it. */
  private async saveClip(
    clipperResultId: string,
    organizationId: string,
  ): Promise<void> {
    try {
      await this.clipperLibraryLinkService.linkReadyClip({
        clipperResultId,
        organizationId,
      });
    } catch (error: unknown) {
      this.logger.error('Claimed clip was not saved to the Library', error, {
        clipperResultId,
        organizationId,
      });
    }
  }

  /** The claim stands either way; without a record the project says why. */
  private async saveSource({
    brandId,
    projectId,
    session,
    user,
  }: ClaimedLibraryInput): Promise<void> {
    const source = claimedClipperSource(session);
    const s3Key = source?.artifact?.storageKey;
    if (!source?.artifact || !s3Key || !session.uploadArtifactId) {
      return;
    }

    let outcome: Pick<ClipperSourceContract, 'failure' | 'ingredientId'>;
    try {
      const upload = await this.uploads.registerStoredVideo(user, {
        brandId,
        contentType: source.artifact.contentType,
        durationSeconds: source.artifact.durationSeconds,
        label: 'Free clip source',
        s3Key,
      });
      outcome = { ingredientId: String(upload.id) };
    } catch (error: unknown) {
      const isStorageFull =
        error instanceof UploadedStorageQuotaExceededException;
      outcome = {
        failure: isStorageFull ? SOURCE_STORAGE_FULL : SOURCE_NOT_SAVED,
      };
      if (!isStorageFull) {
        this.logger.error(
          'Claimed source video was not saved to the Library',
          error,
          { projectId },
        );
      }
    }

    try {
      await this.clipperProjectsService.patch(
        projectId,
        { source: { ...source, ...outcome } },
        [],
        user.organizationId,
      );
    } catch (error: unknown) {
      this.logger.error('Claimed source video was not linked', error, {
        ingredientId: outcome.ingredientId,
        projectId,
      });
    }
  }
}
