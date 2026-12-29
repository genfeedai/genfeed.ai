import { ClipperProjectsService } from '@api/collections/clipper-projects/clipper-projects.service';
import type { GenerateClipsDto } from '@api/collections/clipper-projects/dto/generate-clips.dto';
import type { ClipperProjectDocument } from '@api/collections/clipper-projects/schemas/clipper-project.schema';
import { readTranscriptSegments } from '@api/collections/clipper-projects/services/clip-srt.util';
import {
  type ClipperGenerationInput,
  type ClipperGenerationResult as ClipperGenerationJobResult,
  ClipperGenerationService,
} from '@api/collections/clipper-projects/services/clipper-generation.service';
import { ClipperGenerationRequestService } from '@api/collections/clipper-projects/services/clipper-generation-request.service';
import { ClipperIdentityResolutionService } from '@api/collections/clipper-projects/services/clipper-identity-resolution.service';
import { clipperGenerationIdentity } from '@api/collections/clipper-projects/services/clipper-identity-resolution.util';
import type { ResolvedClipperReference } from '@api/collections/clipper-projects/services/clipper-reference-generation.util';
import { ClipperResultsService } from '@api/collections/clipper-results/clipper-results.service';
import type { ClipperResultAvatarQuality } from '@api/collections/clipper-results/schemas/clipper-result.schema';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { AvatarRenderQuality } from '@genfeedai/contracts/constants';
import type {
  AgentClipperRunIdentity,
  ClipperGenerationReference,
  ClipperReferenceApplication,
  ClipperResultMode,
  SupportedAvatarVideoProviderName,
} from '@genfeedai/contracts/interfaces';
import { DEFAULT_CLIP_RESULT_MODE } from '@genfeedai/contracts/interfaces';
import {
  type ClipperGenerationResult,
  serializeClipperGenerationResult,
} from '@genfeedai/serializers';
import { readNonEmptyStringOrNull } from '@genfeedai/utils/data/extract.util';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

function toDispatchedStatus(
  result: ClipperGenerationJobResult,
): 'completed' | 'failed' | 'generating' {
  if (
    result.queuedClipCount > 0 &&
    result.completedClipCount === result.queuedClipCount &&
    !result.awaitingHookApproval
  ) {
    return 'completed';
  }

  return result.queuedClipCount > 0 ? 'generating' : 'failed';
}

type FailedClipperResult = Awaited<
  ReturnType<ClipperResultsService['findByProject']>
>[number];

/** Maps failed results to the highlights a retry regenerates; ranges are validated by the caller. */
function toRetryHighlights(failedResults: FailedClipperResult[]) {
  return failedResults.map((result) => ({
    clip_type: readNonEmptyStringOrNull(result.clipType) ?? 'highlight',
    end_time: result.endTime as number,
    start_time: result.startTime as number,
    summary: readNonEmptyStringOrNull(result.summary) ?? '',
    tags: Array.isArray(result.tags)
      ? result.tags.filter((tag): tag is string => typeof tag === 'string')
      : [],
    title: readNonEmptyStringOrNull(result.title) ?? 'Clip',
    virality_score:
      typeof result.viralityScore === 'number' ? result.viralityScore : 0,
  }));
}

/**
 * The quality a failed result was first requested at, so a later run that
 * changed the project default cannot change its tier or funding. A result from
 * before the tier was recorded has no provenance; it takes the project's
 * current setting, which is what every retry used before.
 */
function originalAvatarQuality(
  result: FailedClipperResult,
  projectQuality: AvatarRenderQuality | undefined,
): ClipperResultAvatarQuality {
  return result.avatarQuality ?? projectQuality ?? 'auto';
}

/** Failed results grouped by the quality each was originally requested at. */
function groupByAvatarQuality(
  failedResults: FailedClipperResult[],
  projectQuality: AvatarRenderQuality | undefined,
): Map<ClipperResultAvatarQuality, FailedClipperResult[]> {
  const groups = new Map<ClipperResultAvatarQuality, FailedClipperResult[]>();
  for (const result of failedResults) {
    const quality = originalAvatarQuality(result, projectQuality);
    groups.set(quality, [...(groups.get(quality) ?? []), result]);
  }
  return groups;
}

@Traced()
@Injectable()
export class ClipperGenerationDispatchService {
  constructor(
    private readonly clipperProjectsService: ClipperProjectsService,
    private readonly clipperGenerationService: ClipperGenerationService,
    private readonly clipperGenerationRequestService: ClipperGenerationRequestService,
    private readonly clipperIdentityResolutionService: ClipperIdentityResolutionService,
    private readonly clipperResultsService: ClipperResultsService,
    private readonly logger: LoggerService,
  ) {}

  async generateClips(
    organizationId: string,
    userId: string,
    projectId: string,
    dto: GenerateClipsDto,
  ): Promise<ClipperGenerationResult<ClipperReferenceApplication>> {
    const {
      identity,
      mode,
      persistedHighlights,
      project,
      reference,
      runReferences,
      selectedHighlights: selectedEditedHighlights,
    } = await this.clipperGenerationRequestService.prepare({
      dto,
      organizationId,
      projectId,
    });

    const hookApprovalRequired =
      mode === 'avatar' &&
      selectedEditedHighlights.length > 1 &&
      dto.hookApprovalRequired !== false;
    const earlierClipIds = new Set(
      (
        await this.clipperResultsService.findByProject(
          projectId,
          organizationId,
        )
      ).map(({ id }) => String(id)),
    );
    await this.clipperProjectsService.patch(
      projectId,
      {
        error: null,
        highlights: persistedHighlights,
        ...(mode === 'raw-cut' && project.settings?.preset === 'podcast'
          ? {
              podcastHighlightIds: selectedEditedHighlights.map(({ id }) => id),
            }
          : {}),
        progress: 0,
        settings: {
          ...project.settings,
          ...clipperGenerationIdentity(identity),
          avatarProvider: dto.avatarProvider ?? 'heygen',
          avatarQuality: dto.avatarQuality,
          flow: 'review',
          mode,
          voiceId: identity?.voiceId,
        },
        status: 'generating',
      },
      [],
      organizationId,
    );

    const result = await this.dispatchGeneration(project, earlierClipIds, {
      ...clipperGenerationIdentity(identity),
      avatarQuality: dto.avatarQuality,
      highlights: selectedEditedHighlights,
      hookApprovalRequired,
      mode,
      orgId: organizationId,
      projectId,
      provider: dto.avatarProvider ?? 'heygen',
      ...(reference.referenceImageUrl
        ? { referenceImageUrl: reference.referenceImageUrl }
        : {}),
      ...(reference.application
        ? { referenceProvenance: reference.application.provenance }
        : {}),
      runReferences,
      sourceVideoS3Key: project.sourceVideoS3Key,
      sourceVideoUrl: project.sourceVideoUrl,
      transcriptSegments: readTranscriptSegments(project.transcriptSegments),
      transcriptText: project.transcriptText,
      userId,
      voiceId: identity?.voiceId,
    });

    if (result.queuedClipCount === 0) {
      await this.clipperProjectsService.patch(
        projectId,
        {
          error: 'Clip generation failed before any generation job was queued.',
          progress: 100,
          status: 'failed',
        },
        [],
        organizationId,
      );
    }

    return serializeClipperGenerationResult({
      clipCount: selectedEditedHighlights.length,
      clipperResultIds: result.clipperResultIds,
      ...(reference.application ? { reference: reference.application } : {}),
      status: toDispatchedStatus(result),
    });
  }

  /**
   * Starts the generation run. A run that throws must not leave the project
   * generating forever, and the caller always gets the run's own error.
   */
  private async dispatchGeneration(
    project: ClipperProjectDocument,
    earlierClipIds: ReadonlySet<string>,
    request: ClipperGenerationInput,
  ): Promise<ClipperGenerationJobResult> {
    try {
      return await this.clipperGenerationService.generateClips(request);
    } catch (error: unknown) {
      try {
        await this.settleFailedGeneration(project, earlierClipIds, request);
      } catch (settleError: unknown) {
        this.logger.error(
          'Clipper project could not be settled after a failed generation',
          settleError,
          { projectId: request.projectId },
        );
      }
      throw error;
    }
  }

  /**
   * Clips the failed run created settle the project. Without any, it goes back
   * to where the clips can be made again; clips from an earlier run must not
   * make the failed one look finished.
   */
  private async settleFailedGeneration(
    project: ClipperProjectDocument,
    earlierClipIds: ReadonlySet<string>,
    { orgId, projectId }: ClipperGenerationInput,
  ): Promise<void> {
    const clips = await this.clipperResultsService.findByProject(
      projectId,
      orgId,
    );
    if (clips.some(({ id }) => !earlierClipIds.has(String(id)))) {
      await this.clipperProjectsService.reconcileTerminalState(
        projectId,
        orgId,
      );
      return;
    }
    await this.clipperProjectsService.patch(
      projectId,
      {
        error: 'Your clips could not be made. Generate them again.',
        progress: project.progress,
        status: project.status,
      },
      [],
      orgId,
    );
  }

  async retryFailedClips(
    organizationId: string,
    userId: string,
    projectId: string,
  ): Promise<ClipperGenerationResult<ClipperReferenceApplication>> {
    const project = await this.clipperProjectsService.findOne({
      id: projectId,
      isDeleted: false,
      organizationId,
    });
    if (!project) {
      throw new NotFoundException('ClipperProject', projectId);
    }

    const failedResults = (
      await this.clipperResultsService.findByProject(projectId, organizationId)
    ).filter(
      (result) => result.status === 'failed' || result.status === 'degraded',
    );
    if (failedResults.length === 0) {
      throw new BadRequestException(
        'This project has no failed clips to retry.',
      );
    }

    const mode = project.settings?.mode ?? DEFAULT_CLIP_RESULT_MODE;
    const provider = project.settings?.avatarProvider ?? 'heygen';
    const identity =
      mode === 'avatar' && provider !== 'genfeedai'
        ? await this.clipperIdentityResolutionService.resolve({
            avatarId: project.settings?.avatarId,
            avatarProvider: project.settings?.avatarProvider,
            brandId: project.brandId,
            organizationId,
            voiceId: project.settings?.voiceId,
          })
        : undefined;
    this.clipperGenerationRequestService.assertCompleteAvatarIdentity(identity);

    const runReferences = project.brandId
      ? await this.clipperGenerationRequestService.resolveRunReferences(
          project.brandId,
          organizationId,
        )
      : [];
    const reference: ResolvedClipperReference =
      mode === 'avatar'
        ? this.clipperGenerationRequestService.resolveProjectReference({
            mode,
            project,
            provider,
          })
        : {};
    this.clipperGenerationRequestService.assertProviderRequirements(
      provider,
      reference,
      runReferences,
      mode,
    );
    const invalidRange = failedResults.find(
      (result) =>
        typeof result.startTime !== 'number' ||
        !Number.isFinite(result.startTime) ||
        typeof result.endTime !== 'number' ||
        !Number.isFinite(result.endTime) ||
        result.endTime <= result.startTime,
    );
    if (invalidRange) {
      throw new BadRequestException(
        `Failed clip result ${String(invalidRange.id)} has an invalid source time range.`,
      );
    }
    const qualityGroups = groupByAvatarQuality(
      failedResults,
      project.settings?.avatarQuality,
    );
    for (const quality of qualityGroups.keys()) {
      this.clipperGenerationRequestService.assertAvatarQualityRenderable({
        identity,
        mode,
        provider,
        quality: quality === 'auto' ? undefined : quality,
        reference,
        runReferences,
      });
    }

    const claimed = await this.clipperProjectsService.claimFailedResultRetry(
      projectId,
      organizationId,
      failedResults.length,
    );
    if (!claimed) {
      throw new BadRequestException(
        'Failed clips are already being retried or the project is no longer retryable.',
      );
    }

    const generated = await this.dispatchRetryGroups({
      failedClipCount: failedResults.length,
      identity,
      mode,
      organizationId,
      project,
      projectId,
      provider,
      qualityGroups,
      reference,
      runReferences,
      userId,
    });

    if (
      generated.queuedClipCount === 0 ||
      generated.completedClipCount === generated.queuedClipCount
    ) {
      await this.clipperProjectsService.reconcileTerminalState(
        projectId,
        organizationId,
      );
    }

    return serializeClipperGenerationResult({
      clipCount: failedResults.length,
      clipperResultIds: generated.clipperResultIds,
      status: toDispatchedStatus(generated),
    });
  }

  /**
   * Dispatches one generation run per quality group and soft-deletes a group's
   * failed originals once its replacements exist. A throw after an earlier
   * group dispatched reconciles the project from its results; a throw before
   * any dispatch puts the project back where it was.
   */
  private async dispatchRetryGroups(input: {
    failedClipCount: number;
    identity: AgentClipperRunIdentity | undefined;
    mode: ClipperResultMode;
    organizationId: string;
    project: ClipperProjectDocument;
    projectId: string;
    provider: SupportedAvatarVideoProviderName;
    qualityGroups: Map<ClipperResultAvatarQuality, FailedClipperResult[]>;
    reference: ResolvedClipperReference;
    runReferences: readonly ClipperGenerationReference[];
    userId: string;
  }): Promise<ClipperGenerationJobResult> {
    const { identity, organizationId, project, projectId } = input;
    const generated: ClipperGenerationJobResult = {
      clipperResultIds: [],
      providerJobIds: [],
      queuedClipCount: 0,
    };
    let completedClipCount = 0;
    let isAnyGroupDispatched = false;
    try {
      for (const [quality, group] of input.qualityGroups) {
        const groupResult = await this.clipperGenerationService.generateClips({
          ...clipperGenerationIdentity(identity),
          ...(quality === 'auto' ? {} : { avatarQuality: quality }),
          highlights: toRetryHighlights(group),
          hookApprovalRequired: false,
          mode: input.mode,
          orgId: organizationId,
          projectId,
          provider: input.provider,
          ...(input.reference.referenceImageUrl
            ? { referenceImageUrl: input.reference.referenceImageUrl }
            : {}),
          ...(input.reference.application
            ? { referenceProvenance: input.reference.application.provenance }
            : {}),
          runReferences: input.runReferences,
          sourceVideoS3Key: project.sourceVideoS3Key,
          sourceVideoUrl: project.sourceVideoUrl,
          transcriptSegments: readTranscriptSegments(
            project.transcriptSegments,
          ),
          transcriptText: project.transcriptText,
          userId: input.userId,
          voiceId: identity?.voiceId,
        });
        generated.clipperResultIds.push(...groupResult.clipperResultIds);
        generated.providerJobIds.push(...groupResult.providerJobIds);
        generated.queuedClipCount += groupResult.queuedClipCount;
        completedClipCount += groupResult.completedClipCount ?? 0;

        if (groupResult.clipperResultIds.length > 0) {
          isAnyGroupDispatched = true;
          await Promise.all(
            group.map((result) =>
              this.clipperResultsService.patch(
                String(result.id),
                { isDeleted: true },
                [],
                organizationId,
              ),
            ),
          );
        }
      }
    } catch (error: unknown) {
      if (isAnyGroupDispatched) {
        await this.clipperProjectsService.reconcileTerminalState(
          projectId,
          organizationId,
        );
      } else {
        await this.clipperProjectsService.patch(
          projectId,
          {
            error: 'Failed clip retry dispatch did not complete.',
            failedClipCount: input.failedClipCount,
            pendingClipCount: 0,
            status: project.status,
          },
          [],
          organizationId,
        );
      }
      throw error;
    }

    if (completedClipCount > 0) {
      generated.completedClipCount = completedClipCount;
    }
    return generated;
  }
}
