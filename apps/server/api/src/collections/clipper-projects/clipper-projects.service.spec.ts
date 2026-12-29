import type { CreateClipperProjectDto } from '@api/collections/clipper-projects/dto/create-clipper-project.dto';
import {
  createClipperWorld,
  ORG,
  OTHER_ORG,
  USER,
} from '@api/collections/clipper-projects/services/clipper.world.testing';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { ValidationException } from '@api/exceptions/validation.exception';
import type { Row } from '@api/shared/testing/in-memory-tables';
import type { ClipperSourceContract } from '@genfeedai/contracts/interfaces';

vi.unmock('@genfeedai/prisma');

const SAVED_AT = new Date('2026-09-01T00:00:00.000Z');
const LATER = new Date('2026-09-01T00:00:05.000Z');

const source = (values: Partial<ClipperSourceContract> = {}) => ({
  fingerprint: 'sha256:source',
  flow: 'review' as const,
  kind: 'youtube' as const,
  maxRetries: 3,
  retryCount: 1,
  schemaVersion: 1 as const,
  status: 'extracting' as const,
  updatedAt: SAVED_AT.toISOString(),
  ...values,
});

const frame = (values: Row = {}) => ({
  diagnostics: [],
  id: 'frame-1',
  status: 'available',
  storageKey: 'organizations/org-1/clips/frame-1.jpg',
  timestampSeconds: 12,
  ...values,
});

const frameSet = (values: Row = {}) => ({
  candidates: [frame()],
  diagnostics: [],
  schemaVersion: 1,
  selectedCandidateId: null,
  status: 'ready',
  ...values,
});

function setup(project: Row = {}) {
  const world = createClipperWorld();
  world.addProject('project-1', { updatedAt: SAVED_AT, ...project });
  return world;
}

const storedConfig = (world: ReturnType<typeof createClipperWorld>) =>
  world.project().config as Row;

describe('ClipperProjectsService', () => {
  describe('claiming a source retry', () => {
    const failed = () =>
      setup({
        config: {
          source: source({ status: 'failed' }),
          transcriptText: 'Already transcribed.',
        },
        error: 'Download failed',
        status: 'failed',
        terminalAt: SAVED_AT,
      });
    const next = source({ retryCount: 2, status: 'queued' });

    const claim = async (
      world: ReturnType<typeof createClipperWorld>,
      organizationId = ORG,
    ) => {
      const project = await world.projects.findOne({ id: 'project-1' });
      if (!project) throw new Error('No project');
      return () =>
        world.projects.claimSourceRetry(project, organizationId, next);
    };

    it('puts the project back to pending once and keeps the transcript', async () => {
      const world = failed();
      const retry = await claim(world);

      await expect(retry()).resolves.toBe(true);
      await expect(retry()).resolves.toBe(false);

      expect(world.project()).toMatchObject({
        config: { source: next, transcriptText: 'Already transcribed.' },
        error: null,
        readiness: { state: 'pending' },
        status: 'pending',
        terminalAt: null,
      });
    });

    it.each([
      ['another organization', {}, OTHER_ORG],
      ['a project saved again since it was read', { updatedAt: LATER }, ORG],
      ['a project that moved on', { status: 'analyzing' }, ORG],
      ['a deleted project', { isDeleted: true }, ORG],
    ])('refuses %s', async (_label, change, organizationId) => {
      const world = failed();
      const retry = await claim(world, organizationId);
      Object.assign(world.project(), change);

      await expect(retry()).resolves.toBe(false);

      expect(storedConfig(world).source).toMatchObject({ retryCount: 1 });
    });

    it('refuses a source that did not fail', async () => {
      const world = setup({
        config: { source: source() },
        status: 'analyzing',
      });
      const retry = await claim(world);

      await expect(retry()).resolves.toBe(false);

      expect(world.project().status).toBe('analyzing');
    });
  });

  describe('a source job that could not be queued', () => {
    const queued = source({
      jobId: 'job-1',
      retryCount: 0,
      status: 'queued',
    });
    const pending = (values: Row = {}) =>
      setup({ config: { source: queued }, status: 'pending', ...values });

    it('leaves a failed project the creator can retry', async () => {
      const world = pending();

      await world.projects.markSourceDispatchFailed('project-1', ORG, queued);

      expect(world.project()).toMatchObject({
        config: {
          source: {
            failure: { code: 'clip_source_dispatch_failed', retryable: true },
            jobId: 'job-1',
            status: 'failed',
          },
        },
        error: 'The source could not be queued. Retry source processing.',
        readiness: { state: 'failed' },
        status: 'failed',
      });
    });

    it.each([
      ['a project already being processed', { status: 'analyzing' }, queued],
      [
        'a source the worker picked up',
        { config: { source: { ...queued, status: 'extracting' } } },
        queued,
      ],
      ['a different source', {}, { ...queued, fingerprint: 'sha256:other' }],
      ['a newer attempt', {}, { ...queued, retryCount: 1 }],
      ['another organization', { organizationId: OTHER_ORG }, queued],
    ])('leaves %s alone', async (_label, values, attempted) => {
      const world = pending(values);
      const before = structuredClone(world.project());

      await world.projects.markSourceDispatchFailed(
        'project-1',
        ORG,
        attempted,
      );

      expect(world.project()).toEqual(before);
    });
  });

  describe('releasing a retry that could not be dispatched', () => {
    const previous = async (world: ReturnType<typeof createClipperWorld>) => {
      const project = await world.projects.findOne({ id: 'project-1' });
      if (!project) throw new Error('No project');
      return project;
    };
    const failed = () =>
      setup({
        config: { source: source({ retryCount: 0, status: 'failed' }) },
        error: 'Download failed',
        readiness: { state: 'failed' },
        status: 'failed',
        terminalAt: SAVED_AT,
      });
    const queuedRetry = {
      config: { source: source({ status: 'queued' }) },
      error: null,
      status: 'pending',
      terminalAt: null,
    };

    it('restores the failed state', async () => {
      const world = failed();
      const before = await previous(world);
      Object.assign(world.project(), queuedRetry);

      await world.projects.releaseSourceRetry(before, ORG, 1);

      expect(world.project()).toMatchObject({
        config: { source: { retryCount: 0, status: 'failed' } },
        error: 'Download failed',
        readiness: { state: 'failed' },
        status: 'failed',
        terminalAt: SAVED_AT,
      });
    });

    it.each([
      ['a worker already started', { status: 'analyzing' }, ORG, 1],
      [
        'the source is being extracted',
        { config: { source: source() } },
        ORG,
        1,
      ],
      ['a newer retry took over', {}, ORG, 2],
      ['another organization asks', {}, OTHER_ORG, 1],
    ])('changes nothing when %s', async (_label, change, org, retryCount) => {
      const world = failed();
      const before = await previous(world);
      Object.assign(world.project(), queuedRetry, change);
      const current = structuredClone(world.project());

      await world.projects.releaseSourceRetry(before, org, retryCount);

      expect(world.project()).toEqual(current);
    });
  });

  describe('a workflow and its failure workflow both failing', () => {
    const attempt = { fingerprint: 'sha256:source', retryCount: 1 };
    const stuck = (values: Row = {}) =>
      setup({
        config: { source: source(), transcriptText: 'Saved transcript.' },
        status: 'analyzing',
        ...values,
      });

    it('fails a stuck project with a retryable source', async () => {
      const world = stuck();

      await expect(
        world.projects.settleInFlightFailure('project-1', ORG, attempt),
      ).resolves.toBe(true);

      expect(world.project()).toMatchObject({
        config: {
          source: {
            failure: { code: 'clip_workflow_failed', retryable: true },
            retryCount: 1,
            status: 'failed',
          },
          transcriptText: 'Saved transcript.',
        },
        error: expect.stringContaining('internal error'),
        readiness: { state: 'failed' },
        status: 'failed',
        terminalAt: expect.any(Date),
      });
    });

    it.each([
      [
        'a newer retry',
        {},
        { fingerprint: 'sha256:source', retryCount: 0 },
        ORG,
      ],
      [
        'a different source',
        {},
        { fingerprint: 'sha256:other', retryCount: 1 },
        ORG,
      ],
      ['a retried source, for a job without an attempt', {}, undefined, ORG],
      ['a finished project', { status: 'analyzed' }, attempt, ORG],
      ['an already failed project', { status: 'failed' }, attempt, ORG],
      ['a project of another organization', {}, attempt, OTHER_ORG],
    ])('leaves %s untouched', async (_label, values, job, org) => {
      const world = stuck(values);
      const before = structuredClone(world.project());

      await expect(
        world.projects.settleInFlightFailure('project-1', org, job),
      ).resolves.toBe(false);

      expect(world.project()).toEqual(before);
    });

    it('settles a never retried source for a job without an attempt', async () => {
      const world = stuck({ config: { source: source({ retryCount: 0 }) } });

      await expect(
        world.projects.settleInFlightFailure('project-1', ORG, undefined),
      ).resolves.toBe(true);

      expect(world.project().status).toBe('failed');
    });

    it('keeps a completed source once clips exist', async () => {
      const completed = source({ status: 'completed' });
      const world = stuck({
        config: { source: completed },
        status: 'generating',
      });
      world.addClip('clip-1');

      await world.projects.settleInFlightFailure('project-1', ORG, attempt);

      expect(world.project().status).toBe('failed');
      expect(storedConfig(world).source).toEqual(completed);
    });

    it('makes a completed source retryable when it produced no clip', async () => {
      const world = stuck({
        config: { source: source({ status: 'completed' }) },
      });

      await world.projects.settleInFlightFailure('project-1', ORG, attempt);

      expect(storedConfig(world).source).toMatchObject({ status: 'failed' });
    });

    it('does not fail a project that was saved again meanwhile', async () => {
      const world = stuck();
      world.hooks.onQuery = (statement) => {
        if (statement === 'clipperProject.updateMany') {
          world.project().updatedAt = LATER;
        }
      };

      await expect(
        world.projects.settleInFlightFailure('project-1', ORG, attempt),
      ).resolves.toBe(false);

      expect(world.project().status).toBe('analyzing');
    });
  });

  describe('creating and updating a project', () => {
    it('stores ownership in columns and the rest in config', async () => {
      const world = createClipperWorld();

      const project = await world.projects.create({
        brandId: 'brand-1',
        language: 'en',
        name: 'Launch clip',
        organizationId: ORG,
        settings: { maxClips: 3 },
        sourceVideoUrl: 'https://example.com/source.mp4',
        userId: USER,
      } as CreateClipperProjectDto);

      expect(world.project(project.id)).toMatchObject({
        brandId: 'brand-1',
        config: {
          language: 'en',
          name: 'Launch clip',
          settings: { maxClips: 3 },
          sourceVideoUrl: 'https://example.com/source.mp4',
        },
        organizationId: ORG,
        readiness: { state: 'pending', terminal: false },
        status: 'pending',
        userId: USER,
      });
      expect(project).toMatchObject({
        brandId: 'brand-1',
        name: 'Launch clip',
      });
    });

    it('trims reference frame ids before storing them', async () => {
      const world = createClipperWorld();

      const project = await world.projects.create({
        organizationId: ORG,
        referenceFrames: frameSet({
          candidates: [frame({ id: ' frame-1 ' })],
        }),
        sourceVideoUrl: 'https://youtube.com/watch?v=source',
      } as unknown as CreateClipperProjectDto);

      expect(world.project(project.id).config).toMatchObject({
        referenceFrames: { candidates: [{ id: 'frame-1' }] },
      });
    });

    it('stores nothing when the reference frames are invalid', async () => {
      const world = createClipperWorld();

      await expect(
        world.projects.create({
          organizationId: ORG,
          referenceFrames: frameSet({
            candidates: [frame({ storageKey: '../frame-1.jpg' })],
            selectedCandidateId: 'missing-frame',
            status: 'selected',
          }),
          sourceVideoUrl: 'https://youtube.com/watch?v=source',
        } as unknown as CreateClipperProjectDto),
      ).rejects.toThrow(ValidationException);

      expect(world.tables.table('clipperProject')).toEqual([]);
    });

    it('validates reference frames sent inside config and keeps other config', async () => {
      const world = setup({ config: { name: 'Existing' } });

      await world.projects.patch('project-1', {
        config: {
          referenceFrames: frameSet({ candidates: [], status: 'unavailable' }),
        },
      });

      expect(world.project().config).toMatchObject({
        name: 'Existing',
        referenceFrames: { candidates: [], status: 'unavailable' },
      });
      await expect(
        world.projects.patch('project-1', {
          config: { referenceFrames: { status: 'nonsense' } },
        }),
      ).rejects.toThrow(ValidationException);
    });

    it('clears a stored source key when the new media has none', async () => {
      const world = setup({
        config: {
          sourceVideoS3Key: 'ingredients/videos/previous',
          sourceVideoUrl: 'https://cdn.example.com/previous',
        },
      });

      await world.projects.patch(
        'project-1',
        {
          sourceVideoS3Key: null,
          sourceVideoUrl: 'https://provider.example.com/owned.mp4',
        },
        [],
        ORG,
      );

      expect(world.project().config).toEqual({
        sourceVideoS3Key: null,
        sourceVideoUrl: 'https://provider.example.com/owned.mp4',
      });
    });

    it('marks a completed project ready to use and keeps earlier config', async () => {
      const world = setup({
        config: { highlights: [{ id: 'h-1' }], name: 'Existing' },
        status: 'generating',
      });

      await world.projects.patch('project-1', {
        progress: 100,
        readyClipCount: 2,
        status: 'completed',
      });

      expect(world.project()).toMatchObject({
        config: { highlights: [{ id: 'h-1' }], name: 'Existing' },
        progress: 100,
        readiness: {
          readyActions: ['download', 'edit', 'publish'],
          state: 'ready',
          terminal: true,
        },
        readyClipCount: 2,
        status: 'completed',
        terminalAt: expect.any(Date),
      });
    });

    it.each([
      ['another organization', OTHER_ORG],
      ['an empty organization', ''],
    ])('refuses a patch scoped to %s', async (_label, organizationId) => {
      const world = setup();

      await expect(
        world.projects.patch(
          'project-1',
          { status: 'completed' },
          [],
          organizationId,
        ),
      ).rejects.toThrow(NotFoundException);

      expect(world.project().status).toBe('pending');
    });

    it('refuses a patch of a deleted project', async () => {
      const world = setup({ isDeleted: true });

      await expect(
        world.projects.patch('project-1', { status: 'completed' }),
      ).rejects.toThrow(NotFoundException);

      expect(world.project().status).toBe('pending');
    });
  });

  describe('selecting a reference frame', () => {
    const analyzed = (values: Row = {}) =>
      setup({
        config: { referenceFrames: frameSet(values) },
        status: 'analyzed',
      });

    it('stores the selection', async () => {
      const world = analyzed();

      await world.projects.selectReferenceFrame('project-1', ORG, 'frame-1');

      expect(storedConfig(world).referenceFrames).toMatchObject({
        selectedCandidateId: 'frame-1',
        status: 'selected',
      });
    });

    it('writes nothing when that frame is already selected', async () => {
      const world = analyzed({
        selectedCandidateId: 'frame-1',
        status: 'selected',
      });

      await world.projects.selectReferenceFrame('project-1', ORG, 'frame-1');

      expect(world.project().updatedAt).toEqual(SAVED_AT);
    });

    it.each([
      ['missing-frame', 'available', 'does not belong to this project'],
      ['frame-1', 'failed', 'is not available'],
    ])('refuses %s when it cannot be used', async (id, status, message) => {
      const world = analyzed({
        candidates: [frame({ status })],
        status: 'unavailable',
      });

      await expect(
        world.projects.selectReferenceFrame('project-1', ORG, id),
      ).rejects.toThrow(message);

      expect(storedConfig(world).referenceFrames).toMatchObject({
        selectedCandidateId: null,
      });
    });

    it('does not let another organization select one', async () => {
      const world = analyzed();

      await expect(
        world.projects.selectReferenceFrame('project-1', OTHER_ORG, 'frame-1'),
      ).rejects.toThrow(NotFoundException);

      expect(storedConfig(world).referenceFrames).toMatchObject({
        selectedCandidateId: null,
      });
    });
  });

  describe('reconciling a project with its clips', () => {
    const generating = (statuses: string[], values: Row = {}) => {
      const world = setup({
        pendingClipCount: statuses.length,
        progress: 50,
        status: 'generating',
        ...values,
      });
      for (const [index, status] of statuses.entries()) {
        world.addClip(`clip-${index}`, { status });
      }
      return world;
    };

    it.each([
      ['failed', 'degraded'],
      ['degraded', 'failed'],
    ])(
      'reports a partly usable project when a clip is %s',
      async (status, _other) => {
        const world = generating(['completed', status]);

        await world.projects.reconcileTerminalState('project-1', ORG);

        expect(world.project()).toMatchObject({
          error: '1 clip requires retry or review.',
          failedClipCount: 1,
          pendingClipCount: 0,
          progress: 100,
          readiness: {
            readyActions: ['download', 'edit', 'publish', 'retry'],
            state: 'blocked',
          },
          readyClipCount: 1,
          status: 'partially-completed',
        });
      },
    );

    it('counts several failed clips', async () => {
      const world = generating(['completed', 'failed', 'failed']);

      await world.projects.reconcileTerminalState('project-1', ORG);

      expect(world.project().error).toBe('2 clips require retry or review.');
    });

    it('completes a project whose clips all succeeded and clears the error', async () => {
      const world = generating(['completed', 'completed'], { error: 'Old' });

      await world.projects.reconcileTerminalState('project-1', ORG);

      expect(world.project()).toMatchObject({
        error: null,
        readyClipCount: 2,
        status: 'completed',
      });
    });

    it('fails a project whose clips all failed', async () => {
      const world = generating(['failed', 'failed']);

      await world.projects.reconcileTerminalState('project-1', ORG);

      expect(world.project()).toMatchObject({
        error: 'All clip generations failed.',
        status: 'failed',
      });
    });

    it('stays in progress while clips are still being made', async () => {
      const world = generating(['completed', 'extracting'], { progress: 25 });

      await world.projects.reconcileTerminalState('project-1', ORG);

      expect(world.project()).toMatchObject({
        failedClipCount: 0,
        pendingClipCount: 1,
        progress: 80,
        readyClipCount: 1,
        status: 'generating',
      });
    });

    it('stays in progress while its hook review is pending', async () => {
      const world = generating(['completed'], {
        progress: 60,
        workflowExecutionId: 'execution-1',
      });
      world.tables.insert('workflowExecution', {
        id: 'execution-1',
        organizationId: ORG,
        result: { metadata: { pendingApproval: { nodeId: 'review-hook' } } },
        status: 'RUNNING',
      });

      await world.projects.reconcileTerminalState('project-1', ORG);

      expect(world.project()).toMatchObject({
        progress: 60,
        readyClipCount: 1,
        status: 'generating',
        terminalAt: null,
      });
    });

    it.each([
      [
        'a finished review run',
        { organizationId: ORG, status: 'COMPLETED' as const },
      ],
      [
        "another organization's run",
        { organizationId: OTHER_ORG, status: 'RUNNING' as const },
      ],
    ])('is not held open by %s', async (_label, execution) => {
      const world = generating(['completed'], {
        workflowExecutionId: 'execution-1',
      });
      world.tables.insert('workflowExecution', {
        id: 'execution-1',
        result: { metadata: { pendingApproval: { nodeId: 'review-hook' } } },
        ...execution,
      });

      await world.projects.reconcileTerminalState('project-1', ORG);

      expect(world.project().status).toBe('completed');
    });

    it('queues the continuity check once the clips are settled', async () => {
      const world = generating(['completed', 'failed'], {
        continuityQaStatus: 'pending',
        workflowExecutionId: 'execution-1',
      });
      world.tables.insert('workflowExecution', {
        id: 'execution-1',
        organizationId: ORG,
        result: {},
        status: 'COMPLETED',
      });

      await world.projects.reconcileTerminalState('project-1', ORG);

      expect(world.queue.jobs.map(({ canonicalId }) => canonicalId)).toEqual([
        'clipper.continuity',
      ]);
      expect(world.project().continuityQaStatus).toBe('queued');
    });

    it('leaves a project without clips as it is', async () => {
      const world = generating([]);

      await world.projects.reconcileTerminalState('project-1', ORG);

      expect(world.project()).toMatchObject({
        status: 'generating',
        updatedAt: SAVED_AT,
      });
    });

    it('does not write again when nothing changed', async () => {
      const world = generating(['completed', 'extracting']);
      await world.projects.reconcileTerminalState('project-1', ORG);
      world.project().updatedAt = SAVED_AT;

      await world.projects.reconcileTerminalState('project-1', ORG);

      expect(world.project().updatedAt).toEqual(SAVED_AT);
    });

    it('returns nothing for another organization', async () => {
      const world = generating(['completed']);

      await expect(
        world.projects.reconcileTerminalState('project-1', OTHER_ORG),
      ).resolves.toBeNull();

      expect(world.project().status).toBe('generating');
    });
  });

  describe('claiming failed clips for a retry', () => {
    it.each(['failed', 'partially-completed'])(
      'moves a %s project back to generating once',
      async (status) => {
        const world = setup({
          error: 'x',
          failedClipCount: 2,
          status,
          terminalAt: SAVED_AT,
        });

        await expect(
          world.projects.claimFailedResultRetry('project-1', ORG, 2),
        ).resolves.toBe(true);
        await expect(
          world.projects.claimFailedResultRetry('project-1', ORG, 2),
        ).resolves.toBe(false);

        expect(world.project()).toMatchObject({
          error: null,
          failedClipCount: 0,
          pendingClipCount: 2,
          status: 'generating',
          terminalAt: null,
        });
      },
    );

    it('does not claim across organizations', async () => {
      const world = setup({ status: 'failed' });

      await expect(
        world.projects.claimFailedResultRetry('project-1', OTHER_ORG, 1),
      ).resolves.toBe(false);

      expect(world.project().status).toBe('failed');
    });
  });
});
