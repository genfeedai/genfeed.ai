import type { BrandsService } from '@api/collections/brands/services/brands.service';
import type { ClipperProjectsService } from '@api/collections/clipper-projects/clipper-projects.service';
import type { GenerateClipsDto } from '@api/collections/clipper-projects/dto/generate-clips.dto';
import type { ClipperProjectDocument } from '@api/collections/clipper-projects/schemas/clipper-project.schema';
import type { ClipperResultsService } from '@api/collections/clipper-results/clipper-results.service';
import type { AvatarRenderQuality } from '@genfeedai/contracts/constants';
import type {
  AgentClipperRunIdentity,
  HeyGenAvatarRef,
} from '@genfeedai/contracts/interfaces';
import { createMockLogger } from '@libs/logger/logger.mock';
import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import {
  type ClipperGenerationInput,
  ClipperGenerationService,
} from './clipper-generation.service';
import { ClipperGenerationDispatchService } from './clipper-generation-dispatch.service';
import { ClipperGenerationRequestService } from './clipper-generation-request.service';
import type { ClipperIdentityResolutionService } from './clipper-identity-resolution.service';

function lookWithEngines(supportedEngines: string[]): HeyGenAvatarRef {
  return {
    avatarType: 'digital_twin',
    connection: { kind: 'platform', organizationId: 'org-1' },
    groupId: null,
    label: 'Look',
    lookId: 'look-1',
    ownership: 'private',
    preview: null,
    provider: 'heygen',
    readiness: { state: 'ready' },
    source: 'heygen-look',
    supportedEngines,
    version: 1,
  } as unknown as HeyGenAvatarRef;
}

const ALL_ENGINES = [
  'avatar_iv',
  'avatar_v',
  'heygen-avatar-6',
  'heygen-avatar-6-turbo',
];

interface ResultRow {
  avatarQuality?: string;
  endTime: number;
  id: string;
  isDeleted: boolean;
  startTime: number;
  status: string;
  title: string;
}

function failedRow(
  id: string,
  startTime: number,
  avatarQuality?: string,
): ResultRow {
  return {
    ...(avatarQuality ? { avatarQuality } : {}),
    endTime: startTime + 10,
    id,
    isDeleted: false,
    startTime,
    status: 'failed',
    title: `Clip ${id}`,
  };
}

function createHarness(input: {
  /** Clips the run created before it threw. */
  clipsBeforeError?: ResultRow[];
  generationError?: string;
  /** Thrown when the project is put back after a failed run. */
  settleError?: string;
  look: HeyGenAvatarRef;
  projectQuality?: AvatarRenderQuality;
  projectStatus?: string;
  results: ResultRow[];
}) {
  const rows = input.results;
  const generations: ClipperGenerationInput[] = [];
  const projectPatches: Record<string, unknown>[] = [];
  const claims: number[] = [];
  const reconciled: unknown[][] = [];
  const project = {
    brandId: undefined,
    highlights: [
      {
        clip_type: 'hook',
        end_time: 10,
        id: 'h1',
        start_time: 0,
        summary: 'S',
        tags: [],
        title: 'T',
        virality_score: 1,
      },
    ],
    id: 'project-1',
    settings: {
      avatarProvider: 'heygen',
      avatarQuality: input.projectQuality,
      mode: 'avatar',
    },
    status: input.projectStatus ?? 'failed',
  } as unknown as ClipperProjectDocument;
  const identity: AgentClipperRunIdentity = {
    avatarId: 'avatar-1',
    avatarProvider: 'heygen',
    avatarRef: input.look,
    isComplete: true,
    label: 'Explicit clip identity',
    missing: [],
    source: 'explicit',
    useIdentity: true,
    voiceId: 'voice-1',
  };

  const projects = {
    claimFailedResultRetry: async (
      _projectId: string,
      _organizationId: string,
      pendingClipCount: number,
    ) => {
      claims.push(pendingClipCount);
      return true;
    },
    findOne: async () => project,
    patch: async (_id: string, patch: Record<string, unknown>) => {
      if (input.settleError && patch.error) {
        throw new Error(input.settleError);
      }
      projectPatches.push(patch);
    },
    reconcileTerminalState: async (...args: unknown[]) => {
      reconciled.push(args);
      return project;
    },
  } as unknown as ClipperProjectsService;
  const results = {
    findByProject: async () => rows.filter((row) => !row.isDeleted),
    patch: async (id: string, patch: Partial<ResultRow>) => {
      Object.assign(rows.find((row) => row.id === id) ?? {}, patch);
    },
  } as unknown as ClipperResultsService;
  const identities = {
    resolve: async () => identity,
  } as unknown as ClipperIdentityResolutionService;
  const requests = new ClipperGenerationRequestService(
    projects,
    identities,
    {} as unknown as BrandsService,
  );
  const generation = {
    generateClips: async (request: ClipperGenerationInput) => {
      generations.push(request);
      if (input.generationError) {
        rows.push(...(input.clipsBeforeError ?? []));
        throw new Error(input.generationError);
      }
      return {
        clipperResultIds: request.highlights.map(
          (_highlight, index) => `new-${generations.length}-${index}`,
        ),
        providerJobIds: request.highlights.map(() => 'job'),
        queuedClipCount: request.highlights.length,
      };
    },
  } as unknown as ClipperGenerationService;

  return {
    claims,
    generations,
    projectPatches,
    project,
    reconciled,
    rows,
    service: new ClipperGenerationDispatchService(
      projects,
      generation,
      requests,
      identities,
      results,
      createMockLogger(),
    ),
  };
}

const generateDto = (avatarQuality?: AvatarRenderQuality): GenerateClipsDto =>
  ({
    avatarQuality,
    editedHighlights: [],
    selectedHighlightIds: ['h1'],
  }) as unknown as GenerateClipsDto;

describe('ClipperGenerationDispatchService retryFailedClips', () => {
  it('retries each failed clip at the quality its own run requested', async () => {
    const harness = createHarness({
      look: lookWithEngines(ALL_ENGINES),
      projectQuality: 'draft',
      results: [
        failedRow('r1', 0, 'high'),
        failedRow('r2', 10, 'auto'),
        failedRow('r3', 20, 'high'),
        failedRow('r4', 30),
      ],
    });

    await harness.service.retryFailedClips('org-1', 'user-1', 'project-1');

    expect(
      harness.generations.map((request) => ({
        avatarQuality: request.avatarQuality,
        titles: request.highlights.map((highlight) => highlight.title),
      })),
    ).toEqual([
      { avatarQuality: 'high', titles: ['Clip r1', 'Clip r3'] },
      { avatarQuality: undefined, titles: ['Clip r2'] },
      { avatarQuality: 'draft', titles: ['Clip r4'] },
    ]);
    expect(harness.rows.map((row) => row.isDeleted)).toEqual([
      true,
      true,
      true,
      true,
    ]);
  });

  it('refuses a stored quality the look cannot render before it claims the project', async () => {
    const harness = createHarness({
      look: lookWithEngines(['avatar_iv']),
      results: [failedRow('r1', 0, 'high')],
    });

    await expect(
      harness.service.retryFailedClips('org-1', 'user-1', 'project-1'),
    ).rejects.toThrow(/cannot render at high quality\. Choose draft\./);

    expect(harness.claims).toEqual([]);
    expect(harness.generations).toEqual([]);
    expect(harness.rows[0].isDeleted).toBe(false);
  });
});

describe('ClipperGenerationDispatchService generateClips', () => {
  it('saves the approved podcast selection for the recap before rendering', async () => {
    const harness = createHarness({
      look: lookWithEngines([]),
      projectStatus: 'analyzed',
      results: [],
    });
    harness.project.settings = { mode: 'raw-cut', preset: 'podcast' };
    harness.project.sourceVideoS3Key = 'ingredients/videos/episode';
    await harness.service.generateClips('org-1', 'user-1', 'project-1', {
      ...generateDto(),
      mode: 'raw-cut',
    });
    expect(harness.projectPatches[0]).toMatchObject({
      settings: { preset: 'podcast' },
      podcastHighlightIds: ['h1'],
    });
    expect(harness.generations[0]).toMatchObject({
      mode: 'raw-cut',
      highlights: [{ id: 'h1' }],
    });
  });

  it('returns an actionable error before changing the project or funding a run', async () => {
    const harness = createHarness({
      look: lookWithEngines(['avatar_iv']),
      projectStatus: 'analyzed',
      results: [],
    });

    const attempt = harness.service.generateClips(
      'org-1',
      'user-1',
      'project-1',
      generateDto('medium'),
    );

    await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
    await expect(attempt).rejects.toThrow(
      'This look cannot render at medium quality. Choose draft.',
    );
    expect(harness.projectPatches).toEqual([]);
    expect(harness.generations).toEqual([]);
  });
});

describe('ClipperGenerationDispatchService failed generation', () => {
  const rawCutHarness = (
    clipsBeforeError: ResultRow[] = [],
    options: { results?: ResultRow[]; settleError?: string } = {},
  ) => {
    const harness = createHarness({
      clipsBeforeError,
      generationError: 'Clip generation workflow failed',
      look: lookWithEngines([]),
      projectStatus: 'analyzed',
      results: [],
      ...options,
    });
    harness.project.settings = { mode: 'raw-cut' };
    harness.project.sourceVideoS3Key = 'ingredients/videos/episode';
    return harness;
  };
  const generate = (harness: ReturnType<typeof createHarness>) =>
    harness.service.generateClips('org-1', 'user-1', 'project-1', {
      ...generateDto(),
      mode: 'raw-cut',
    });

  it('lets the clips be generated again when none was created', async () => {
    const harness = rawCutHarness();

    await expect(generate(harness)).rejects.toThrow(
      'Clip generation workflow failed',
    );

    expect(harness.projectPatches.map(({ status }) => status)).toEqual([
      'generating',
      'analyzed',
    ]);
    expect(harness.projectPatches[1].error).toBe(
      'Your clips could not be made. Generate them again.',
    );
  });

  it('does not count clips of an earlier run as the failed run', async () => {
    const harness = rawCutHarness([], {
      results: [{ ...failedRow('earlier', 0), status: 'completed' }],
    });

    await expect(generate(harness)).rejects.toThrow(
      'Clip generation workflow failed',
    );

    expect(harness.reconciled).toEqual([]);
    expect(harness.projectPatches.at(-1)?.status).toBe('analyzed');
  });

  it('reports the generation error when the project cannot be put back', async () => {
    const harness = rawCutHarness([], { settleError: 'Database unavailable' });

    await expect(generate(harness)).rejects.toThrow(
      'Clip generation workflow failed',
    );
  });

  it('settles the project from the clips the run already created', async () => {
    const harness = rawCutHarness([failedRow('r1', 0)]);

    await expect(generate(harness)).rejects.toThrow(
      'Clip generation workflow failed',
    );

    expect(harness.reconciled).toEqual([['project-1', 'org-1']]);
    expect(harness.projectPatches).toHaveLength(1);
  });
});

describe('ClipperGenerationDispatchService stored transcript', () => {
  // Saved before transcription dropped the speech model's decoding fields;
  // the generation workflow refuses them.
  const stored = {
    avg_logprob: -0.2,
    end: 10,
    id: 0,
    seek: 0,
    start: 0,
    text: 'Post better.',
    tokens: [1, 2],
  };
  const timed = { end: 10, start: 0, text: 'Post better.' };

  it('sends only its timed text to a new generation', async () => {
    const harness = createHarness({
      look: lookWithEngines(ALL_ENGINES),
      projectStatus: 'analyzed',
      results: [],
    });
    Object.assign(harness.project, { transcriptSegments: [stored] });

    await harness.service.generateClips(
      'org-1',
      'user-1',
      'project-1',
      generateDto(),
    );

    expect(harness.generations[0]?.transcriptSegments).toEqual([timed]);
  });

  it('sends only its timed text to a retry', async () => {
    const harness = createHarness({
      look: lookWithEngines(ALL_ENGINES),
      results: [failedRow('r1', 0)],
    });
    Object.assign(harness.project, { transcriptSegments: [stored] });

    await harness.service.retryFailedClips('org-1', 'user-1', 'project-1');

    expect(harness.generations[0]?.transcriptSegments).toEqual([timed]);
  });
});
