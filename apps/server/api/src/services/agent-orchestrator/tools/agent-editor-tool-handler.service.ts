import { CreateEditorProjectDto } from '@api/collections/editor-projects/dto/create-editor-project.dto';
import { EditorProjectsService } from '@api/collections/editor-projects/editor-projects.service';
import type { EditorProjectDocument } from '@api/collections/editor-projects/schemas/editor-project.schema';
import { EditorProjectDraftService } from '@api/collections/editor-projects/services/editor-project-draft.service';
import { EditorRenderService } from '@api/collections/editor-projects/services/editor-render.service';
import { OrganizationModuleAccessService } from '@api/common/organization-modules/organization-module-access.service';
import type { AgentEndpointPrincipal } from '@api/services/agent-generation-gateway/agent-endpoint.interface';
import { AgentEndpointInvoker } from '@api/services/agent-generation-gateway/agent-endpoint-invoker.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import {
  readOptionalNumber,
  readOptionalString,
} from '@api/services/agent-orchestrator/tools/agent-tool-parameter-readers';
import {
  buildStudioProjectCard,
  countLabel,
  formatStudioDuration,
  studioProjectPath,
} from '@api/services/agent-orchestrator/utils/studio-project-card.util';
import {
  EditorProjectStatus,
  EditorTrackType,
  IngredientFormat,
} from '@genfeedai/contracts';
import type {
  AgentStudioProjectCardAction,
  AgentStudioProjectPreview,
  AgentStudioProjectState,
  AgentToolResult,
} from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import { ConflictException, HttpException, Injectable } from '@nestjs/common';

const MAX_LIST_LIMIT = 100;
const DEFAULT_LIST_LIMIT = 10;
const DEFAULT_FPS = 30;

const PROJECT_STATES: Record<EditorProjectStatus, AgentStudioProjectState> = {
  [EditorProjectStatus.CANCELLED]: 'cancelled',
  [EditorProjectStatus.COMPLETED]: 'completed',
  [EditorProjectStatus.DRAFT]: 'draft',
  [EditorProjectStatus.FAILED]: 'failed',
  [EditorProjectStatus.RENDERING]: 'running',
};

/** The render route takes no body; the descriptor still needs a DTO type. */
class EditorRenderBodyDto {}

function failure(error: string): AgentToolResult {
  return { creditsUsed: 0, error, success: false };
}

function editorPath(projectId: string): string {
  return studioProjectPath('editor', projectId);
}

function readCount(value: unknown, fallback: number, maximum: number): number {
  const count = readOptionalNumber(value);
  if (count === undefined) return fallback;
  return Math.min(Math.max(Math.floor(count), 1), maximum);
}

function summarizeProject(project: EditorProjectDocument) {
  const tracks = Array.isArray(project.tracks) ? project.tracks : [];
  return {
    clipCount: tracks.reduce(
      (count, track) => count + (track.clips?.length ?? 0),
      0,
    ),
    editorPath: editorPath(project.id),
    id: project.id,
    name: typeof project.name === 'string' ? project.name : 'Untitled Project',
    renderedVideoId: project.renderedVideoId ?? null,
    status: project.status ?? null,
    totalDurationFrames: project.totalDurationFrames ?? null,
    updatedAt: project.updatedAt,
  };
}

function projectState(project: EditorProjectDocument): AgentStudioProjectState {
  return project.status ? PROJECT_STATES[project.status] : 'draft';
}

/**
 * A finished export is the cut itself, trimmed and in order, so the card plays
 * it in one tile instead of each clip's whole source video.
 */
function exportPreview(
  project: EditorProjectDocument,
  state: AgentStudioProjectState,
  durationSeconds: number,
): AgentStudioProjectPreview[] | null {
  if (state !== 'completed' || !project.renderedVideoId) return null;
  return [
    {
      caption: 'Final cut',
      ...(durationSeconds > 0 ? { durationSeconds } : {}),
      id: 'export',
      media: { ingredientId: project.renderedVideoId, kind: 'video' },
    },
  ];
}

/**
 * The thread card for an Editor project: one tile per video clip in timeline
 * order (or the finished export once there is one), its length, and the
 * follow-up that fits its state.
 */
function editorProjectCard(
  project: EditorProjectDocument,
  state: AgentStudioProjectState = projectState(project),
): AgentStudioProjectCardAction {
  const fps = project.settings?.fps || DEFAULT_FPS;
  const clips = (project.tracks ?? [])
    .filter((track) => track.type === EditorTrackType.VIDEO)
    .flatMap((track) => track.clips ?? [])
    .sort((first, second) => first.startFrame - second.startFrame);
  const totalFrames = project.totalDurationFrames ?? 0;
  const name = summarizeProject(project).name;
  // Each tile plays its clip's source video or still in the thread.
  const clipPreviews: AgentStudioProjectPreview[] = clips.map(
    (clip, index) => ({
      durationSeconds: clip.durationFrames / fps,
      id: clip.id || `clip-${index}`,
      ...(clip.ingredientId
        ? {
            media: {
              ingredientId: clip.ingredientId,
              kind:
                clip.mediaType === 'image'
                  ? ('image' as const)
                  : ('video' as const),
            },
          }
        : {}),
    }),
  );
  return buildStudioProjectCard({
    app: 'editor',
    facts: [
      countLabel(clips.length, 'clip'),
      totalFrames > 0 ? formatStudioDuration(totalFrames / fps) : '',
    ],
    followUps:
      state === 'running'
        ? [
            {
              label: 'Check the export',
              prompt: `Check the export of Editor project ${project.id}.`,
            },
          ]
        : state === 'completed'
          ? []
          : [
              {
                label: 'Export it',
                prompt: `Export Editor project ${project.id}.`,
              },
            ],
    previewAspect:
      project.settings?.format === IngredientFormat.PORTRAIT
        ? 'portrait'
        : 'landscape',
    previews: exportPreview(project, state, totalFrames / fps) ?? clipPreviews,
    projectId: project.id,
    projectState: state,
    title: name,
  });
}

/**
 * The Studio Editor on the agent, the same four calls MCP has (issue #5461):
 * `open_in_editor` seeds a draft from existing videos, `get_editor_projects`
 * and `get_editor_project` read them back, `start_editor_render` queues the
 * export the Editor's Export button runs. The two writes run through the
 * in-process endpoint invoker, so they pass the same role and module
 * admission as `POST /v1/editor-projects` and `POST /v1/editor-projects/:id/render`.
 * Every result carries the project's `/editor` path, and the writes and the
 * single read add a card that opens the project in the Editor.
 */
@Traced()
@Injectable()
export class AgentEditorToolHandler {
  constructor(
    private readonly draftService: EditorProjectDraftService,
    private readonly editorProjectsService: EditorProjectsService,
    private readonly invoker: AgentEndpointInvoker,
    private readonly moduleAccess: OrganizationModuleAccessService,
    private readonly renderService: EditorRenderService,
  ) {}

  async openInEditor(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const sourceVideoIds = params.sourceVideoIds;
    if (
      !Array.isArray(sourceVideoIds) ||
      sourceVideoIds.length === 0 ||
      sourceVideoIds.some(
        (id) => typeof id !== 'string' || id.trim().length === 0,
      )
    ) {
      return failure('sourceVideoIds must list at least one video id');
    }
    const name = readOptionalString(params.name)?.trim();

    return this.run(async () => {
      const project = await this.invoker.invoke<
        CreateEditorProjectDto,
        EditorProjectDocument
      >(
        {
          dto: CreateEditorProjectDto,
          handle: ({ dto, user }) => this.draftService.create(user, dto),
          hasCreditsInterceptor: false,
          hasRolesGuard: true,
          isSubscriptionCheckSkipped: true,
          organizationModule: { moduleId: 'editor' },
          originalUrl: '/v1/editor-projects',
        },
        {
          body: {
            ...(name ? { name } : {}),
            sourceVideoIds: sourceVideoIds.map((id: string) => id.trim()),
          },
          principal: this.principal(ctx),
        },
      );
      return {
        card: editorProjectCard(project),
        data: summarizeProject(project),
      };
    });
  }

  async getProjects(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    return this.run(async () => {
      await this.moduleAccess.assertAccess(
        ctx.organizationId,
        'editor',
        'read',
      );
      const brandId = this.brandId(ctx);
      const result = await this.editorProjectsService.findAll(
        {
          orderBy: { updatedAt: -1 },
          where: {
            ...(brandId ? { brandId } : {}),
            isDeleted: false,
            organizationId: ctx.organizationId,
          },
        },
        {
          limit: readCount(params.limit, DEFAULT_LIST_LIMIT, MAX_LIST_LIMIT),
          page: readCount(params.page, 1, Number.MAX_SAFE_INTEGER),
          pagination: true,
        },
        false,
      );
      return {
        data: {
          projects: result.docs.map(summarizeProject),
          totalProjects: result.totalDocs,
        },
      };
    });
  }

  async getProject(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const projectId = readOptionalString(params.projectId)?.trim();
    if (!projectId) return failure('projectId is required');

    return this.run(async () => {
      await this.moduleAccess.assertAccess(
        ctx.organizationId,
        'editor',
        'read',
      );
      // Org-scoped like GET /editor-projects/:id: a project made under one
      // brand still opens from another brand of the same organization.
      const project = await this.editorProjectsService.findOne({
        id: projectId,
        isDeleted: false,
        organizationId: ctx.organizationId,
      });
      if (!project) throw new HttpException('Editor project not found', 404);
      return {
        card: editorProjectCard(project),
        data: {
          ...summarizeProject(project),
          tracks: (project.tracks ?? []).map((track) => ({
            clips: (track.clips ?? []).map((clip) => ({
              durationFrames: clip.durationFrames,
              ingredientId: clip.ingredientId ?? null,
              startFrame: clip.startFrame,
            })),
            name: track.name,
            type: track.type,
          })),
        },
      };
    });
  }

  async startRender(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const projectId = readOptionalString(params.projectId)?.trim();
    if (!projectId) return failure('projectId is required');

    return this.run(async () => {
      let rendered: EditorProjectDocument | undefined;
      const result = await this.invoker.invoke<
        EditorRenderBodyDto,
        { status: string }
      >(
        {
          dto: EditorRenderBodyDto,
          handle: async ({ user }) => {
            const project = await this.editorProjectsService.findForRender(
              projectId,
              user.organizationId,
            );
            if (project.config?.composition) {
              throw new ConflictException(
                'Use the composition retry action to retry this render.',
              );
            }
            rendered = project;
            return this.renderService.render(
              projectId,
              user.organizationId,
              user,
            );
          },
          hasCreditsInterceptor: false,
          hasRolesGuard: true,
          isSubscriptionCheckSkipped: true,
          organizationModule: { moduleId: 'editor' },
          originalUrl: `/v1/editor-projects/${projectId}/render`,
          params: { id: projectId },
        },
        { body: {}, principal: this.principal(ctx) },
      );
      return {
        ...(rendered ? { card: editorProjectCard(rendered, 'running') } : {}),
        data: {
          editorPath: editorPath(projectId),
          projectId,
          status: result.status,
        },
      };
    });
  }

  private brandId(ctx: ToolExecutionContext): string | undefined {
    return ctx.brandId ?? ctx.validatedScope?.brandId ?? undefined;
  }

  private principal(ctx: ToolExecutionContext): AgentEndpointPrincipal {
    const brandId = this.brandId(ctx);
    return {
      ...(brandId ? { brandId } : {}),
      organizationId: ctx.organizationId,
      userId: ctx.userId,
    };
  }

  /** A refusal the HTTP route would answer becomes a failed tool result. */
  private async run(
    work: () => Promise<{
      card?: AgentStudioProjectCardAction;
      data: Record<string, unknown>;
    }>,
  ): Promise<AgentToolResult> {
    try {
      const { card, data } = await work();
      return {
        creditsUsed: 0,
        data,
        ...(card ? { nextActions: [card] } : {}),
        success: true,
      };
    } catch (error: unknown) {
      if (error instanceof HttpException) return failure(error.message);
      throw error;
    }
  }
}
