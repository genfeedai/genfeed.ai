import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { ClipperProjectsService } from '@api/collections/clipper-projects/clipper-projects.service';
import { GenerateClipsDto } from '@api/collections/clipper-projects/dto/generate-clips.dto';
import type { ClipperProjectDocument } from '@api/collections/clipper-projects/schemas/clipper-project.schema';
import { ClipperClipEditService } from '@api/collections/clipper-projects/services/clipper-clip-edit.service';
import { ClipperGenerationDispatchService } from '@api/collections/clipper-projects/services/clipper-generation-dispatch.service';
import { ClipperProjectIngestionService } from '@api/collections/clipper-projects/services/clipper-project-ingestion.service';
import { OrganizationModuleAccessService } from '@api/common/organization-modules/organization-module-access.service';
import { AgentEndpointInvoker } from '@api/services/agent-generation-gateway/agent-endpoint-invoker.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import {
  readOptionalNumber,
  readOptionalString,
} from '@api/services/agent-orchestrator/tools/agent-tool-parameter-readers';
import {
  buildStudioProjectCard,
  countLabel,
  studioProjectPath,
} from '@api/services/agent-orchestrator/utils/studio-project-card.util';
import {
  type AgentStudioProjectCardAction,
  type AgentStudioProjectPreview,
  type AgentStudioProjectState,
  type AgentToolResult,
  CLIPPER_PROJECT_STATUSES,
  CLIPPER_TERMINAL_STATUSES,
  type ClipperProjectStatus,
  type IClipperClipSummary,
} from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import { HttpException, Injectable } from '@nestjs/common';

function toClipperUser(ctx: ToolExecutionContext): AuthenticatedUser {
  return {
    brandId: ctx.brandId ?? ctx.validatedScope?.brandId ?? '',
    id: ctx.userId,
    organizationId: ctx.organizationId,
    userId: ctx.userId,
  };
}

const MAX_PROJECT_LIST_LIMIT = 50;
const DEFAULT_PROJECT_LIST_LIMIT = 10;
/** The body fields `POST /clipper-projects/:projectId/generate` accepts. */
const GENERATE_BODY_KEYS = [
  'avatarId',
  'avatarProvider',
  'editedHighlights',
  'mode',
  'selectedHighlightIds',
  'voiceId',
] as const;

function clipperPath(projectId: string): string {
  return studioProjectPath('clipper', projectId);
}

const PROJECT_STATES: Record<ClipperProjectStatus, AgentStudioProjectState> = {
  analyzed: 'draft',
  analyzing: 'running',
  captioning: 'running',
  clipping: 'running',
  completed: 'completed',
  draft: 'draft',
  failed: 'failed',
  generating: 'running',
  pending: 'running',
  'partially-completed': 'completed',
  transcribing: 'running',
};

interface ClipperCardInput {
  /** The clips made so far; they replace the highlights in the strip. */
  clips?: readonly IClipperClipSummary[];
  facts?: string[];
  highlightIds?: readonly string[];
  name?: string | null;
  project?: ClipperProjectDocument | null;
  projectId: string;
  /** The project's status; an unknown value reads as still running. */
  status: string;
}

/**
 * The thread card for a Clipper project: one portrait tile per highlight (or
 * per picked highlight once clips are made) and the follow-up for its stage.
 */
function clipperProjectCard(
  input: ClipperCardInput,
): AgentStudioProjectCardAction {
  const status: ClipperProjectStatus =
    CLIPPER_PROJECT_STATUSES.find((known) => known === input.status) ??
    'pending';
  const state = PROJECT_STATES[status];
  const picked = input.highlightIds ? new Set(input.highlightIds) : null;
  const highlights = (input.project?.highlights ?? []).filter(
    (highlight) => !picked || picked.has(highlight.id),
  );
  const isAnalyzed = status === 'analyzed';
  return buildStudioProjectCard({
    app: 'clipper',
    facts: [
      ...(input.facts ?? []),
      ...(status === 'partially-completed' ? ['Some clips failed'] : []),
    ],
    followUps: isAnalyzed
      ? [
          {
            label: 'Make the clips',
            prompt: `Make clips from the best highlights of Clipper project ${input.projectId}.`,
          },
        ]
      : state === 'running'
        ? [
            {
              label: 'Check progress',
              prompt: `How far along is Clipper project ${input.projectId}?`,
            },
          ]
        : [],
    previewAspect: 'portrait',
    previews: input.clips
      ? input.clips.map(clipPreview)
      : highlights.map((highlight) => ({
          caption: highlight.title,
          durationSeconds: Math.max(
            0,
            highlight.end_time - highlight.start_time,
          ),
          id: highlight.id,
        })),
    projectId: input.projectId,
    projectState: state,
    title: input.name || input.project?.name || 'Clip project',
  });
}

/**
 * One made clip in the strip. A clip that finished and reached the Library
 * carries its video, so the card can play it; the viewer fetches its own
 * short-lived grant, so the card never holds a media URL.
 */
function clipPreview(clip: IClipperClipSummary): AgentStudioProjectPreview {
  const isPlayable =
    clip.ingredientId !== null &&
    CLIPPER_TERMINAL_STATUSES.some(
      (status) => status !== 'failed' && status === clip.status,
    );
  return {
    caption: clip.title,
    ...(clip.duration === null ? {} : { durationSeconds: clip.duration }),
    id: clip.clipperResultId,
    ...(isPlayable && clip.ingredientId
      ? { media: { ingredientId: clip.ingredientId, kind: 'video' as const } }
      : {}),
  };
}

function failure(error: string): AgentToolResult {
  return { creditsUsed: 0, error, success: false };
}

/** A time the caller sent but that is not a number is refused, not ignored. */
function readTime(
  value: unknown,
  name: string,
): { error?: string; value?: number } {
  if (value === undefined || value === null) return {};
  const time = readOptionalNumber(value);
  return time === undefined
    ? { error: `${name} must be a number of seconds` }
    : { value: time };
}

/**
 * `edit_clip`: re-cuts a finished raw-cut clip to a new window of its source
 * video. The original stays; the edit is queued as a new version, with its
 * captions rebuilt from the transcript for the new window.
 * `get_clip_context`: the read the agent does first, a clip and the transcript
 * around it, or the clips of a project.
 * `start_clip_analysis`: starts a free analysis of a YouTube video (audio,
 * transcript, highlights); `get_clip_highlights` reads what it found.
 * `run_clipper`: generates clips from the highlights the user picked, through
 * the same admission and validation as `POST /clipper-projects/:id/generate`;
 * avatar clips hold their own credits there. `get_clipper_projects` lists the
 * organization's clip projects. Both return the project's `/clipper` path.
 */
@Traced()
@Injectable()
export class AgentClipperToolHandler {
  constructor(
    private readonly clipEditService: ClipperClipEditService,
    private readonly generationDispatchService: ClipperGenerationDispatchService,
    private readonly ingestionService: ClipperProjectIngestionService,
    private readonly invoker: AgentEndpointInvoker,
    private readonly moduleAccess: OrganizationModuleAccessService,
    private readonly projectsService: ClipperProjectsService,
  ) {}

  async runClipper(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const projectId = readOptionalString(params.projectId)?.trim();
    if (!projectId) return failure('projectId is required');

    const body: Record<string, unknown> = {};
    for (const key of GENERATE_BODY_KEYS) {
      if (params[key] !== undefined && params[key] !== null) {
        body[key] = params[key];
      }
    }
    const user = toClipperUser(ctx);

    try {
      const result = await this.invoker.invoke<
        GenerateClipsDto,
        Awaited<ReturnType<ClipperGenerationDispatchService['generateClips']>>
      >(
        {
          dto: GenerateClipsDto,
          handle: ({ dto, user: caller }) =>
            this.generationDispatchService.generateClips(
              caller.organizationId,
              caller.userId ?? caller.id,
              projectId,
              dto,
            ),
          hasCreditsInterceptor: false,
          hasRolesGuard: true,
          isSubscriptionCheckSkipped: true,
          organizationModule: { moduleId: 'clipper' },
          originalUrl: `/v1/clipper-projects/${projectId}/generate`,
          params: { projectId },
        },
        {
          body,
          principal: {
            ...(user.brandId ? { brandId: user.brandId } : {}),
            organizationId: ctx.organizationId,
            userId: ctx.userId,
          },
        },
      );
      const project = await this.projectsService.findOne({
        id: projectId,
        isDeleted: false,
        organizationId: ctx.organizationId,
      });
      const selectedIds = Array.isArray(params.selectedHighlightIds)
        ? params.selectedHighlightIds.filter(
            (id): id is string => typeof id === 'string',
          )
        : [];
      return {
        creditsUsed: 0,
        data: { ...result, clipperPath: clipperPath(projectId), projectId },
        nextActions: [
          clipperProjectCard({
            facts: [`${countLabel(result.clipCount, 'clip')} queued`],
            ...(selectedIds.length > 0 ? { highlightIds: selectedIds } : {}),
            project,
            projectId,
            status: result.status,
          }),
        ],
        success: true,
      };
    } catch (error: unknown) {
      if (error instanceof HttpException) return failure(error.message);
      throw error;
    }
  }

  async getProjects(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    try {
      await this.moduleAccess.assertAccess(
        ctx.organizationId,
        'clipper',
        'read',
      );
    } catch (error: unknown) {
      if (error instanceof HttpException) return failure(error.message);
      throw error;
    }

    const requestedLimit = readOptionalNumber(params.limit);
    const limit =
      requestedLimit === undefined
        ? DEFAULT_PROJECT_LIST_LIMIT
        : Math.min(
            Math.max(Math.floor(requestedLimit), 1),
            MAX_PROJECT_LIST_LIMIT,
          );
    const offset = Math.max(
      Math.floor(readOptionalNumber(params.offset) ?? 0),
      0,
    );
    const brandId = toClipperUser(ctx).brandId;
    const result = await this.projectsService.findAll(
      {
        orderBy: { createdAt: -1 },
        where: {
          isDeleted: false,
          organizationId: ctx.organizationId,
          // A brand's list also shows org-wide projects that have no brand.
          ...(brandId ? { OR: [{ brandId: null }, { brandId }] } : {}),
        },
      },
      { limit, page: Math.floor(offset / limit) + 1, pagination: true },
      false,
    );

    return {
      creditsUsed: 0,
      data: {
        projects: result.docs.map((project) => ({
          clipperPath: clipperPath(project.id),
          createdAt: project.createdAt,
          highlightCount: project.highlights?.length ?? 0,
          id: project.id,
          name: project.name ?? null,
          progress: project.progress ?? null,
          sourceVideoUrl: project.sourceVideoUrl ?? null,
          status: project.status,
        })),
        totalProjects: result.totalDocs,
      },
      success: true,
    };
  }

  async analyzeProject(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const youtubeUrl = readOptionalString(params.youtubeUrl);
    if (!youtubeUrl) return failure('youtubeUrl is required');

    try {
      const maxClips = readOptionalNumber(params.maxClips);
      const minViralityScore = readOptionalNumber(params.minViralityScore);
      const language = readOptionalString(params.language);
      const name = readOptionalString(params.name);
      const result = await this.ingestionService.analyzeYoutube(
        toClipperUser(ctx),
        {
          youtubeUrl,
          ...(language ? { language } : {}),
          ...(maxClips !== undefined
            ? { maxClips: Math.min(30, Math.max(1, Math.round(maxClips))) }
            : {}),
          ...(minViralityScore !== undefined
            ? {
                minViralityScore: Math.min(100, Math.max(0, minViralityScore)),
              }
            : {}),
          ...(name ? { name } : {}),
        },
      );
      return {
        creditsUsed: 0,
        data: { projectId: result.projectId, status: result.status },
        nextActions: [
          clipperProjectCard({
            facts: ['Finding the highlights'],
            name: name ?? null,
            projectId: result.projectId,
            status: result.status,
          }),
        ],
        success: true,
      };
    } catch (error: unknown) {
      if (error instanceof HttpException) return failure(error.message);
      throw error;
    }
  }

  async getHighlights(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const projectId = readOptionalString(params.projectId);
    if (!projectId) return failure('projectId is required');

    const project = await this.projectsService.findOne({
      id: projectId,
      isDeleted: false,
      organizationId: ctx.organizationId,
    });
    if (!project) return failure('Clip project not found');

    return {
      creditsUsed: 0,
      data: {
        highlights: (project.highlights ?? []).map((highlight) => ({
          clipType: highlight.clip_type,
          endTime: highlight.end_time,
          id: highlight.id,
          script: highlight.script ?? null,
          startTime: highlight.start_time,
          title: highlight.title,
          viralityScore: highlight.virality_score,
        })),
        projectId,
        status: project.status,
      },
      nextActions: [
        clipperProjectCard({
          facts: [countLabel(project.highlights?.length ?? 0, 'highlight')],
          project,
          projectId,
          status: project.status,
        }),
      ],
      success: true,
    };
  }

  async getClipContext(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const clipperResultId = readOptionalString(params.clipperResultId);
    const projectId = readOptionalString(params.projectId);
    if (Boolean(clipperResultId) === Boolean(projectId)) {
      return failure('Pass exactly one of clipperResultId or projectId');
    }

    try {
      if (clipperResultId) {
        const data = await this.clipEditService.getClipContext(
          ctx.organizationId,
          clipperResultId,
        );
        return { creditsUsed: 0, data: { ...data }, success: true };
      }
      const data = await this.clipEditService.listProjectClips(
        ctx.organizationId,
        projectId ?? '',
      );
      const project = await this.projectsService.findOne({
        id: data.projectId,
        isDeleted: false,
        organizationId: ctx.organizationId,
      });
      return {
        creditsUsed: 0,
        data: { ...data },
        ...(project
          ? {
              nextActions: [
                clipperProjectCard({
                  clips: data.clips,
                  facts: [countLabel(data.clips.length, 'clip')],
                  project,
                  projectId: data.projectId,
                  status: project.status,
                }),
              ],
            }
          : {}),
        success: true,
      };
    } catch (error: unknown) {
      if (error instanceof HttpException) return failure(error.message);
      throw error;
    }
  }

  async editClip(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const clipperResultId = readOptionalString(params.clipperResultId);
    if (!clipperResultId) return failure('clipperResultId is required');

    const start = readTime(params.startTime, 'startTime');
    const end = readTime(params.endTime, 'endTime');
    if (start.error) return failure(start.error);
    if (end.error) return failure(end.error);

    const title = readOptionalString(params.title);
    if (start.value === undefined && end.value === undefined && !title) {
      return failure('Say what to change: startTime, endTime or title');
    }

    try {
      const edit = await this.clipEditService.editClip(
        ctx.organizationId,
        ctx.userId,
        {
          clipperResultId,
          ...(end.value !== undefined ? { endTime: end.value } : {}),
          ...(start.value !== undefined ? { startTime: start.value } : {}),
          ...(title ? { title } : {}),
        },
      );
      return {
        creditsUsed: 0,
        data: { ...edit },
        success: true,
      };
    } catch (error: unknown) {
      if (error instanceof HttpException) return failure(error.message);
      throw error;
    }
  }
}
