import {
  createClipperWorld,
  ORG,
  OTHER_ORG,
  USER,
} from '@api/collections/clipper-projects/services/clipper.world.testing';
import { ClipperFactoryWorkflowService } from '@api/collections/clipper-projects/services/clipper-factory-workflow.service';
import type { Row } from '@api/shared/testing/in-memory-tables';

vi.unmock('@genfeedai/prisma');

const SOURCE = {
  fingerprint: 'sha256:source',
  flow: 'quick',
  kind: 'youtube',
  maxRetries: 3,
  retryCount: 0,
  schemaVersion: 1,
  status: 'completed',
  updatedAt: '2026-10-10T00:00:00.000Z',
};

const JOB = {
  language: 'en',
  maxClips: 3,
  minViralityScore: 50,
  orgId: ORG,
  projectId: 'project-1',
  source: SOURCE,
  userId: USER,
  youtubeUrl: 'https://youtu.be/abc123def45',
};

const highlight = (clipType: string) => ({
  clip_type: clipType,
  end_time: 30,
  start_time: 0,
  summary: clipType,
  tags: [],
  title: clipType,
  virality_score: 80,
});

const request = (values: Row = {}) => ({
  avatarId: 'avatar-1',
  highlights: [highlight('story'), highlight('Hook')],
  mode: 'avatar',
  orgId: ORG,
  projectId: 'project-1',
  provider: 'heygen',
  userId: USER,
  voiceId: 'voice-1',
  ...values,
});

function setup(project: Row = {}) {
  const world = createClipperWorld();
  world.addProject('project-1', {
    config: { source: SOURCE },
    status: 'analyzing',
    ...project,
  });
  new ClipperFactoryWorkflowService(
    world.projects,
    world.results,
    world.runner,
  ).onModuleInit();
  return {
    ...world,
    fail: (workflowError: string, job: Row = JOB) =>
      world.run('clipper.factory.fail', { job, workflowError }),
    finalize: (input: Row) =>
      world.run('clipper.generation.finalize-child', input),
    plan: (input: Row) => world.run('clipper.generation.plan', input),
  };
}

const config = (world: ReturnType<typeof setup>) =>
  world.project().config as Row;

describe('ClipperFactoryWorkflowService', () => {
  it.each([
    ['clipper.generation.plan', { request: request({ orgId: OTHER_ORG }) }],
    [
      'clipper.factory.fail',
      { job: { ...JOB, orgId: OTHER_ORG }, workflowError: 'x' },
    ],
    [
      'clipper.generation.finalize-child',
      { originalIndex: 0, request: request({ orgId: OTHER_ORG }) },
    ],
    [
      'clipper.generation.plan',
      { request: request({ userId: 'cuseranother' }) },
    ],
  ])(
    'refuses a substituted actor before %s reads or writes',
    async (id, input) => {
      const world = setup();

      await expect(world.run(id, input)).rejects.toThrow('does not match');

      expect(world.statements).toEqual([]);
    },
  );

  describe('planning generation', () => {
    it('holds the other clips until the hook is reviewed', async () => {
      const world = setup();

      const result = await world.plan({
        highlighted: {
          data: {
            ...JOB,
            avatarId: 'avatar-1',
            avatarProvider: 'heygen',
            voiceId: 'voice-1',
          },
          highlights: [highlight('story'), highlight('Hook')],
          sourceArtifact: {
            mediaUrl: 'https://cdn.test/stored.mp4',
            storageKey: 'videos/stored.mp4',
          },
          sourceUrl: 'https://cdn.test/source.mp4',
          transcription: { segments: [], text: 'Transcript' },
        },
      });

      expect(result).toMatchObject({
        baseInput: {
          request: {
            mode: 'avatar',
            orgId: ORG,
            provider: 'heygen',
            sourceVideoS3Key: 'videos/stored.mp4',
            sourceVideoUrl: 'https://cdn.test/stored.mp4',
            transcriptText: 'Transcript',
          },
        },
        hookItems: [1],
        hookReviewRequired: true,
        remainingItems: [0],
      });
      expect(world.project()).toMatchObject({
        config: {
          clipperHookReviewAttempt: 1,
          clipperHookReviewFeedback: null,
          clipperHookReviewLastAction: null,
        },
        continuityQaStatus: 'pending',
        progress: 50,
        status: 'generating',
        workflowExecutionId: 'execution-1',
      });
    });

    it('records the review round that asked for changes', async () => {
      const world = setup();

      await world.plan({
        request: request(),
        reviewContext: {
          attempt: 2,
          feedback: 'Shorter hook',
          lastAction: 'request_changes',
        },
      });

      expect(config(world)).toMatchObject({
        clipperHookReviewAttempt: 2,
        clipperHookReviewFeedback: 'Shorter hook',
        clipperHookReviewLastAction: 'request_changes',
      });
    });

    it('generates every highlight at once when no hook review is wanted', async () => {
      const world = setup();

      await expect(
        world.plan({ request: request({ hookApprovalRequired: false }) }),
      ).resolves.toMatchObject({
        hookItems: [],
        hookReviewRequired: false,
        remainingItems: [0, 1],
      });
      expect(world.project().continuityQaStatus).toBe('not-required');
    });

    it('completes a project that has no highlight', async () => {
      const world = setup();

      await world.plan({ request: request({ highlights: [] }) });

      expect(world.project()).toMatchObject({
        progress: 100,
        status: 'completed',
      });
    });

    it.each([
      [{ mode: 'slideshow' }, 'Unknown clip generation mode'],
      [{ provider: 'unknown' }, 'requires a supported avatar provider'],
      [{ voiceId: undefined }, 'requires avatarId and voiceId'],
      [{ provider: 'genfeedai' }, 'requires a brand character reference'],
    ])('refuses %o without touching the project', async (values, message) => {
      const world = setup();

      await expect(world.plan({ request: request(values) })).rejects.toThrow(
        message,
      );

      expect(world.project().status).toBe('analyzing');
    });

    it.each([
      {
        referenceImageUrl: 'https://cdn.test/face.png',
      },
      {
        runReferences: [
          { assetId: 'a', role: 'character', url: 'https://cdn.test/a.png' },
        ],
      },
    ])('accepts a managed run with a character reference', async (values) => {
      const world = setup();

      await world.plan({
        request: request({ provider: 'genfeedai', ...values }),
      });

      expect(world.project().status).toBe('generating');
    });

    it('refuses a review attempt that is not a positive number', async () => {
      const world = setup();

      await expect(
        world.plan({ request: request(), reviewContext: { attempt: 0 } }),
      ).rejects.toThrow('positive integer');
    });
  });

  describe('finishing one clip', () => {
    const generating = () =>
      setup({ pendingClipCount: 2, status: 'generating' });
    const input = {
      generation: { clipperResultIds: ['clip-2', 7], queuedClipCount: 1 },
      originalIndex: 1,
      request: request(),
    };

    it('settles the project when the last clip exists', async () => {
      const world = generating();
      world.addClip('clip-1');
      world.addClip('clip-2', { status: 'failed' });

      await expect(world.finalize(input)).resolves.toMatchObject({
        clipperResultIds: ['clip-2'],
        expectedClipCount: 2,
        observedClipCount: 2,
        originalIndex: 1,
        queuedClipCount: 1,
        reconciled: true,
      });
      expect(world.project()).toMatchObject({
        failedClipCount: 1,
        readyClipCount: 1,
        status: 'partially-completed',
      });
    });

    it("waits while clips are missing and ignores another tenant's", async () => {
      const world = generating();
      world.addClip('clip-1');
      world.addClip('clip-2', { organizationId: OTHER_ORG });

      await expect(world.finalize(input)).resolves.toMatchObject({
        observedClipCount: 1,
        reconciled: false,
      });
      expect(world.project().status).toBe('generating');
    });

    it('refuses a clip that was never planned', async () => {
      const world = generating();

      await expect(
        world.finalize({ ...input, originalIndex: 2 }),
      ).rejects.toThrow('cannot resolve highlight 2');
    });
  });

  describe('when the run fails', () => {
    it('makes a failure before any clip retryable from the source', async () => {
      const world = setup();

      await world.fail(
        'Nodes failed: detect-highlights: Highlight model timed out',
      );

      expect(world.project()).toMatchObject({
        config: {
          source: {
            failure: {
              code: 'clip_source_processing_failed',
              message: 'Highlight model timed out',
              retryable: true,
            },
            retryCount: 0,
            status: 'failed',
          },
        },
        error: 'Highlight model timed out',
        status: 'failed',
      });
    });

    it.each([
      [
        'clip_source_youtube_refused',
        'YouTube refused to let us download this video. Upload the video file instead.',
        false,
        'YouTube refused to let us download this video. Upload the video file instead.',
      ],
      [
        'clip_source_youtube_private',
        'This YouTube video is private. Upload the video file instead.',
        false,
        'This YouTube video is private. Upload the video file instead.',
      ],
      [
        'clip_source_youtube_unavailable',
        'This YouTube video is not available. Upload the video file instead.',
        false,
        'This YouTube video is not available. Upload the video file instead.',
      ],
      [
        'clip_source_too_long',
        'Clip sources may be up to 6 hours long.',
        false,
        'Clip sources may be up to 6 hours long.',
      ],
      [
        'clip_source_youtube_download_failed',
        'We could not download this video from YouTube. Try again, or upload the video file.',
        true,
        'yt-dlp exited with code 1: ERROR: [youtube] abc: HTTP Error 503',
      ],
    ])(
      'stores %s with its plain message',
      async (code, message, retryable, thrown) => {
        const world = setup();

        await world.fail(
          `Nodes failed: prepare-source: Audio extraction job 7 failed: ${thrown}`,
        );

        expect(world.project()).toMatchObject({
          config: {
            source: { failure: { code, message, retryable }, status: 'failed' },
          },
          error: message,
          status: 'failed',
        });
      },
    );

    it('keeps a completed source once clips exist', async () => {
      const world = setup();
      world.addClip('clip-1');

      await world.fail('Avatar provider rejected the job');

      expect(world.project()).toMatchObject({
        error: 'Avatar provider rejected the job',
        status: 'failed',
      });
      expect(config(world).source).toEqual(SOURCE);
    });

    it('records the reason for a project without a source', async () => {
      const world = setup({ config: {} });

      await world.fail('Broken', { ...JOB, source: undefined });

      expect(world.project()).toMatchObject({
        config: {},
        error: 'Broken',
        status: 'failed',
      });
    });

    it.each([{ retryCount: 1 }, { fingerprint: 'sha256:other' }])(
      'leaves a newer attempt %o alone',
      async (change) => {
        const world = setup({
          config: { source: { ...SOURCE, status: 'queued', ...change } },
        });

        await world.fail('Old attempt failed');

        expect(world.project().status).toBe('analyzing');
      },
    );

    it('fails a stuck quick run when the failure workflow fails too', async () => {
      const world = setup({
        config: { source: { ...SOURCE, status: 'extracting' } },
      });

      await world.terminalFailures.get('clipper.factory')?.({
        inputValues: { job: { orgId: ORG, projectId: 'project-1' } },
        organizationId: ORG,
        workflowError: 'Action contract input validation failed',
      });

      expect(world.project().status).toBe('failed');
    });
  });
});
