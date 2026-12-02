import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import type { EditorProjectsService } from '@api/collections/editor-projects/editor-projects.service';
import type { EditorProjectDocument } from '@api/collections/editor-projects/schemas/editor-project.schema';
import type { EditorProjectDraftService } from '@api/collections/editor-projects/services/editor-project-draft.service';
import type { EditorRenderService } from '@api/collections/editor-projects/services/editor-render.service';
import type { OrganizationModuleAccessService } from '@api/common/organization-modules/organization-module-access.service';
import type {
  AgentEndpoint,
  AgentEndpointInvocation,
} from '@api/services/agent-generation-gateway/agent-endpoint.interface';
import type { AgentEndpointInvoker } from '@api/services/agent-generation-gateway/agent-endpoint-invoker.service';
import { AgentEditorToolHandler } from '@api/services/agent-orchestrator/tools/agent-editor-tool-handler.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import {
  EditorProjectStatus,
  EditorTrackType,
  IngredientFormat,
} from '@genfeedai/contracts';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ctx = {
  brandId: 'brand-1',
  organizationId: 'org-1',
  userId: 'user-1',
} as ToolExecutionContext;

const UPDATED_AT = new Date('2026-12-02T10:00:00.000Z');

function project(
  id: string,
  organizationId: string,
  overrides: Partial<EditorProjectDocument> = {},
): EditorProjectDocument {
  return {
    brandId: 'brand-1',
    config: {},
    createdAt: UPDATED_AT,
    id,
    isDeleted: false,
    name: `Project ${id}`,
    organizationId,
    renderedVideoId: null,
    status: EditorProjectStatus.DRAFT,
    totalDurationFrames: 240,
    tracks: [
      {
        clips: [
          { durationFrames: 150, ingredientId: 'video-1', startFrame: 0 },
          { durationFrames: 90, ingredientId: 'video-2', startFrame: 150 },
        ],
        id: 'track-1',
        isLocked: false,
        isMuted: false,
        name: 'Video 1',
        type: EditorTrackType.VIDEO,
        volume: 100,
      },
    ],
    updatedAt: UPDATED_AT,
    userId: 'user-1',
    ...overrides,
  } as EditorProjectDocument;
}

interface Harness {
  admissions: Array<{ moduleId: string; operation: string | undefined }>;
  created: Array<{ body: Record<string, unknown>; user: AuthenticatedUser }>;
  handler: AgentEditorToolHandler;
  invocations: Array<{
    endpoint: AgentEndpoint<unknown, unknown>;
    invocation: AgentEndpointInvocation;
  }>;
  isEditorSwitchedOff: { value: boolean };
  projects: EditorProjectDocument[];
  rendered: Array<{ organizationId: string; projectId: string }>;
}

function buildHarness(): Harness {
  const admissions: Harness['admissions'] = [];
  const created: Harness['created'] = [];
  const invocations: Harness['invocations'] = [];
  const rendered: Harness['rendered'] = [];
  const isEditorSwitchedOff = { value: false };
  const projects = [
    project('project-1', 'org-1'),
    project('project-2', 'org-1', {
      renderedVideoId: 'video-9',
      status: EditorProjectStatus.COMPLETED,
    }),
    project('project-composition', 'org-1', {
      config: { composition: { requestId: 'request-1' } },
    }),
    project('project-other-org', 'org-2'),
  ];
  const inOrganization = (id: string, organizationId: string) =>
    projects.find(
      (entry) => entry.id === id && entry.organizationId === organizationId,
    ) ?? null;

  const editorProjectsService = {
    findAll: vi.fn(
      async (
        query: { where: { organizationId: string } },
        options: { limit: number; page: number },
      ) => {
        const docs = projects.filter(
          (entry) => entry.organizationId === query.where.organizationId,
        );
        const start = (options.page - 1) * options.limit;
        return {
          docs: docs.slice(start, start + options.limit),
          totalDocs: docs.length,
        };
      },
    ),
    findForRender: vi.fn(async (id: string, organizationId: string) => {
      const found = inOrganization(id, organizationId);
      if (!found) throw new ForbiddenException('Editor project not found');
      return found;
    }),
    findOne: vi.fn(async (query: { id: string; organizationId: string }) =>
      inOrganization(query.id, query.organizationId),
    ),
  } as unknown as EditorProjectsService;

  const draftService = {
    create: vi.fn(
      async (user: AuthenticatedUser, body: Record<string, unknown>) => {
        created.push({ body, user });
        return project('project-new', user.organizationId, {
          name: typeof body.name === 'string' ? body.name : 'Untitled Project',
        });
      },
    ),
  } as unknown as EditorProjectDraftService;

  const renderService = {
    render: vi.fn(async (projectId: string, organizationId: string) => {
      rendered.push({ organizationId, projectId });
      return { jobId: 'job-1', projectId, status: 'rendering' };
    }),
  } as unknown as EditorRenderService;

  const moduleAccess = {
    assertAccess: vi.fn(
      async (_organizationId: string, moduleId: string, operation?: string) => {
        admissions.push({ moduleId, operation });
        if (isEditorSwitchedOff.value) {
          throw new ForbiddenException('Editor is off');
        }
      },
    ),
  } as unknown as OrganizationModuleAccessService;

  // Stands in for the in-process route: admission by the endpoint's module,
  // then the endpoint's own handler, as the calling member.
  const invoker = {
    invoke: vi.fn(
      async (
        endpoint: AgentEndpoint<unknown, unknown>,
        invocation: AgentEndpointInvocation,
      ) => {
        invocations.push({ endpoint, invocation });
        if (isEditorSwitchedOff.value) {
          throw new ForbiddenException('Editor is off');
        }
        const { brandId = '', organizationId, userId } = invocation.principal;
        return endpoint.handle({
          dto: invocation.body,
          request: {} as never,
          user: { brandId, id: userId, organizationId, userId },
        });
      },
    ),
  } as unknown as AgentEndpointInvoker;

  return {
    admissions,
    created,
    handler: new AgentEditorToolHandler(
      draftService,
      editorProjectsService,
      invoker,
      moduleAccess,
      renderService,
    ),
    invocations,
    isEditorSwitchedOff,
    projects,
    rendered,
  };
}

describe('AgentEditorToolHandler', () => {
  let harness: Harness;

  beforeEach(() => {
    harness = buildHarness();
  });

  describe('open_in_editor', () => {
    it('seeds a draft from the videos in order, as the calling member, and returns its Editor path', async () => {
      const result = await harness.handler.openInEditor(
        { name: '  Launch cut  ', sourceVideoIds: ['video-1', ' video-2 '] },
        ctx,
      );

      expect(result).toEqual({
        creditsUsed: 0,
        data: {
          clipCount: 2,
          editorPath: '/editor/project-new',
          id: 'project-new',
          name: 'Launch cut',
          renderedVideoId: null,
          status: EditorProjectStatus.DRAFT,
          totalDurationFrames: 240,
          updatedAt: UPDATED_AT,
        },
        nextActions: [
          {
            app: 'editor',
            ctas: [
              {
                action: 'send_prompt',
                label: 'Export it',
                payload: { prompt: 'Export Editor project project-new.' },
              },
            ],
            facts: ['2 clips', '0:08'],
            id: 'studio-project-editor-project-new',
            openHref: '/editor/project-new',
            previewAspect: 'landscape',
            previews: [
              {
                durationSeconds: 5,
                id: 'clip-0',
                media: { ingredientId: 'video-1', kind: 'video' },
              },
              {
                durationSeconds: 3,
                id: 'clip-1',
                media: { ingredientId: 'video-2', kind: 'video' },
              },
            ],
            projectId: 'project-new',
            projectState: 'draft',
            title: 'Launch cut',
            type: 'studio_project_card',
          },
        ],
        success: true,
      });
      expect(harness.created).toEqual([
        {
          body: { name: 'Launch cut', sourceVideoIds: ['video-1', 'video-2'] },
          user: {
            brandId: 'brand-1',
            id: 'user-1',
            organizationId: 'org-1',
            userId: 'user-1',
          },
        },
      ]);
      expect(harness.invocations[0]?.endpoint).toMatchObject({
        hasRolesGuard: true,
        organizationModule: { moduleId: 'editor' },
        originalUrl: '/v1/editor-projects',
      });
    });

    it.each([
      [{}],
      [{ sourceVideoIds: [] }],
      [{ sourceVideoIds: ['video-1', ''] }],
    ])('needs at least one video id (%j)', async (params) => {
      const result = await harness.handler.openInEditor(params, ctx);

      expect(result).toMatchObject({
        error: 'sourceVideoIds must list at least one video id',
        success: false,
      });
      expect(harness.created).toEqual([]);
    });

    it('relays the refusal when the organization cannot use the Editor', async () => {
      harness.isEditorSwitchedOff.value = true;

      const result = await harness.handler.openInEditor(
        { sourceVideoIds: ['video-1'] },
        ctx,
      );

      expect(result).toMatchObject({ error: 'Editor is off', success: false });
      expect(harness.created).toEqual([]);
    });
  });

  describe('get_editor_projects', () => {
    it("lists only the calling organization's projects", async () => {
      const result = await harness.handler.getProjects({ limit: 2 }, ctx);

      expect(result.nextActions).toBeUndefined();
      expect(result.data).toMatchObject({
        projects: [
          { editorPath: '/editor/project-1', id: 'project-1' },
          {
            editorPath: '/editor/project-2',
            id: 'project-2',
            renderedVideoId: 'video-9',
            status: EditorProjectStatus.COMPLETED,
          },
        ],
        totalProjects: 3,
      });
      expect(harness.admissions).toEqual([
        { moduleId: 'editor', operation: 'read' },
      ]);
    });

    it('pages', async () => {
      const result = await harness.handler.getProjects(
        { limit: 2, page: 2 },
        ctx,
      );

      expect(result.data).toMatchObject({
        projects: [{ id: 'project-composition' }],
        totalProjects: 3,
      });
    });
  });

  describe('get_editor_project', () => {
    it('returns the clips in timeline order with the Editor path', async () => {
      const result = await harness.handler.getProject(
        { projectId: 'project-1' },
        ctx,
      );

      expect(result.data).toMatchObject({
        clipCount: 2,
        editorPath: '/editor/project-1',
        id: 'project-1',
        tracks: [
          {
            clips: [
              { durationFrames: 150, ingredientId: 'video-1', startFrame: 0 },
              { durationFrames: 90, ingredientId: 'video-2', startFrame: 150 },
            ],
            name: 'Video 1',
            type: EditorTrackType.VIDEO,
          },
        ],
      });
    });

    it('shows a finished project as its export, without offering another', async () => {
      const result = await harness.handler.getProject(
        { projectId: 'project-2' },
        ctx,
      );

      expect(result.nextActions).toEqual([
        expect.objectContaining({
          facts: ['2 clips', '0:08'],
          openHref: '/editor/project-2',
          previews: [
            {
              caption: 'Final cut',
              durationSeconds: 8,
              id: 'export',
              media: { ingredientId: 'video-9', kind: 'video' },
            },
          ],
          projectState: 'completed',
          title: 'Project project-2',
        }),
      ]);
      expect(result.nextActions?.[0]).not.toHaveProperty('ctas');
    });

    it('opens a portrait project with portrait tiles', async () => {
      harness.projects.push(
        project('project-portrait', 'org-1', {
          settings: { fps: 25, format: IngredientFormat.PORTRAIT },
        }),
      );

      const result = await harness.handler.getProject(
        { projectId: 'project-portrait' },
        ctx,
      );

      expect(result.nextActions).toEqual([
        expect.objectContaining({
          facts: ['2 clips', '0:10'],
          previewAspect: 'portrait',
          previews: [
            {
              durationSeconds: 6,
              id: 'clip-0',
              media: { ingredientId: 'video-1', kind: 'video' },
            },
            {
              durationSeconds: 3.6,
              id: 'clip-1',
              media: { ingredientId: 'video-2', kind: 'video' },
            },
          ],
        }),
      ]);
    });

    it('opens a still on the timeline as an image', async () => {
      harness.projects.push(
        project('project-still', 'org-1', {
          tracks: [
            {
              clips: [
                {
                  durationFrames: 90,
                  ingredientId: 'image-1',
                  mediaType: 'image',
                  startFrame: 0,
                },
              ],
              id: 'track-1',
              isLocked: false,
              isMuted: false,
              name: 'Video 1',
              type: EditorTrackType.VIDEO,
              volume: 100,
            },
          ],
        } as Partial<EditorProjectDocument>),
      );

      const result = await harness.handler.getProject(
        { projectId: 'project-still' },
        ctx,
      );

      expect(result.nextActions).toEqual([
        expect.objectContaining({
          previews: [
            {
              durationSeconds: 3,
              id: 'clip-0',
              media: { ingredientId: 'image-1', kind: 'image' },
            },
          ],
        }),
      ]);
    });

    it('cannot read another organization project', async () => {
      const result = await harness.handler.getProject(
        { projectId: 'project-other-org' },
        ctx,
      );

      expect(result).toMatchObject({
        error: 'Editor project not found',
        success: false,
      });
    });
  });

  describe('start_editor_render', () => {
    it('queues the export of a project in the calling organization', async () => {
      const result = await harness.handler.startRender(
        { projectId: 'project-1' },
        ctx,
      );

      expect(result).toEqual({
        creditsUsed: 0,
        data: {
          editorPath: '/editor/project-1',
          projectId: 'project-1',
          status: 'rendering',
        },
        nextActions: [
          expect.objectContaining({
            ctas: [
              {
                action: 'send_prompt',
                label: 'Check the export',
                payload: {
                  prompt: 'Check the export of Editor project project-1.',
                },
              },
            ],
            openHref: '/editor/project-1',
            projectState: 'running',
            title: 'Project project-1',
            type: 'studio_project_card',
          }),
        ],
        success: true,
      });
      expect(harness.rendered).toEqual([
        { organizationId: 'org-1', projectId: 'project-1' },
      ]);
      expect(harness.invocations[0]?.endpoint).toMatchObject({
        organizationModule: { moduleId: 'editor' },
        originalUrl: '/v1/editor-projects/project-1/render',
      });
    });

    it('does not render another organization project', async () => {
      const result = await harness.handler.startRender(
        { projectId: 'project-other-org' },
        ctx,
      );

      expect(result).toMatchObject({ success: false });
      expect(harness.rendered).toEqual([]);
    });

    it('leaves approved compositions to their own retry action', async () => {
      const result = await harness.handler.startRender(
        { projectId: 'project-composition' },
        ctx,
      );

      expect(result).toMatchObject({
        error: new ConflictException(
          'Use the composition retry action to retry this render.',
        ).message,
        success: false,
      });
      expect(harness.rendered).toEqual([]);
    });
  });
});
