import { planStoryboardARollChunks } from '@api/collections/content-runs/services/storyboard-a-roll-plan';
import { storyboardStoredRunConfigSchema } from '@api/collections/content-runs/services/storyboard-imported-run-state.schema';
import { StoryboardLongFormAssemblyService } from '@api/collections/content-runs/services/storyboard-long-form-assembly.service';
import type { StoryboardARollChunk } from '@genfeedai/contracts/api-types/contracts/storyboard-a-roll.contract';
import type { StoryboardCutaway } from '@genfeedai/contracts/api-types/contracts/storyboard-plan.contract';
import type { StoryboardNativeRunConfig } from '@genfeedai/contracts/api-types/contracts/storyboard-run.contract';
import { describe, expect, it, vi } from 'vitest';

const SENTENCE = `${'word '.repeat(19)}end.`;
const NARRATION = Array.from({ length: 10 }, () => SENTENCE).join(' ');

function config(
  cutaways: StoryboardCutaway[] = [],
  chunkStates: Partial<StoryboardARollChunk>[] = [{}],
  narration = NARRATION,
): StoryboardNativeRunConfig {
  const base: StoryboardNativeRunConfig = {
    origin: 'native',
    contract: 'storyboard-run',
    version: 1,
    revision: 3,
    approvedRevision: 3,
    state: 'approved',
    clientRequestId: 'd160833e-d602-4617-a21b-721eb9aa7da8',
    createdByUserId: 'user-1',
    submittedInputHash: 'a'.repeat(64),
    sourceSnapshot: {
      selector: { kind: 'brief', brief: 'Pricing', length: 'long_form' },
      capturedAt: '2026-10-26T12:00:00.000Z',
    },
    plan: {
      videoModelKey: null,
      title: 'Pricing',
      logline: '',
      format: '16:9',
      runtimeBudgetSeconds: null,
      styleReferenceAssetIds: [],
      cast: [
        {
          id: 'presenter',
          name: 'Presenter',
          avatarAssetId: 'avatar-1',
          voiceId: 'voice-1',
          referenceAssetIds: [],
        },
      ],
      shots: [],
      longForm: {
        runtimeBudgetSeconds: 600,
        presenterId: 'presenter',
        segments: [
          {
            id: 'segment-1',
            ordinal: 1,
            narration,
            estimatedSeconds: 84,
            cutaways,
          },
        ],
      },
    },
  };
  const planned = planStoryboardARollChunks(base.plan);
  return {
    ...base,
    aRoll: {
      presenterId: 'presenter',
      modelKey: 'heygen/avatar-iv',
      chunks: planned.map((input, index) => ({
        id: `0000000${index + 1}-0000-4000-8000-000000000000`,
        ordinal: index + 1,
        ...input,
        state: 'ready',
        assetId: `presenter-${index + 1}`,
        durationSeconds: 42,
        actorUserId: 'user-1',
        credits: 0,
        billingMode: 'byok',
        createdAt: '2026-10-26T12:00:00.000Z',
        updatedAt: '2026-10-26T12:00:00.000Z',
        ...chunkStates[index],
      })),
    },
  };
}

/** A faceless run: a voice and no avatar, the narration spoken as speech. */
function facelessConfig(
  cutaways: StoryboardCutaway[],
  chunkStates: Partial<StoryboardARollChunk>[] = [{}],
): StoryboardNativeRunConfig {
  const base = config(cutaways, chunkStates);
  const plan = {
    ...base.plan,
    format: '9:16' as const,
    cast: [
      {
        id: 'presenter',
        name: 'Presenter',
        voiceId: 'voice-1',
        referenceAssetIds: [],
      },
    ],
    longForm: base.plan.longForm && {
      ...base.plan.longForm,
      isFaceless: true,
    },
  };
  return {
    ...base,
    plan,
    aRoll: undefined,
    animatic: {
      presenterId: 'presenter',
      modelKey: 'elevenlabs/flash-v2.5',
      chunks: planStoryboardARollChunks(plan).map((input, index) => ({
        id: `0000000${index + 1}-0000-4000-8000-000000000000`,
        ordinal: index + 1,
        ...input,
        state: 'ready' as const,
        assetId: `speech-${index + 1}`,
        durationSeconds: 42,
        actorUserId: 'user-1',
        credits: 0,
        billingMode: 'byok' as const,
        createdAt: '2026-10-26T12:00:00.000Z',
        updatedAt: '2026-10-26T12:00:00.000Z',
        ...chunkStates[index],
      })),
    },
  };
}

function still(
  id: string,
  startSeconds: number,
  durationSeconds: number,
): StoryboardCutaway {
  return {
    id,
    kind: 'still',
    brief: id,
    assetId: `still-${id}`,
    startSeconds,
    durationSeconds,
  };
}

function setup(
  initial: StoryboardNativeRunConfig,
  providerData: Record<string, unknown> = {},
) {
  const store = {
    read: vi.fn(async () => ({
      record: {},
      config: storyboardStoredRunConfigSchema.parse(structuredClone(initial)),
    })),
  };
  const prisma = {
    ingredient: {
      findMany: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) =>
        where.id.in.map((id) => ({
          id,
          category: id.startsWith('presenter')
            ? 'AVATAR'
            : id.startsWith('still') || id.startsWith('avatar')
              ? 'IMAGE'
              : id.startsWith('speech')
                ? 'VOICE'
                : 'VIDEO',
          status: id.startsWith('failed') ? 'FAILED' : 'GENERATED',
          metadata: { duration: id === 'short-clip' ? 2 : 60 },
          providerData: providerData[id] ?? null,
        })),
      ),
    },
  };
  const editorProjects = {
    create: vi.fn(async (_dto: unknown) => ({ id: 'project-1' })),
  };
  const service = new StoryboardLongFormAssemblyService(
    prisma as never,
    store as never,
    editorProjects as never,
    { ingredientsEndpoint: 'https://cdn.test/ingredients' } as never,
  );
  return { service, editorProjects };
}

const user = { id: 'user-1', userId: 'user-1', organizationId: 'org-1' };

describe('StoryboardLongFormAssemblyService', () => {
  it('opens the presenter and B-roll as an Editor project', async () => {
    const ctx = setup(
      config([
        {
          id: 'cutaway-1',
          kind: 'library_clip',
          brief: 'Desk',
          assetId: 'clip-1',
          startSeconds: 20,
          durationSeconds: 5,
        },
      ]),
    );

    const result = await ctx.service.assemble(
      user as never,
      'brand-1',
      'run-1',
      'aRoll',
    );

    expect(result.editorProjectId).toBe('project-1');
    const created = ctx.editorProjects.create.mock.calls[0]?.[0] as {
      config: { totalDurationFrames: number; settings: { width: number } };
      tracks: {
        name: string;
        type: string;
        volume: number;
        clips: {
          ingredientUrl: string;
          startFrame: number;
          durationFrames: number;
          textOverlay?: { text: string };
        }[];
      }[];
    };
    expect(created.config.totalDurationFrames).toBe(42 * 30);
    expect(created.config.settings.width).toBe(1920);
    expect(created.tracks.map((track) => track.name)).toEqual([
      'Presenter',
      'B-roll',
      'Captions',
    ]);
    // Captions run back to back from the first word to the last frame.
    const captions = created.tracks[2]?.clips ?? [];
    expect(created.tracks[2]?.type).toBe('text');
    expect(captions[0]?.startFrame).toBe(0);
    for (let index = 1; index < captions.length; index++) {
      const before = captions[index - 1];
      expect(captions[index]?.startFrame).toBe(
        (before?.startFrame ?? 0) + (before?.durationFrames ?? 0),
      );
    }
    const last = captions.at(-1);
    expect((last?.startFrame ?? 0) + (last?.durationFrames ?? 0)).toBe(42 * 30);
    expect(
      captions
        .map((clip) => clip.textOverlay?.text.replace(/\n/g, ' '))
        .join(' '),
    ).toBe(NARRATION);
    expect(created.tracks[0]?.clips[0]?.ingredientUrl).toBe(
      'https://cdn.test/ingredients/avatars/presenter-1',
    );
    expect(created.tracks[1]?.volume).toBe(0);
    expect(created.tracks[1]?.clips).toHaveLength(1);
  });

  it('refuses until every chunk of the narration is rendered', async () => {
    const ctx = setup(config([], [{ state: 'submitted' }]));

    await expect(
      ctx.service.assemble(user as never, 'brand-1', 'run-1', 'aRoll'),
    ).rejects.toThrow('Render the presenter track');
  });

  it('leaves out cutaways without finished footage and reports them', async () => {
    const ctx = setup(
      config([
        {
          id: 'cutaway-1',
          kind: 'still',
          brief: 'Chart',
          startSeconds: 5,
          durationSeconds: 5,
        },
        {
          id: 'cutaway-2',
          kind: 'still',
          brief: 'Team',
          assetId: 'failed-still',
          startSeconds: 15,
          durationSeconds: 5,
        },
        {
          id: 'cutaway-3',
          kind: 'library_clip',
          brief: 'Desk',
          assetId: 'clip-1',
          startSeconds: 25,
          durationSeconds: 5,
        },
      ]),
    );

    const result = await ctx.service.assemble(
      user as never,
      'brand-1',
      'run-1',
      'aRoll',
    );

    expect(result.skippedCutawayIds).toEqual(['cutaway-1', 'cutaway-2']);
    const created = ctx.editorProjects.create.mock.calls[0]?.[0] as {
      tracks: { clips: { ingredientId: string }[] }[];
    };
    expect(created.tracks[0]?.clips.length).toBeGreaterThan(0);
    expect(created.tracks[1]?.clips.map((clip) => clip.ingredientId)).toEqual([
      'clip-1',
    ]);
  });

  it('refuses when only a cutaway without footage hides a join', async () => {
    const narration = Array.from({ length: 20 }, () => SENTENCE).join(' ');
    const ctx = setup(
      config(
        [
          {
            id: 'cutaway-1',
            kind: 'still',
            brief: 'Chart',
            startSeconds: 40,
            durationSeconds: 5,
          },
        ],
        [{}, {}],
        narration,
      ),
    );

    await expect(
      ctx.service.assemble(user as never, 'brand-1', 'run-1', 'aRoll'),
    ).rejects.toThrow('with footage around 0:42');
    expect(ctx.editorProjects.create).not.toHaveBeenCalled();
  });

  it('keeps a short clip to its own length', async () => {
    const ctx = setup(
      config([
        {
          id: 'cutaway-1',
          kind: 'library_clip',
          brief: 'Desk',
          assetId: 'short-clip',
          startSeconds: 20,
          durationSeconds: 8,
        },
      ]),
    );

    await ctx.service.assemble(user as never, 'brand-1', 'run-1', 'aRoll');
    const created = ctx.editorProjects.create.mock.calls[0]?.[0] as {
      tracks: { clips: { durationFrames: number }[] }[];
    };
    expect(created.tracks[1]?.clips[0]?.durationFrames).toBe(60);
  });

  it('shows a still cutaway with a push-in for its whole slot', async () => {
    const ctx = setup(
      config([
        {
          id: 'cutaway-1',
          kind: 'still',
          brief: 'Chart',
          assetId: 'still-1',
          startSeconds: 20,
          durationSeconds: 8,
        },
      ]),
    );

    await ctx.service.assemble(user as never, 'brand-1', 'run-1', 'aRoll');
    const created = ctx.editorProjects.create.mock.calls[0]?.[0] as {
      tracks: { clips: { durationFrames: number; mediaType?: string }[] }[];
    };
    expect(created.tracks[1]?.clips[0]?.mediaType).toBe('image');
    expect(created.tracks[1]?.clips[0]?.durationFrames).toBeGreaterThan(60);
  });

  it('opens the animatic as the photo, the speech and the ready B-roll', async () => {
    const final = config([
      {
        id: 'cutaway-1',
        kind: 'still',
        brief: 'Chart',
        startSeconds: 20,
        durationSeconds: 5,
      },
    ]);
    const ctx = setup({
      ...final,
      state: 'storyboard',
      approvedRevision: undefined,
      aRoll: undefined,
      animatic: final.aRoll
        ? {
            ...final.aRoll,
            chunks: final.aRoll.chunks.map((chunk, index) => ({
              ...chunk,
              assetId: `speech-${index + 1}`,
            })),
          }
        : undefined,
    });

    await ctx.service.assemble(user as never, 'brand-1', 'run-1', 'animatic');
    const created = ctx.editorProjects.create.mock.calls[0]?.[0] as {
      config: { name: string };
      tracks: {
        name: string;
        type: string;
        clips: { ingredientId: string; mediaType?: string }[];
      }[];
    };
    expect(created.config.name).toBe('Pricing (animatic)');
    expect(
      created.tracks.map((track) => [track.name, track.clips.length]),
    ).toEqual([
      ['Presenter', 1],
      ['B-roll', 0],
      ['Narration', 1],
      ['Captions', created.tracks[3]?.clips.length],
    ]);
    expect(created.tracks[3]?.clips.length).toBeGreaterThan(0);
    expect(created.tracks[0]?.clips[0]).toMatchObject({
      ingredientId: 'avatar-1',
      mediaType: 'image',
    });
    expect(created.tracks[2]?.type).toBe('audio');
  });

  describe('a faceless video', () => {
    // 84 s of drafted speech spoken in 42 s, so cutaways land at half scale.
    const covering = [still('one', 0, 40), still('two', 40, 44)];

    it('opens the B-roll, the voiceover and captions with no presenter track', async () => {
      const ctx = setup(facelessConfig(covering));

      const result = await ctx.service.assemble(
        user as never,
        'brand-1',
        'run-1',
        'aRoll',
      );

      expect(result.skippedCutawayIds).toEqual([]);
      const created = ctx.editorProjects.create.mock.calls[0]?.[0] as {
        config: { name: string; settings: { width: number } };
        tracks: {
          name: string;
          type: string;
          volume: number;
          clips: { startFrame: number; durationFrames: number }[];
        }[];
      };
      expect(created.config.name).toBe('Pricing');
      expect(created.config.settings.width).toBe(1080);
      expect(created.tracks.map((track) => track.name)).toEqual([
        'B-roll',
        'Narration',
        'Captions',
      ]);
      expect(created.tracks[1]?.type).toBe('audio');
      // The pictures run back to back from the first frame to the last.
      const pictures = created.tracks[0]?.clips ?? [];
      expect(pictures[0]?.startFrame).toBe(0);
      const end = pictures.reduce((cursor, clip) => {
        expect(clip.startFrame).toBe(cursor);
        return cursor + clip.durationFrames;
      }, 0);
      expect(end).toBe(42 * 30);
    });

    it('opens the same finished edit from the animatic track', async () => {
      const ctx = setup(facelessConfig(covering));

      await ctx.service.assemble(user as never, 'brand-1', 'run-1', 'animatic');

      const created = ctx.editorProjects.create.mock.calls[0]?.[0] as {
        config: { name: string };
        tracks: { name: string }[];
      };
      expect(created.config.name).toBe('Pricing');
      expect(created.tracks.map((track) => track.name)).toEqual([
        'B-roll',
        'Narration',
        'Captions',
      ]);
    });

    it('keeps every frame covered when slot boundaries fall between frames', async () => {
      const ctx = setup(
        facelessConfig([
          still('a', 0, 20.16),
          still('b', 20.16, 20.16),
          still('c', 40.32, 43.68),
        ]),
      );

      await ctx.service.assemble(user as never, 'brand-1', 'run-1', 'aRoll');

      const created = ctx.editorProjects.create.mock.calls[0]?.[0] as {
        tracks: { clips: { startFrame: number; durationFrames: number }[] }[];
      };
      const end = (created.tracks[0]?.clips ?? []).reduce((cursor, clip) => {
        expect(clip.startFrame).toBe(cursor);
        return cursor + clip.durationFrames;
      }, 0);
      expect(end).toBe(42 * 30);
    });

    it('refuses a library clip that ends before its slot does', async () => {
      const ctx = setup(
        facelessConfig([
          {
            id: 'clip',
            kind: 'library_clip',
            brief: 'clip',
            assetId: 'short-clip',
            startSeconds: 0,
            durationSeconds: 40,
          },
          still('two', 40, 44),
        ]),
      );

      await expect(
        ctx.service.assemble(user as never, 'brand-1', 'run-1', 'aRoll'),
      ).rejects.toThrow('nothing is on screen there');
      expect(ctx.editorProjects.create).not.toHaveBeenCalled();
    });

    it('refuses when no cutaway shows what is said', async () => {
      const ctx = setup(facelessConfig([still('one', 20, 20)]));

      await expect(
        ctx.service.assemble(user as never, 'brand-1', 'run-1', 'aRoll'),
      ).rejects.toThrow('nothing is on screen there');
      expect(ctx.editorProjects.create).not.toHaveBeenCalled();
    });

    it('refuses until the narration is spoken', async () => {
      const ctx = setup(facelessConfig(covering, [{ state: 'submitted' }]));

      await expect(
        ctx.service.assemble(user as never, 'brand-1', 'run-1', 'aRoll'),
      ).rejects.toThrow('Speak the narration');
    });

    it('times captions to the spoken words when the provider reported them', async () => {
      // 200 words, one every 0.2 s: the speech ends well before 42 s.
      const words = Array.from({ length: 200 }, (_, index) => [
        index * 0.2,
        index * 0.2 + 0.15,
      ]);
      const timed = setup(facelessConfig(covering), {
        'speech-1': { speechWordTimings: words },
      });
      const estimated = setup(facelessConfig(covering));

      await timed.service.assemble(user as never, 'brand-1', 'run-1', 'aRoll');
      await estimated.service.assemble(
        user as never,
        'brand-1',
        'run-1',
        'aRoll',
      );

      const secondCue = (ctx: typeof timed): number | undefined => {
        const created = ctx.editorProjects.create.mock.calls[0]?.[0] as
          | {
              tracks: { name: string; clips: { startFrame: number }[] }[];
            }
          | undefined;
        return created?.tracks.find((track) => track.name === 'Captions')
          ?.clips[1]?.startFrame;
      };
      // A vertical cue holds 10 words, so the second starts at word 10, which
      // is spoken at 2.0 s, not at 10/200 of the 42 s clip.
      expect(secondCue(timed)).toBe(Math.round(10 * 0.2 * 30));
      expect(secondCue(estimated)).not.toBe(secondCue(timed));
    });
  });
});
