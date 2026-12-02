import type { ClipperProjectsService } from '@api/collections/clipper-projects/clipper-projects.service';
import { ClipperClipEditService } from '@api/collections/clipper-projects/services/clipper-clip-edit.service';
import type { ClipperGenerationService } from '@api/collections/clipper-projects/services/clipper-generation.service';
import type { ClipperGenerationDispatchService } from '@api/collections/clipper-projects/services/clipper-generation-dispatch.service';
import type { ClipperProjectIngestionService } from '@api/collections/clipper-projects/services/clipper-project-ingestion.service';
import type { ClipperResultsService } from '@api/collections/clipper-results/clipper-results.service';
import type { OrganizationModuleAccessService } from '@api/common/organization-modules/organization-module-access.service';
import type {
  AgentEndpoint,
  AgentEndpointInvocation,
} from '@api/services/agent-generation-gateway/agent-endpoint.interface';
import type { AgentEndpointInvoker } from '@api/services/agent-generation-gateway/agent-endpoint-invoker.service';
import { AgentClipperToolHandler } from '@api/services/agent-orchestrator/tools/agent-clipper-tool-handler.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { delegateFindOneSelect } from '@api-test/mocks/service.mocks';
import type { LoggerService } from '@libs/logger/logger.service';
import { ForbiddenException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ctx = {
  organizationId: 'org-1',
  userId: 'user-1',
} as ToolExecutionContext;

const PROJECT = {
  highlights: [
    {
      clip_type: 'story',
      end_time: 30,
      id: 'highlight-1',
      script: 'We almost shut the company down.',
      start_time: 10,
      summary: 'Why this works',
      title: 'The turnaround',
      virality_score: 88,
    },
  ],
  id: 'project-1',
  status: 'completed',
  organizationId: 'org-1',
  source: { durationSeconds: 120 },
  sourceVideoS3Key: 'sources/project-1.mp4',
  transcriptSegments: [
    { end: 12, start: 10, text: 'We almost shut the company down.' },
    { end: 18, start: 12, text: 'Then one customer changed everything.' },
    { end: 30, start: 20, text: 'Here is exactly what happened next.' },
  ],
};

const RAW_CUT = {
  clipType: 'story',
  endTime: 30,
  id: 'clip-1',
  index: 0,
  ingredientId: 'video-1',
  mode: 'raw-cut',
  organizationId: 'org-1',
  projectId: 'project-1',
  startTime: 10,
  status: 'completed',
  summary: 'The turnaround',
  tags: ['story'],
  title: 'The turnaround',
  viralityScore: 80,
};

/** Still being made, so it has no video in the Library yet. */
const AVATAR = {
  ...RAW_CUT,
  id: 'clip-2',
  ingredientId: null,
  mode: 'avatar',
  status: 'captioning',
};

const LISTED_PROJECTS = [
  {
    createdAt: '2026-12-02T10:00:00.000Z',
    highlights: PROJECT.highlights,
    id: 'project-1',
    name: 'Founder story',
    organizationId: 'org-1',
    progress: 100,
    sourceVideoUrl: 'https://www.youtube.com/watch?v=abc123def45',
    status: 'completed',
  },
  {
    createdAt: '2026-12-01T10:00:00.000Z',
    id: 'project-2',
    organizationId: 'org-1',
    progress: 40,
    status: 'analyzing',
  },
  {
    createdAt: '2026-12-01T09:00:00.000Z',
    id: 'project-other-org',
    organizationId: 'org-2',
    progress: 0,
    status: 'pending',
  },
];

interface Harness {
  admissions: Array<{ moduleId: string; operation: string | undefined }>;
  dispatched: Array<{
    body: Record<string, unknown>;
    organizationId: string;
    projectId: string;
    userId: string;
  }>;
  invocations: Array<{
    endpoint: AgentEndpoint<unknown, unknown>;
    invocation: AgentEndpointInvocation;
  }>;
  isClipperSwitchedOff: { value: boolean };
  generated: Array<{ endTime: number; startTime: number; title: string }>;
  analyzeYoutube: ReturnType<typeof vi.fn>;
  handler: AgentClipperToolHandler;
  patches: Array<{ id: string; patch: Record<string, unknown> }>;
  projectPatches: Array<Record<string, unknown>>;
  queuedCount: { value: number };
  reconciled: string[];
  shouldGenerationFail: { value: boolean };
}

function buildHarness(): Harness {
  const results = [RAW_CUT, AVATAR];
  const generated: Harness['generated'] = [];
  const patches: Harness['patches'] = [];
  const projectPatches: Harness['projectPatches'] = [];
  const queuedCount = { value: 1 };
  const reconciled: string[] = [];
  const shouldGenerationFail = { value: false };
  const admissions: Harness['admissions'] = [];
  const dispatched: Harness['dispatched'] = [];
  const invocations: Harness['invocations'] = [];
  const isClipperSwitchedOff = { value: false };

  const resultsService = {
    findByProject: vi.fn(async (projectId: string, organizationId: string) =>
      results.filter(
        (result) =>
          result.projectId === projectId &&
          result.organizationId === organizationId,
      ),
    ),
    findOne: vi.fn(async (query: { id: string; organizationId: string }) =>
      results.find(
        (result) =>
          result.id === query.id &&
          result.organizationId === query.organizationId,
      ),
    ),
    findOneSelect: delegateFindOneSelect(),
    patch: vi.fn(async (id: string, patch: Record<string, unknown>) => {
      patches.push({ id, patch });
    }),
  } as unknown as ClipperResultsService;

  const projectsService = {
    findAll: vi.fn(
      async (
        query: { where: { organizationId: string } },
        options: { limit: number; page: number },
      ) => {
        const docs = LISTED_PROJECTS.filter(
          (project) => project.organizationId === query.where.organizationId,
        );
        const start = (options.page - 1) * options.limit;
        return {
          docs: docs.slice(start, start + options.limit),
          totalDocs: docs.length,
        };
      },
    ),
    findOne: vi.fn(async (query: { id: string; organizationId: string }) =>
      query.id === PROJECT.id && query.organizationId === PROJECT.organizationId
        ? PROJECT
        : null,
    ),
    findOneSelect: delegateFindOneSelect(),
    patch: vi.fn(async (_id: string, patch: Record<string, unknown>) => {
      projectPatches.push(patch);
    }),
    reconcileTerminalState: vi.fn(async (projectId: string) => {
      reconciled.push(projectId);
    }),
  } as unknown as ClipperProjectsService;

  const generationService = {
    generateClips: vi.fn(
      async (input: {
        highlights: Array<{
          end_time: number;
          start_time: number;
          title: string;
        }>;
      }) => {
        if (shouldGenerationFail.value) {
          throw new Error('Clip generation workflow failed');
        }
        for (const highlight of input.highlights) {
          generated.push({
            endTime: highlight.end_time,
            startTime: highlight.start_time,
            title: highlight.title,
          });
        }
        return {
          clipperResultIds: queuedCount.value > 0 ? ['clip-edited'] : [],
          queuedClipCount: queuedCount.value,
        };
      },
    ),
  } as unknown as ClipperGenerationService;

  const service = new ClipperClipEditService(
    projectsService,
    resultsService,
    generationService,
    { log: vi.fn() } as unknown as LoggerService,
  );
  const analyzeYoutube = vi.fn(async () => ({
    identity: {},
    projectId: 'project-new',
    status: 'pending',
  }));
  const generationDispatchService = {
    generateClips: vi.fn(
      async (
        organizationId: string,
        userId: string,
        projectId: string,
        body: Record<string, unknown>,
      ) => {
        dispatched.push({ body, organizationId, projectId, userId });
        return {
          clipCount: 2,
          clipperResultIds: ['clip-1', 'clip-2'],
          status: 'generating',
        };
      },
    ),
  } as unknown as ClipperGenerationDispatchService;
  const moduleAccess = {
    assertAccess: vi.fn(
      async (_organizationId: string, moduleId: string, operation?: string) => {
        admissions.push({ moduleId, operation });
        if (isClipperSwitchedOff.value)
          throw new ForbiddenException('Clipper is off');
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
        if (isClipperSwitchedOff.value)
          throw new ForbiddenException('Clipper is off');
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
    analyzeYoutube,
    dispatched,
    generated,
    handler: new AgentClipperToolHandler(
      service,
      generationDispatchService,
      { analyzeYoutube } as unknown as ClipperProjectIngestionService,
      invoker,
      moduleAccess,
      projectsService,
    ),
    invocations,
    isClipperSwitchedOff,
    patches,
    projectPatches,
    queuedCount,
    reconciled,
    shouldGenerationFail,
  };
}

describe('AgentClipperToolHandler', () => {
  let harness: Harness;

  beforeEach(() => {
    harness = buildHarness();
  });

  describe('get_clip_context', () => {
    it('returns the clip with the transcript around it', async () => {
      const result = await harness.handler.getClipContext(
        { clipperResultId: 'clip-1' },
        ctx,
      );

      expect(result.success).toBe(true);
      expect(result.data).toMatchObject({
        clip: { clipperResultId: 'clip-1', isEditable: true, startTime: 10 },
        projectId: 'project-1',
        sourceDurationSeconds: 120,
      });
      expect(
        (result.data as { transcript: Array<{ text: string }> }).transcript.map(
          (line) => line.text,
        ),
      ).toEqual([
        'We almost shut the company down.',
        'Then one customer changed everything.',
        'Here is exactly what happened next.',
      ]);
    });

    it('lists the clips of a project and flags the ones that cannot be edited', async () => {
      const result = await harness.handler.getClipContext(
        { projectId: 'project-1' },
        ctx,
      );

      const clips = (
        result.data as {
          clips: Array<{ clipperResultId: string; isEditable: boolean }>;
        }
      ).clips;
      expect(
        clips.map((clip) => [clip.clipperResultId, clip.isEditable]),
      ).toEqual([
        ['clip-1', true],
        ['clip-2', false],
      ]);
    });

    it('shows the project as a card whose finished clips play in the thread', async () => {
      const result = await harness.handler.getClipContext(
        { projectId: 'project-1' },
        ctx,
      );

      expect(result.nextActions).toEqual([
        expect.objectContaining({
          facts: ['2 clips'],
          openHref: '/clipper/project-1',
          previews: [
            {
              caption: 'The turnaround',
              durationSeconds: 20,
              id: 'clip-1',
              media: { ingredientId: 'video-1', kind: 'video' },
            },
            { caption: 'The turnaround', durationSeconds: 20, id: 'clip-2' },
          ],
          projectState: 'completed',
          type: 'studio_project_card',
        }),
      ]);
    });

    it('needs exactly one of clipperResultId or projectId', async () => {
      for (const params of [
        {},
        { clipperResultId: 'clip-1', projectId: 'project-1' },
      ]) {
        const result = await harness.handler.getClipContext(params, ctx);
        expect(result).toMatchObject({ success: false });
        expect(result.error).toContain('exactly one');
      }
    });

    it('cannot read another organization clip', async () => {
      const result = await harness.handler.getClipContext(
        { clipperResultId: 'clip-1' },
        { ...ctx, organizationId: 'org-2' },
      );

      expect(result.success).toBe(false);
      expect(result.data).toBeUndefined();
    });
  });

  describe('start_clip_analysis', () => {
    it('starts the free analysis as the calling organization', async () => {
      const result = await harness.handler.analyzeProject(
        {
          maxClips: 99,
          youtubeUrl: 'https://www.youtube.com/watch?v=abc123def45',
        },
        { ...ctx, brandId: 'brand-1' },
      );

      expect(result).toEqual({
        creditsUsed: 0,
        data: { projectId: 'project-new', status: 'pending' },
        nextActions: [
          expect.objectContaining({
            facts: ['Finding the highlights'],
            openHref: '/clipper/project-new',
            projectState: 'running',
            title: 'Clip project',
          }),
        ],
        success: true,
      });
      expect(harness.analyzeYoutube).toHaveBeenCalledWith(
        {
          brandId: 'brand-1',
          id: 'user-1',
          organizationId: 'org-1',
          userId: 'user-1',
        },
        {
          maxClips: 30,
          youtubeUrl: 'https://www.youtube.com/watch?v=abc123def45',
        },
      );
    });

    it('needs a video link', async () => {
      const result = await harness.handler.analyzeProject({}, ctx);

      expect(result).toMatchObject({
        error: 'youtubeUrl is required',
        success: false,
      });
      expect(harness.analyzeYoutube).not.toHaveBeenCalled();
    });
  });

  describe('run_clipper', () => {
    const editedHighlights = [
      { id: 'highlight-1', summary: 'Why this works', title: 'The turnaround' },
    ];

    it('generates the picked highlights through the clipper route as the calling member', async () => {
      const result = await harness.handler.runClipper(
        {
          editedHighlights,
          mode: 'raw-cut',
          organizationId: 'org-2',
          projectId: 'project-1',
          selectedHighlightIds: ['highlight-1'],
        },
        { ...ctx, brandId: 'brand-1' },
      );

      expect(result).toEqual({
        creditsUsed: 0,
        data: {
          clipCount: 2,
          clipperPath: '/clipper/project-1',
          clipperResultIds: ['clip-1', 'clip-2'],
          projectId: 'project-1',
          status: 'generating',
        },
        nextActions: [
          {
            app: 'clipper',
            ctas: [
              {
                action: 'send_prompt',
                label: 'Check progress',
                payload: {
                  prompt: 'How far along is Clipper project project-1?',
                },
              },
            ],
            facts: ['2 clips queued'],
            id: 'studio-project-clipper-project-1',
            openHref: '/clipper/project-1',
            previewAspect: 'portrait',
            previews: [
              {
                caption: 'The turnaround',
                durationSeconds: 20,
                id: 'highlight-1',
              },
            ],
            projectId: 'project-1',
            projectState: 'running',
            title: 'Clip project',
            type: 'studio_project_card',
          },
        ],
        success: true,
      });
      expect(harness.dispatched).toEqual([
        {
          body: {
            editedHighlights,
            mode: 'raw-cut',
            selectedHighlightIds: ['highlight-1'],
          },
          organizationId: 'org-1',
          projectId: 'project-1',
          userId: 'user-1',
        },
      ]);
      expect(harness.invocations[0]?.endpoint).toMatchObject({
        hasRolesGuard: true,
        organizationModule: { moduleId: 'clipper' },
        originalUrl: '/v1/clipper-projects/project-1/generate',
      });
      expect(harness.invocations[0]?.invocation.principal).toEqual({
        brandId: 'brand-1',
        organizationId: 'org-1',
        userId: 'user-1',
      });
    });

    it('needs a project', async () => {
      const result = await harness.handler.runClipper(
        { editedHighlights, selectedHighlightIds: ['highlight-1'] },
        ctx,
      );

      expect(result).toMatchObject({
        error: 'projectId is required',
        success: false,
      });
      expect(harness.dispatched).toEqual([]);
    });

    it('relays the refusal when the organization cannot use Clipper', async () => {
      harness.isClipperSwitchedOff.value = true;

      const result = await harness.handler.runClipper(
        {
          editedHighlights,
          projectId: 'project-1',
          selectedHighlightIds: ['highlight-1'],
        },
        ctx,
      );

      expect(result).toMatchObject({
        error: 'Clipper is off',
        success: false,
      });
      expect(harness.dispatched).toEqual([]);
    });
  });

  describe('get_clipper_projects', () => {
    it("lists only the calling organization's projects with their Clipper paths", async () => {
      const result = await harness.handler.getProjects({}, ctx);

      expect(result).toEqual({
        creditsUsed: 0,
        data: {
          projects: [
            {
              clipperPath: '/clipper/project-1',
              createdAt: '2026-12-02T10:00:00.000Z',
              highlightCount: 1,
              id: 'project-1',
              name: 'Founder story',
              progress: 100,
              sourceVideoUrl: 'https://www.youtube.com/watch?v=abc123def45',
              status: 'completed',
            },
            {
              clipperPath: '/clipper/project-2',
              createdAt: '2026-12-01T10:00:00.000Z',
              highlightCount: 0,
              id: 'project-2',
              name: null,
              progress: 40,
              sourceVideoUrl: null,
              status: 'analyzing',
            },
          ],
          totalProjects: 2,
        },
        success: true,
      });
      expect(harness.admissions).toEqual([
        { moduleId: 'clipper', operation: 'read' },
      ]);
    });

    it('pages by offset', async () => {
      const result = await harness.handler.getProjects(
        { limit: 1, offset: 1 },
        ctx,
      );

      expect(result.data).toMatchObject({
        projects: [{ id: 'project-2' }],
        totalProjects: 2,
      });
    });

    it('reads nothing when Clipper is switched off', async () => {
      harness.isClipperSwitchedOff.value = true;

      const result = await harness.handler.getProjects({}, ctx);

      expect(result).toMatchObject({
        error: 'Clipper is off',
        success: false,
      });
    });
  });

  describe('get_clip_highlights', () => {
    it('returns the highlights with what was said in each', async () => {
      const result = await harness.handler.getHighlights(
        { projectId: 'project-1' },
        ctx,
      );

      expect(result.data).toEqual({
        highlights: [
          {
            clipType: 'story',
            endTime: 30,
            id: 'highlight-1',
            script: 'We almost shut the company down.',
            startTime: 10,
            title: 'The turnaround',
            viralityScore: 88,
          },
        ],
        projectId: 'project-1',
        status: 'completed',
      });
      expect(result.nextActions).toEqual([
        {
          app: 'clipper',
          facts: ['1 highlight'],
          id: 'studio-project-clipper-project-1',
          openHref: '/clipper/project-1',
          previewAspect: 'portrait',
          previews: [
            {
              caption: 'The turnaround',
              durationSeconds: 20,
              id: 'highlight-1',
            },
          ],
          projectId: 'project-1',
          projectState: 'completed',
          title: 'Clip project',
          type: 'studio_project_card',
        },
      ]);
    });

    it('cannot read another organization project', async () => {
      const result = await harness.handler.getHighlights(
        { projectId: 'project-1' },
        { ...ctx, organizationId: 'org-2' },
      );

      expect(result).toMatchObject({
        error: 'Clip project not found',
        success: false,
      });
    });
  });

  describe('edit_clip', () => {
    it('queues the new window as a new clip and leaves the original alone', async () => {
      const result = await harness.handler.editClip(
        { clipperResultId: 'clip-1', startTime: 12, endTime: 30 },
        ctx,
      );

      expect(result).toMatchObject({
        creditsUsed: 0,
        data: {
          clipperResultId: 'clip-edited',
          duration: 18,
          editedFromClipperResultId: 'clip-1',
          endTime: 30,
          startTime: 12,
          status: 'extracting',
        },
        success: true,
      });
      expect(harness.generated).toEqual([
        { endTime: 30, startTime: 12, title: 'The turnaround (edited)' },
      ]);
      expect(harness.patches).toEqual([
        {
          id: 'clip-edited',
          patch: { editedFromClipperResultId: 'clip-1' },
        },
      ]);
      expect(harness.projectPatches).toEqual([
        { error: null, status: 'generating', terminalAt: null },
      ]);
    });

    it('rejects a call that changes nothing', async () => {
      const result = await harness.handler.editClip(
        { clipperResultId: 'clip-1' },
        ctx,
      );

      expect(result.success).toBe(false);
      expect(result.error).toContain('startTime, endTime or title');
      expect(harness.generated).toEqual([]);
    });

    it('rejects times that are not numbers instead of ignoring them', async () => {
      const result = await harness.handler.editClip(
        { clipperResultId: 'clip-1', startTime: '12' },
        ctx,
      );

      expect(result.error).toBe('startTime must be a number of seconds');
      expect(harness.generated).toEqual([]);
    });

    it('requires a clip id', async () => {
      const result = await harness.handler.editClip({ startTime: 12 }, ctx);

      expect(result.error).toBe('clipperResultId is required');
    });

    it('relays the reason when the planner refuses an avatar clip', async () => {
      const result = await harness.handler.editClip(
        { clipperResultId: 'clip-2', endTime: 28 },
        ctx,
      );

      expect(result.success).toBe(false);
      expect(result.error).toContain('Only raw-cut clips can be edited');
      expect(harness.generated).toEqual([]);
      expect(harness.projectPatches).toEqual([]);
    });

    it('relays the reason when a window has no speech', async () => {
      const result = await harness.handler.editClip(
        { clipperResultId: 'clip-1', startTime: 60, endTime: 90 },
        ctx,
      );

      expect(result.error).toContain('Nobody speaks');
      expect(harness.generated).toEqual([]);
    });

    it('does not edit another organization clip', async () => {
      const result = await harness.handler.editClip(
        { clipperResultId: 'clip-1', endTime: 28 },
        { ...ctx, organizationId: 'org-2' },
      );

      expect(result.success).toBe(false);
      expect(harness.generated).toEqual([]);
    });

    it('puts the project back to its finished state when generation throws', async () => {
      harness.shouldGenerationFail.value = true;

      await expect(
        harness.handler.editClip(
          { clipperResultId: 'clip-1', endTime: 28 },
          ctx,
        ),
      ).rejects.toThrow('Clip generation workflow failed');

      expect(harness.reconciled).toEqual(['project-1']);
      expect(harness.patches).toEqual([]);
    });

    it('says the original is unchanged when nothing could be queued', async () => {
      harness.queuedCount.value = 0;

      const result = await harness.handler.editClip(
        { clipperResultId: 'clip-1', endTime: 28 },
        ctx,
      );

      expect(result.success).toBe(false);
      expect(result.error).toContain('original clip is unchanged');
      expect(harness.patches).toEqual([]);
    });
  });
});
