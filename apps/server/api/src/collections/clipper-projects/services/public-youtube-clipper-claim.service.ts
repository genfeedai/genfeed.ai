import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { ClipperProjectsService } from '@api/collections/clipper-projects/clipper-projects.service';
import type { ClipperProjectDocument } from '@api/collections/clipper-projects/schemas/clipper-project.schema';
import { ClipperLibraryLinkService } from '@api/collections/clipper-projects/services/clipper-library-link.service';
import { buildClipperProjectReadiness } from '@api/collections/clipper-shared/clipper-terminal-contract.util';
import { UploadedStorageQuotaExceededException } from '@api/collections/ingredients/utils/uploaded-storage-quota.util';
import { WorkflowArtifactLifecycleService } from '@api/collections/workflows/services/workflow-artifact-lifecycle.service';
import { PUBLIC_LONG_FORM_ORGANIZATION_ID } from '@api/collections/workflows/services/youtube-long-form-workflow.constants';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { scopedWhere } from '@api/index';
import {
  PublicClipperToolStoreService,
  type StoredPublicYoutubeClipperSession,
} from '@api/services/public-clipper-tool/public-clipper-tool-store.service';
import { PresignedUploadService } from '@api/services/uploads/presigned-upload.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  CLIPPER_SOURCE_SCHEMA_VERSION,
  type ClipperSourceContract,
  type ClipperSourceFailure,
} from '@genfeedai/contracts/interfaces';
import type { Prisma } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { ConflictException, GoneException, Injectable } from '@nestjs/common';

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

interface ClaimPublicYoutubeClipperInput {
  readonly brandId?: string;
  readonly previewToken: string;
  readonly user: AuthenticatedUser;
}

@Traced()
@Injectable()
export class PublicYoutubeClipperClaimService {
  constructor(
    private readonly artifacts: WorkflowArtifactLifecycleService,
    private readonly clipperLibraryLinkService: ClipperLibraryLinkService,
    private readonly clipperProjectsService: ClipperProjectsService,
    private readonly logger: LoggerService,
    private readonly prisma: PrismaService,
    private readonly store: PublicClipperToolStoreService,
    private readonly uploads: PresignedUploadService,
  ) {}

  async claim(
    input: ClaimPublicYoutubeClipperInput,
  ): Promise<ClipperProjectDocument> {
    const organizationId = input.user.organizationId;
    const userId = input.user.userId ?? input.user.id;
    const tokenHash = this.store.tokenHash(input.previewToken);
    const projectId = `public-youtube-clipper-${tokenHash}`;
    const existing = await this.findOwnedProject(projectId, organizationId);

    if (existing) {
      if (existing.userId !== userId) {
        throw this.alreadyClaimed();
      }
      return existing;
    }

    const session = await this.store.getSession(input.previewToken);
    if (session.status !== 'ready') {
      throw new GoneException({
        code: 'public_youtube_clipper_not_claimable',
        detail: 'The free-tool project is not ready to continue yet.',
        title: 'Gone',
      });
    }
    if (['generating', 'queued'].includes(session.preview.status)) {
      throw new ConflictException({
        code: 'public_youtube_clipper_preview_in_progress',
        detail: 'Wait for the free preview to finish before continuing.',
        title: 'Conflict',
      });
    }

    const preview =
      session.preview.status === 'ready' && session.preview.url
        ? session.preview
        : undefined;
    const highlight = preview?.recommendationId
      ? session.highlights.find(
          (candidate) => candidate.id === preview.recommendationId,
        )
      : undefined;
    const terminalAt = preview ? new Date() : null;
    const projectStatus = preview ? 'completed' : 'analyzed';
    const resultId = `public-youtube-clipper-result-${tokenHash}`;

    try {
      await this.prisma.$transaction(async (transaction) => {
        if (input.brandId) {
          const brand = await transaction.brand.findFirst({
            select: { id: true },
            where: scopedWhere(organizationId, {
              id: input.brandId,
              isDeleted: false,
            }),
          });
          if (!brand) {
            throw new NotFoundException('Brand', input.brandId);
          }
        }

        if (session.uploadArtifactId) {
          // Keep the uploaded video: unclaimed uploads are deleted after a day.
          await this.artifacts.markPromoted({
            artifactId: session.uploadArtifactId,
            organizationId: PUBLIC_LONG_FORM_ORGANIZATION_ID,
            targetId: projectId,
            targetType: 'clipper-project',
            userId,
          });
        }

        await transaction.clipperProject.create({
          data: {
            ...(input.brandId ? { brandId: input.brandId } : {}),
            config: this.toJsonValue({
              highlights: session.highlights,
              language: session.language,
              name: 'Free clip project',
              publicTool: {
                claimedAt: new Date().toISOString(),
                previewIncluded: Boolean(preview),
              },
              settings: {
                addCaptions: true,
                aspectRatio: '9:16',
                captionStyle: 'default',
                maxClips: 3,
                maxDuration: 90,
                minDuration: 15,
                mode: 'raw-cut',
              },
              ...this.projectSource(session),
              sourceVideoUrl: session.sourceVideoUrl,
              transcriptSegments: session.transcriptSegments,
              ...(session.transcriptSrt
                ? { transcriptSrt: session.transcriptSrt }
                : {}),
              ...(session.transcriptText
                ? { transcriptText: session.transcriptText }
                : {}),
            }),
            failedClipCount: 0,
            id: projectId,
            organizationId,
            pendingClipCount: 0,
            progress: 100,
            readiness: this.toJsonValue(
              buildClipperProjectReadiness({
                status: projectStatus,
                terminalAt,
              }),
            ),
            readyClipCount: preview ? 1 : 0,
            status: projectStatus,
            terminalAt,
            userId,
          },
        });

        if (preview && highlight) {
          await transaction.clipperResult.create({
            data: {
              data: {
                clipType: highlight.clip_type,
                duration: highlight.end_time - highlight.start_time,
                endTime: highlight.end_time,
                index: 0,
                providerName: 'public-youtube-clipper-tool',
                publicPreview: true,
                startTime: highlight.start_time,
                summary: highlight.summary,
                tags: highlight.tags,
                title: highlight.title,
                ...(preview.s3Key ? { videoS3Key: preview.s3Key } : {}),
                videoUrl: preview.url,
              },
              id: resultId,
              isSelected: true,
              mode: 'raw-cut',
              organizationId,
              projectId,
              readiness: {
                blockingReasons: [],
                readyActions: ['download'],
                state: 'ready',
                terminal: true,
                terminalAt: terminalAt?.toISOString(),
              },
              status: 'completed',
              terminalAt,
              userId,
              viralityScore: highlight.virality_score,
            },
          });
        }
      });
    } catch (error) {
      const racedProject = await this.findOwnedProject(
        projectId,
        organizationId,
      );
      if (racedProject?.userId === userId) {
        await this.store.deleteSession(input.previewToken);
        return racedProject;
      }
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === 'P2002'
      ) {
        throw this.alreadyClaimed();
      }
      throw error;
    }

    await this.store.deleteSession(input.previewToken);
    // Only the claim that created the project gets here, so a repeated or
    // concurrent claim never adds a second Library item.
    if (preview && highlight) {
      await this.saveClipToLibrary(resultId, organizationId);
    }
    await this.saveSourceToLibrary(input, session, projectId);
    const claimed = await this.findOwnedProject(projectId, organizationId);
    if (!claimed) {
      throw this.alreadyClaimed();
    }
    return claimed;
  }

  /** A failed link stays on the clip, where the member can retry it. */
  private async saveClipToLibrary(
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
  private async saveSourceToLibrary(
    input: ClaimPublicYoutubeClipperInput,
    session: StoredPublicYoutubeClipperSession,
    projectId: string,
  ): Promise<void> {
    const source = this.clipperSource(session);
    const s3Key = source?.artifact?.storageKey;
    if (!source?.artifact || !s3Key || !session.uploadArtifactId) {
      return;
    }

    let outcome: Pick<ClipperSourceContract, 'failure' | 'ingredientId'>;
    try {
      const upload = await this.uploads.registerStoredVideo(input.user, {
        brandId: input.brandId,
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
        input.user.organizationId,
      );
    } catch (error: unknown) {
      this.logger.error('Claimed source video was not linked', error, {
        ingredientId: outcome.ingredientId,
        projectId,
      });
    }
  }

  private clipperSource(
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

  private projectSource(session: StoredPublicYoutubeClipperSession) {
    const source = this.clipperSource(session);
    return {
      ...(source ? { source } : {}),
      ...(session.sourceVideoS3Key
        ? { sourceVideoS3Key: session.sourceVideoS3Key }
        : {}),
    };
  }

  private findOwnedProject(
    projectId: string,
    organizationId: string,
  ): Promise<ClipperProjectDocument | null> {
    return this.clipperProjectsService.findOne({
      id: projectId,
      isDeleted: false,
      organizationId,
    });
  }

  private toJsonValue(value: unknown): Prisma.InputJsonValue {
    // The JSON round-trip strips undefined values and proves the runtime value
    // satisfies Prisma's JSON-only persistence boundary before the type cast.
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }

  private alreadyClaimed(): GoneException {
    return new GoneException({
      code: 'public_youtube_clipper_expired_or_claimed',
      detail: 'This free-tool project has expired or was already claimed.',
      title: 'Gone',
    });
  }
}
