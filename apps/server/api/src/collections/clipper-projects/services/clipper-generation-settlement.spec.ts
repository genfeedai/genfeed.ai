import {
  createClipperWorld,
  ORG,
  OTHER_ORG,
  USER,
} from '@api/collections/clipper-projects/services/clipper.world.testing';
import type { ClipperAvatarBillingService } from '@api/collections/clipper-projects/services/clipper-avatar-billing.service';
import { ClipperGenerationService } from '@api/collections/clipper-projects/services/clipper-generation.service';
import type { RawCutClipService } from '@api/collections/clipper-projects/services/raw-cut-clip.service';
import type { AvatarVideoService } from '@api/services/avatar-video/avatar-video.service';
import type { AvatarVideoJobResult } from '@api/services/avatar-video/avatar-video-provider.interface';
import { generationKindsWithOff } from '@api/shared/services/generation-kind-access/generation-kind-access.testing';
import type { ModuleRef } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const HIGHLIGHT = {
  clip_type: 'hook',
  end_time: 20,
  start_time: 0,
  summary: 'Quality beats volume.',
  tags: [],
  title: 'Post better',
  virality_score: 90,
};

const ACCEPTED: AvatarVideoJobResult = {
  jobId: 'heygen-1',
  providerName: 'heygen',
  status: 'processing',
};
const REFUSED: AvatarVideoJobResult = {
  error: 'Insufficient credits',
  jobId: '',
  providerName: 'heygen',
  status: 'failed',
};

/**
 * The real generator, clip rows and project reconciliation. `refuses` makes the
 * database refuse a clip write; the run records its step as the engine does.
 */
function setup(input: {
  dispatchRawCut?: () => Promise<{ jobId: string }>;
  provider?: AvatarVideoJobResult;
  refuses: (update: Record<string, unknown>) => boolean;
}) {
  const world = createClipperWorld();
  world.addProject('project-1', { status: 'generating' });
  const patch = world.results.patch.bind(world.results);
  world.results.patch = async (id, update, ...rest) => {
    if (input.refuses(update as Record<string, unknown>)) {
      throw new Error('Database unavailable');
    }
    return patch(id, update, ...rest);
  };
  new ClipperGenerationService(
    generationKindsWithOff(),
    world.results,
    {
      getProvider: () => ({ generateVideo: async () => input.provider }),
    } as unknown as AvatarVideoService,
    { dispatchClip: input.dispatchRawCut } as unknown as RawCutClipService,
    world.logger,
    {} as ClipperAvatarBillingService,
    undefined,
    world.projects,
    { get: () => world.runner } as unknown as ModuleRef,
  ).onModuleInit();

  const generate = async (mode: 'avatar' | 'raw-cut' = 'avatar') => {
    let error: string | undefined;
    try {
      await world.run('clipper.generation.generate-one', {
        originalIndex: 0,
        request: {
          avatarId: 'avatar-1',
          highlights: [HIGHLIGHT],
          mode,
          orgId: ORG,
          projectId: 'project-1',
          sourceVideoS3Key: 'ingredients/videos/episode',
          userId: USER,
          voiceId: 'voice-1',
        },
      });
    } catch (caught: unknown) {
      error = (caught as Error).message;
    }
    world.tables.insert('workflowExecutionNodeResult', {
      error: error ?? null,
      executionId: 'execution-1',
      nodeId: 'generate-clip',
      organizationId: ORG,
      status: error ? 'FAILED' : 'COMPLETED',
    });
  };
  /** The database works again from here on. */
  const recover = () => {
    input.refuses = () => false;
  };
  const clips = () => world.tables.table('clipperResult');
  return { ...world, clips, generate, recover };
}

const isFailureWrite = (update: Record<string, unknown>) =>
  update.status === 'failed';

describe('a clip whose failure could not be saved', () => {
  it('leaves a project that can be retried', async () => {
    const world = setup({ provider: REFUSED, refuses: isFailureWrite });
    await world.generate();
    expect(world.clips()).toMatchObject([{ status: 'extracting' }]);
    world.recover();

    await world.projects.reconcileTerminalState('project-1', ORG);

    expect(world.clips()).toMatchObject([{ status: 'failed' }]);
    expect(world.project()).toMatchObject({
      failedClipCount: 1,
      pendingClipCount: 0,
      status: 'failed',
    });
    await expect(
      world.projects.claimFailedResultRetry('project-1', ORG, 1),
    ).resolves.toBe(true);
  });

  it('ends a raw cut that never left the queue', async () => {
    const world = setup({ refuses: (update) => 'status' in update });
    await world.generate('raw-cut');
    world.recover();

    await world.projects.reconcileTerminalState('project-1', ORG);

    expect(world.clips()).toMatchObject([{ status: 'failed' }]);
    expect(world.project().status).toBe('failed');
  });

  it('leaves a raw cut the files service may hold to its own check', async () => {
    const world = setup({
      dispatchRawCut: async () => {
        throw new Error('timeout of 30000ms exceeded');
      },
      refuses: isFailureWrite,
    });
    await world.generate('raw-cut');
    world.recover();

    await world.projects.reconcileTerminalState('project-1', ORG);

    expect(world.clips()).toMatchObject([{ status: 'extracting' }]);
    expect(world.project().status).toBe('generating');
  });

  it("is not ended by another organization's run", async () => {
    const world = setup({ provider: REFUSED, refuses: isFailureWrite });
    await world.generate();
    world.recover();
    for (const step of world.tables.table('workflowExecutionNodeResult')) {
      step.organizationId = OTHER_ORG;
    }

    await world.projects.reconcileTerminalState('project-1', ORG);

    expect(world.project().status).toBe('generating');
  });
});

describe('a clip whose provider job is running', () => {
  it('keeps the project generating', async () => {
    const world = setup({ provider: ACCEPTED, refuses: () => false });
    await world.generate();

    await world.projects.reconcileTerminalState('project-1', ORG);

    expect(world.clips()).toMatchObject([
      { providerJobId: 'heygen-1', status: 'extracting' },
    ]);
    expect(world.project().status).toBe('generating');
  });

  it('keeps it generating when the job was accepted just before the failure', async () => {
    const world = setup({
      provider: ACCEPTED,
      refuses: (update) => 'providerJobId' in update,
    });
    await world.generate();
    world.recover();

    await world.projects.reconcileTerminalState('project-1', ORG);

    expect(world.clips()).toMatchObject([{ status: 'extracting' }]);
    expect(world.project()).toMatchObject({
      pendingClipCount: 1,
      status: 'generating',
    });
  });

  it('keeps it generating when a later step of the run fails', async () => {
    const world = setup({ provider: ACCEPTED, refuses: () => false });
    await world.generate();
    world.tables.insert('workflowExecutionNodeResult', {
      error: 'Database unavailable',
      executionId: 'execution-1',
      nodeId: 'finalize-child',
      organizationId: ORG,
      status: 'FAILED',
    });

    await world.projects.reconcileTerminalState('project-1', ORG);

    expect(world.project().status).toBe('generating');
  });
});
