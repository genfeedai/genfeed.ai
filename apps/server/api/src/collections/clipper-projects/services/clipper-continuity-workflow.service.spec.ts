import type { ClipperProjectDocument } from '@api/collections/clipper-projects/schemas/clipper-project.schema';
import {
  createClipperWorld,
  ORG,
  OTHER_ORG,
  USER,
} from '@api/collections/clipper-projects/services/clipper.world.testing';
import type { Row } from '@api/shared/testing/in-memory-tables';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';

vi.unmock('@genfeedai/prisma');

const reference = (assetId: string, role: string) => ({
  assetId,
  role,
  url: `https://cdn.test/${assetId}.png`,
});

const REFERENCES = [
  reference('face-1', 'character'),
  reference('mug-1', 'product'),
  reference('look-1', 'style'),
];

function setup(project: Row = {}) {
  const world = createClipperWorld();
  world.addProject('project-1', {
    continuityQaStatus: 'pending',
    readyClipCount: 2,
    status: 'completed',
    workflowExecutionId: 'generation-1',
    ...project,
  });
  world.tables.insert('workflowExecution', {
    id: 'generation-1',
    organizationId: ORG,
    result: { inputValues: { request: { runReferences: REFERENCES } } },
  });
  world.continuity.onModuleInit();
  return {
    ...world,
    queueIfReady: () =>
      world.continuity.queueIfReady(
        world.project() as unknown as ClipperProjectDocument,
      ),
  };
}

function withClips(world: ReturnType<typeof setup>) {
  world.addClip('clip-b', {
    data: { index: 1, videoUrl: 'https://cdn.test/b.mp4' },
  });
  world.addClip('clip-a', {
    data: {
      captionedVideoUrl: 'https://cdn.test/a-captioned.mp4',
      index: 0,
      videoUrl: 'https://cdn.test/a.mp4',
    },
  });
  world.addClip('clip-c', { data: { index: 2 }, status: 'failed' });
}

const dimension = (verdict: string) => ({
  confidence: 0.9,
  summary: verdict,
  verdict,
});

const qaResult = (verdict: string) => ({
  result: {
    continuityQa: {
      clips: [
        {
          character: dimension(verdict),
          clipId: 'workflow-video',
          clipIndex: 0,
          errors: [],
          evidenceFrames: [],
          outfit: dimension('consistent'),
          product: dimension('consistent'),
        },
      ],
      modelKey: 'qa-model',
      schemaVersion: 1,
      status: 'completed',
    },
  },
});

const descriptor = (id: string, qaIndex?: number, url?: string) => ({
  id,
  ...(qaIndex === undefined ? {} : { qaIndex }),
  status: 'completed',
  ...(url ? { videoUrl: url } : {}),
});

describe('ClipperContinuityWorkflowService', () => {
  describe('queueing the check', () => {
    it('queues one check of the clips in order against the brand references', async () => {
      const world = setup();
      withClips(world);

      await expect(world.queueIfReady()).resolves.toBe(true);

      expect(world.queue.jobs).toMatchObject([
        {
          canonicalId: 'clipper.continuity',
          inputValues: {
            baseInput: {
              characterReferenceUrls: ['https://cdn.test/face-1.png'],
              productReferenceUrls: ['https://cdn.test/mug-1.png'],
            },
            clipDescriptors: [
              { id: 'clip-a', qaIndex: 0 },
              { id: 'clip-b', qaIndex: 1 },
              { id: 'clip-c', status: 'failed' },
            ],
            generationWorkflowExecutionId: 'generation-1',
            items: [
              'https://cdn.test/a-captioned.mp4',
              'https://cdn.test/b.mp4',
            ],
            projectId: 'project-1',
            referenceAssetIds: { character: ['face-1'], product: ['mug-1'] },
          },
          jobId: 'clipper-continuity-project-1-generation-1',
          options: {
            dispatchClass: SystemWorkflowDispatchClass.BACKGROUND,
            failureWorkflow: {
              canonicalId: 'clipper.continuity.failure',
              inputValues: { projectId: 'project-1' },
            },
          },
          organizationId: ORG,
          userId: USER,
        },
      ]);
      expect(world.project().continuityQaStatus).toBe('queued');
    });

    it('reads the references a planned run stored on its plan node', async () => {
      const world = setup();
      world.stored('workflowExecution', 'generation-1').result = {};
      world.tables.insert('workflowExecutionNodeResult', {
        executionId: 'generation-1',
        nodeId: 'plan-generation',
        output: { baseInput: { request: { runReferences: REFERENCES } } },
      });
      withClips(world);

      await world.queueIfReady();

      expect(world.queue.jobs[0]?.inputValues).toMatchObject({
        referenceAssetIds: { character: ['face-1'], product: ['mug-1'] },
      });
    });

    it('asks the model for nothing when the run had no references', async () => {
      const world = setup();
      world.stored('workflowExecution', 'generation-1').result = {};
      withClips(world);

      await world.queueIfReady();

      expect(world.queue.jobs[0]?.inputValues).toMatchObject({ items: [] });
    });

    it.each([
      ['has no generation run', { workflowExecutionId: null }],
      ['already has a check', { continuityQaStatus: 'queued' }],
      ['is still generating', { status: 'generating' }],
    ])('queues nothing when the project %s', async (_label, values) => {
      const world = setup(values);
      withClips(world);

      await expect(world.queueIfReady()).resolves.toBe(false);

      expect(world.queue.jobs).toEqual([]);
    });

    it('queues nothing while Clips cannot start work', async () => {
      const world = setup();
      withClips(world);
      world.modules.answers.push(false);

      await expect(world.queueIfReady()).resolves.toBe(false);

      expect(world.statements).toEqual([]);
      expect(world.project().continuityQaStatus).toBe('pending');
    });

    it('gives the claim back when Clips closes during preparation', async () => {
      const world = setup();
      withClips(world);
      world.modules.answers.push(true, false);

      await expect(world.queueIfReady()).resolves.toBe(false);

      expect(world.queue.jobs).toEqual([]);
      expect(world.project().continuityQaStatus).toBe('pending');
    });

    it('gives the claim back and reports a queue failure', async () => {
      const world = setup();
      withClips(world);
      world.queue.onAdd = () => {
        throw new Error('Queue unavailable');
      };

      await expect(world.queueIfReady()).rejects.toThrow('Queue unavailable');

      expect(world.project().continuityQaStatus).toBe('pending');
    });

    it('does not queue twice when another worker claimed first', async () => {
      const world = setup();
      withClips(world);
      world.hooks.onQuery = (statement) => {
        if (statement === 'clipperProject.updateMany') {
          world.project().continuityQaStatus = 'queued';
        }
      };

      await expect(world.queueIfReady()).resolves.toBe(false);

      expect(world.queue.jobs).toEqual([]);
    });

    it('fails when the generation run cannot be found in the organization', async () => {
      const world = setup();
      withClips(world);
      world.stored('workflowExecution', 'generation-1').organizationId =
        OTHER_ORG;

      await expect(world.queueIfReady()).rejects.toThrow(
        'cannot resolve generation execution',
      );
    });

    it('fails when ready clips were counted but none is stored', async () => {
      const world = setup();

      await expect(world.queueIfReady()).rejects.toThrow(
        'no persisted clip results',
      );
    });
  });

  describe('running the check', () => {
    it('marks the check running under its own run', async () => {
      const world = setup({ continuityQaStatus: 'queued' });

      await world.run('clipper.continuity.begin', { projectId: 'project-1' });

      expect(world.project()).toMatchObject({
        continuityQaStatus: 'running',
        continuityWorkflowExecutionId: 'execution-1',
      });
    });

    it('marks it failed', async () => {
      const world = setup({ continuityQaStatus: 'running' });

      await world.run('clipper.continuity.fail', { projectId: 'project-1' });

      expect(world.project().continuityQaStatus).toBe('failed');
    });

    it.each(['clipper.continuity.begin', 'clipper.continuity.fail'])(
      'refuses to rewrite a finished check with %s',
      async (actionId) => {
        const world = setup({ continuityQaStatus: 'completed' });

        await expect(
          world.run(actionId, { projectId: 'project-1' }),
        ).rejects.toThrow('project-1');

        expect(world.project().continuityQaStatus).toBe('completed');
      },
    );

    it.each(['clipper.continuity.begin', 'clipper.continuity.fail'])(
      "leaves another organization's check alone on %s",
      async (actionId) => {
        const world = setup({ continuityQaStatus: 'queued' });

        await expect(
          world.run(
            actionId,
            { projectId: 'project-1' },
            { organizationId: OTHER_ORG },
          ),
        ).rejects.toThrow('project-1');

        expect(world.project().continuityQaStatus).toBe('queued');
      },
    );

    it.each([
      'clipper.continuity.begin',
      'clipper.continuity.fail',
      'clipper.continuity.persist-report',
    ])('refuses a forged actor before %s does anything', async (actionId) => {
      const world = setup({ continuityQaStatus: 'queued' });

      await expect(
        world.run(actionId, {
          projectId: 'project-1',
          userId: 'cuseranother',
        }),
      ).rejects.toThrow('does not match');

      expect(world.statements).toEqual([]);
    });
  });

  describe('saving the report', () => {
    const input = {
      clipDescriptors: [
        descriptor('clip-a', 0, 'https://cdn.test/a.mp4'),
        descriptor('clip-b', 1, 'https://cdn.test/b.mp4'),
        descriptor('clip-c'),
      ],
      generationWorkflowExecutionId: 'generation-1',
      projectId: 'project-1',
      qaBatch: { results: [qaResult('drift'), { result: null }] },
      referenceAssetIds: { character: ['face-1'], product: [] },
    };
    const running = () => {
      const world = setup({ continuityQaStatus: 'running' });
      world.tables.insert('task', {
        decomposition: { steps: 2 },
        id: 'task-1',
        organizationId: ORG,
        projectId: 'project-1',
      });
      world.tables.insert('task', {
        decomposition: {},
        id: 'task-foreign',
        organizationId: OTHER_ORG,
        projectId: 'project-1',
      });
      for (const [id, data] of [
        ['by-run', { workflowExecutionId: 'generation-1' }],
        ['by-project', { clipperProjectId: 'project-1' }],
        ['unrelated', { clipperProjectId: 'project-9' }],
      ] as const) {
        world.tables.insert('turboRunItem', {
          data,
          id,
          organizationId: ORG,
        });
      }
      return world;
    };
    const persist = (world: ReturnType<typeof setup>, values: Row = {}) =>
      world.run('clipper.continuity.persist-report', { ...input, ...values });

    it('reports each clip and stores the report on the project', async () => {
      const world = running();

      const report = await persist(world);

      expect(report).toMatchObject({
        clips: [
          {
            character: { verdict: 'drift' },
            clipId: 'clip-a',
            clipIndex: 0,
            videoUrl: 'https://cdn.test/a.mp4',
          },
          {
            clipId: 'clip-b',
            clipIndex: 1,
            errors: [{ code: 'MODEL_FAILED' }],
          },
          {
            clipId: 'clip-c',
            clipIndex: 2,
            errors: [{ code: 'FRAME_EXTRACTION_FAILED' }],
          },
        ],
        modelKey: 'qa-model',
        projectId: 'project-1',
        referenceAssetIds: { character: ['face-1'], product: [] },
        runId: 'execution-1',
        status: 'partial',
        summary: {
          assessedClipCount: 1,
          driftClipCount: 1,
          errorClipCount: 2,
          totalClipCount: 3,
        },
      });
      expect(world.project()).toMatchObject({
        config: { continuityQa: report },
        continuityQaStatus: 'completed',
      });
    });

    it('copies the report to the tasks and batch items of this run only', async () => {
      const world = running();

      const report = await persist(world);

      expect(world.stored('task', 'task-1').decomposition).toEqual({
        continuityQa: report,
        steps: 2,
      });
      expect(world.stored('task', 'task-foreign').decomposition).toEqual({});
      expect(world.stored('turboRunItem', 'by-run').data).toMatchObject({
        continuityQa: report,
      });
      expect(world.stored('turboRunItem', 'by-project').data).toMatchObject({
        continuityQa: report,
      });
      expect(world.stored('turboRunItem', 'unrelated').data).toEqual({
        clipperProjectId: 'project-9',
      });
    });

    it('completes when every clip was assessed', async () => {
      const world = running();

      await expect(
        persist(world, {
          clipDescriptors: [descriptor('clip-a', 0, 'https://cdn.test/a.mp4')],
        }),
      ).resolves.toMatchObject({ status: 'completed' });
    });

    it('is skipped without references, and says so', async () => {
      const world = running();

      await expect(
        persist(world, {
          clipDescriptors: [
            descriptor('clip-a', undefined, 'https://cdn.test/a.mp4'),
          ],
          qaBatch: {},
          referenceAssetIds: {},
        }),
      ).resolves.toMatchObject({
        clips: [{ errors: [] }],
        skipReason: 'canonical_references_unavailable',
        status: 'skipped',
      });
      expect(world.project().continuityQaStatus).toBe('skipped');
    });

    it('is skipped when the model skipped every clip', async () => {
      const world = running();

      await expect(
        persist(world, {
          clipDescriptors: [descriptor('clip-a', 0, 'https://cdn.test/a.mp4')],
          qaBatch: {
            results: [
              {
                result: {
                  clips: [],
                  schemaVersion: 1,
                  skipReason: 'model_unavailable',
                  status: 'skipped',
                },
              },
            ],
          },
        }),
      ).resolves.toMatchObject({
        clips: [{ errors: [] }],
        skipReason: 'model_unavailable',
        status: 'skipped',
      });
      expect(world.project().continuityQaStatus).toBe('skipped');
    });

    it.each([
      ['belongs to another organization', { organizationId: OTHER_ORG }],
      ['was deleted', { isDeleted: true }],
    ])('refuses when the project %s', async (_label, change) => {
      const world = running();
      Object.assign(world.project(), change);

      await expect(persist(world)).rejects.toThrow('no longer exists');

      expect(world.project().continuityQaStatus).toBe('running');
    });
  });

  describe('when the check and its failure workflow both fail', () => {
    const settle = (world: ReturnType<typeof setup>, organizationId = ORG) =>
      world.terminalFailures.get('clipper.continuity')?.({
        inputValues: {
          generationWorkflowExecutionId: 'generation-1',
          projectId: 'project-1',
        },
        organizationId,
        workflowError: 'Action contract input validation failed',
      });

    it.each(['queued', 'running'])('fails a %s check', async (status) => {
      const world = setup({ continuityQaStatus: status });

      await settle(world);

      expect(world.project().continuityQaStatus).toBe('failed');
    });

    it.each([
      ['a finished check', { continuityQaStatus: 'completed' }, ORG],
      [
        'the check of a newer run',
        {
          continuityQaStatus: 'queued',
          workflowExecutionId: 'generation-2',
        },
        ORG,
      ],
      [
        "another organization's check",
        { continuityQaStatus: 'queued' },
        OTHER_ORG,
      ],
    ])('leaves %s alone', async (_label, values, organizationId) => {
      const world = setup(values);

      await settle(world, organizationId);

      expect(world.project().continuityQaStatus).toBe(
        values.continuityQaStatus,
      );
    });
  });
});
