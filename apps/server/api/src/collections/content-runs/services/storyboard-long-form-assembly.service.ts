import { randomUUID } from 'node:crypto';
import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import {
  matchStoryboardARollChunks,
  planStoryboardARollChunks,
  storyboardARollPresenter,
} from '@api/collections/content-runs/services/storyboard-a-roll-plan';
import {
  buildLongFormCaptions,
  buildLongFormTimeline,
  coverFacelessTimeline,
  type LongFormTimeline,
} from '@api/collections/content-runs/services/storyboard-long-form-timeline';
import {
  type StoryboardVideoFormat,
  storyboardVideoFormat,
} from '@api/collections/content-runs/services/storyboard-plan-state';
import { StoryboardRunStoreService } from '@api/collections/content-runs/services/storyboard-run-store.service';
import { EditorProjectsService } from '@api/collections/editor-projects/editor-projects.service';
import { wrapCompositionText } from '@api/collections/editor-projects/utils/remotion-composition.util';
import { scopedWhere } from '@api/index';
import {
  readSpeechWordTimings,
  SPEECH_WORD_TIMINGS_KEY,
  type SpeechWordTiming,
} from '@api/services/integrations/elevenlabs/elevenlabs-word-timings.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  categoryToPlural,
  EditorProjectStatus,
  EditorTrackType,
  IngredientFormat,
} from '@genfeedai/contracts';
import type {
  StoryboardARollChunk,
  StoryboardPresenterTrack,
} from '@genfeedai/contracts/api-types/contracts/storyboard-a-roll.contract';
import type { StoryboardPlan } from '@genfeedai/contracts/api-types/contracts/storyboard-plan.contract';
import type {
  IEditorClip,
  IEditorProjectSettings,
  IEditorTrack,
} from '@genfeedai/contracts/interfaces';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import { ConflictException, Injectable } from '@nestjs/common';

export const LONG_FORM_EDIT_FPS = 30;

/** A cutaway may be a still; the presenter is a video, or speech in a draft. */
const FOOTAGE_CATEGORIES = [
  'VIDEO',
  'AVATAR',
  'VIDEO_EDIT',
  'IMAGE',
  'VOICE',
  'AUDIO',
] as const;
const READY_STATUSES = new Set(['GENERATED', 'VALIDATED', 'UPLOADED']);

/** Editor frame settings for each video shape. */
export const STORYBOARD_EDIT_SETTINGS: Record<
  StoryboardVideoFormat,
  Pick<IEditorProjectSettings, 'format' | 'width' | 'height'>
> = {
  '16:9': { format: IngredientFormat.LANDSCAPE, width: 1920, height: 1080 },
  '9:16': { format: IngredientFormat.PORTRAIT, width: 1080, height: 1920 },
  '1:1': { format: IngredientFormat.SQUARE, width: 1080, height: 1080 },
};

/** Caption line width in characters; a cue holds at most two lines. */
const CAPTION_LINE_CHARACTERS: Record<StoryboardVideoFormat, number> = {
  '16:9': 42,
  '9:16': 26,
  '1:1': 30,
};

interface FootageAsset {
  category: string;
  durationSeconds?: number;
}

function clock(seconds: number): string {
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

function frames(seconds: number): number {
  return Math.round(seconds * LONG_FORM_EDIT_FPS);
}

/** Burned-in captions of the narration, low in the frame over every track. */
function captionTrack(
  chunks: readonly StoryboardARollChunk[],
  format: StoryboardVideoFormat,
  totalDurationFrames: number,
  wordTimings: ReadonlyMap<string, readonly SpeechWordTiming[]>,
): IEditorTrack {
  const { width, height } = STORYBOARD_EDIT_SETTINGS[format];
  const lineCharacters = CAPTION_LINE_CHARACTERS[format];
  const clips = buildLongFormCaptions(
    chunks,
    lineCharacters * 2,
    wordTimings,
  ).map((caption): IEditorClip => {
    const startFrame = Math.min(
      frames(caption.startSeconds),
      totalDurationFrames - 1,
    );
    const durationFrames = Math.max(
      1,
      Math.min(
        frames(caption.startSeconds + caption.durationSeconds),
        totalDurationFrames,
      ) - startFrame,
    );
    return {
      id: randomUUID(),
      ingredientId: '',
      ingredientUrl: '',
      startFrame,
      durationFrames,
      sourceStartFrame: 0,
      sourceEndFrame: durationFrames,
      effects: [],
      textOverlay: {
        text: wrapCompositionText(caption.text, lineCharacters),
        position: { x: 50, y: 86 },
        fontSize: Math.round(Math.min(width, height) * 0.046),
        color: '#FFFFFF',
        fontFamily: 'Arial',
        fontWeight: 700,
        backgroundColor: 'rgba(0, 0, 0, 0.6)',
        padding: 12,
      },
    };
  });
  return {
    id: randomUUID(),
    type: EditorTrackType.TEXT,
    name: 'Captions',
    isMuted: false,
    isLocked: false,
    volume: 100,
    clips,
  };
}

/** The plan without the given cutaways, for laying out the edit. */
function withoutCutaways(
  plan: StoryboardPlan,
  cutawayIds: ReadonlySet<string>,
): StoryboardPlan {
  if (!plan.longForm) return plan;
  return {
    ...plan,
    longForm: {
      ...plan.longForm,
      segments: plan.longForm.segments.map((segment) => ({
        ...segment,
        cutaways: segment.cutaways.filter(
          (cutaway) => !cutawayIds.has(cutaway.id),
        ),
      })),
    },
  };
}

/**
 * Builds the long-form edit (#8224): the presenter renders back to back on
 * the A-roll track and the cutaways on a B-roll track above it, opened as an
 * Editor project the creator or the agent finishes and exports.
 */
@Traced()
@Injectable()
export class StoryboardLongFormAssemblyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly store: StoryboardRunStoreService,
    private readonly editorProjects: EditorProjectsService,
    private readonly config: ConfigService,
  ) {}

  async assemble(
    user: AuthenticatedUser,
    brandId: string,
    runId: string,
    track: StoryboardPresenterTrack,
  ): Promise<{
    editorProjectId: string;
    skippedCutawayIds: string[];
    timeline: LongFormTimeline;
  }> {
    const { organizationId } = user;
    const { config } = await this.store.read(organizationId, brandId, runId);
    const { plan } = config;
    if (!plan.longForm)
      throw new ConflictException(
        'Only a long-form storyboard is assembled this way.',
      );
    // A faceless video has no presenter render: its spoken narration is the
    // voiceover of the finished edit, so both tracks open that one edit.
    const isFaceless = plan.longForm.isFaceless === true;
    const source = isFaceless ? 'animatic' : track;
    const isDraft = !isFaceless && track === 'animatic';
    const isSpeech = source === 'animatic';
    const chunks = this.readyChunks(
      plan,
      config[source]?.chunks,
      isSpeech,
      isFaceless,
    );
    const cutawayFootage = await this.readFootage(
      organizationId,
      brandId,
      plan.longForm.segments.flatMap((segment) =>
        segment.cutaways.flatMap((cutaway) =>
          cutaway.assetId ? [cutaway.assetId] : [],
        ),
      ),
      true,
    );
    // A cutaway whose still failed or never came is left out of the final
    // edit and reported, so the presenter stays on screen there. A draft keeps
    // every cutaway and shows the presenter where footage is missing.
    const skippedCutawayIds = isDraft
      ? []
      : plan.longForm.segments.flatMap((segment) =>
          segment.cutaways.flatMap((cutaway) =>
            cutaway.assetId && cutawayFootage.has(cutaway.assetId)
              ? []
              : [cutaway.id],
          ),
        );
    const timeline = buildLongFormTimeline(
      skippedCutawayIds.length
        ? withoutCutaways(plan, new Set(skippedCutawayIds))
        : plan,
      chunks,
    );
    // A draft has no picture joins to hide and may run ahead of its B-roll.
    if (!isDraft && !isFaceless && timeline.uncoveredJoins.length)
      throw new ConflictException(
        `Add a cutaway with footage around ${timeline.uncoveredJoins.map(clock).join(', ')} to hide where the presenter renders meet.`,
      );
    // Nothing but the cutaways is on screen in a faceless video, so they must
    // cover the whole narration.
    // A video shorter than its slot shows nothing for the rest of the slot.
    const facelessCover = isFaceless
      ? coverFacelessTimeline(
          timeline,
          new Map(
            [...cutawayFootage].flatMap(([id, asset]) =>
              asset.category !== 'IMAGE' && asset.durationSeconds !== undefined
                ? [[id, asset.durationSeconds] as const]
                : [],
            ),
          ),
        )
      : undefined;
    if (facelessCover?.gaps.length)
      throw new ConflictException(
        `Add a cutaway with footage around ${facelessCover.gaps.map((gap) => clock(gap.atSeconds)).join(', ')}: nothing is on screen there.`,
      );

    const presenter = isDraft ? storyboardARollPresenter(plan) : undefined;
    const footage = await this.readFootage(organizationId, brandId, [
      ...timeline.aRoll.map((item) => item.assetId),
      ...(presenter ? [presenter.avatarAssetId] : []),
    ]);
    for (const [id, asset] of cutawayFootage) footage.set(id, asset);
    const presenterCategory = isSpeech
      ? ['VOICE', 'AUDIO']
      : ['VIDEO', 'AVATAR', 'VIDEO_EDIT'];
    if (
      timeline.aRoll.some(
        (item) =>
          !presenterCategory.includes(
            footage.get(item.assetId)?.category ?? '',
          ),
      )
    )
      throw new ConflictException(
        isSpeech
          ? 'The animatic narration must be speech.'
          : 'The presenter track must be video.',
      );
    const totalDurationFrames = frames(timeline.totalSeconds);
    const wordTimings = isSpeech
      ? await this.readWordTimings(
          organizationId,
          brandId,
          chunks.flatMap((chunk) => (chunk.assetId ? [chunk.assetId] : [])),
          chunks,
        )
      : new Map<string, SpeechWordTiming[]>();
    const tracks = [
      ...(facelessCover
        ? this.buildFacelessTracks(
            { ...timeline, cutaways: facelessCover.cutaways },
            footage,
          )
        : presenter
          ? this.buildDraftTracks(timeline, footage, presenter.avatarAssetId)
          : this.buildTracks(timeline, footage)),
      captionTrack(
        chunks,
        storyboardVideoFormat(plan),
        totalDurationFrames,
        wordTimings,
      ),
    ];
    const project = await this.editorProjects.create({
      brandId,
      config: {
        name: `${plan.title || (isFaceless ? 'Faceless video' : 'Long-form video')}${isDraft ? ' (animatic)' : ''}`,
        settings: {
          ...STORYBOARD_EDIT_SETTINGS[storyboardVideoFormat(plan)],
          backgroundColor: '#000000',
          fps: LONG_FORM_EDIT_FPS,
        },
        status: EditorProjectStatus.DRAFT,
        totalDurationFrames,
        storyboardRunId: runId,
      },
      organizationId,
      tracks,
      userId: user.userId ?? user.id,
    } as Parameters<EditorProjectsService['create']>[0]);
    return { editorProjectId: String(project.id), skippedCutawayIds, timeline };
  }

  /** Every chunk of the current narration, rendered and measured. */
  private readyChunks(
    plan: StoryboardPlan,
    rendered: readonly StoryboardARollChunk[] = [],
    isSpeech = false,
    isFaceless = false,
  ): StoryboardARollChunk[] {
    const matches = matchStoryboardARollChunks(
      planStoryboardARollChunks(plan),
      rendered,
    );
    const chunks = matches.flatMap(({ previous }) =>
      previous?.state === 'ready' &&
      previous.assetId &&
      previous.durationSeconds !== undefined
        ? [previous]
        : [],
    );
    if (chunks.length !== matches.length)
      throw new ConflictException(
        isFaceless
          ? 'Speak the narration for the current script first (stage animatic).'
          : isSpeech
            ? 'Draft the animatic narration for the current script first.'
            : 'Render the presenter track for the current narration first.',
      );
    return chunks;
  }

  /**
   * Finished footage by id. A missing or unfinished asset fails the edit,
   * or with `skipUnusable` is left out of the edit.
   */
  private async readFootage(
    organizationId: string,
    brandId: string,
    assetIds: readonly string[],
    skipUnusable = false,
  ): Promise<Map<string, FootageAsset>> {
    const ids = [...new Set(assetIds)];
    const rows = await this.prisma.ingredient.findMany({
      where: scopedWhere(organizationId, {
        brandId,
        id: { in: ids },
        category: { in: [...FOOTAGE_CATEGORIES] },
      }),
      select: {
        id: true,
        category: true,
        status: true,
        metadata: { select: { duration: true } },
      },
    });
    const footage = new Map<string, FootageAsset>();
    for (const row of rows) {
      if (!READY_STATUSES.has(row.status)) continue;
      const duration = row.metadata?.duration;
      footage.set(row.id, {
        category: row.category,
        ...(typeof duration === 'number' && duration > 0
          ? { durationSeconds: duration }
          : {}),
      });
    }
    const unusable = ids.filter((id) => !footage.has(id));
    if (unusable.length && !skipUnusable)
      throw new ConflictException(
        'Some footage is not a finished image or video of this brand. Replace it and try again.',
      );
    return footage;
  }

  private clip(
    assetId: string,
    asset: FootageAsset,
    startSeconds: number,
    durationSeconds: number,
    volume: number,
  ): IEditorClip {
    const isStill = asset.category === 'IMAGE';
    // A clip shorter than its slot holds the slot only as long as it runs; a
    // still holds it for as long as it is needed.
    // Both ends are rounded once, so back-to-back slots share a frame
    // boundary and leave no frame uncovered.
    const startFrame = frames(startSeconds);
    const durationFrames = Math.max(
      1,
      Math.min(
        frames(startSeconds + durationSeconds) - startFrame,
        !isStill && asset.durationSeconds !== undefined
          ? frames(asset.durationSeconds)
          : Number.POSITIVE_INFINITY,
      ),
    );
    return {
      id: randomUUID(),
      ingredientId: assetId,
      ingredientUrl: `${this.config.ingredientsEndpoint}/${categoryToPlural(asset.category)}/${assetId}`,
      startFrame,
      durationFrames,
      sourceStartFrame: 0,
      sourceEndFrame: durationFrames,
      effects: [],
      volume,
      ...(isStill ? { mediaType: 'image' as const } : {}),
    };
  }

  private buildTracks(
    timeline: LongFormTimeline,
    footage: ReadonlyMap<string, FootageAsset>,
  ): IEditorTrack[] {
    const asset = (id: string): FootageAsset => {
      const found = footage.get(id);
      if (!found) throw new ConflictException('Footage is missing.');
      return found;
    };
    return [
      {
        id: randomUUID(),
        type: EditorTrackType.VIDEO,
        name: 'Presenter',
        isMuted: false,
        isLocked: false,
        volume: 100,
        clips: timeline.aRoll.map((item) =>
          this.clip(
            item.assetId,
            asset(item.assetId),
            item.startSeconds,
            item.durationSeconds,
            100,
          ),
        ),
      },
      {
        id: randomUUID(),
        type: EditorTrackType.VIDEO,
        name: 'B-roll',
        isMuted: false,
        isLocked: false,
        // The presenter keeps talking under the B-roll.
        volume: 0,
        clips: timeline.cutaways.flatMap((item) =>
          item.assetId
            ? [
                this.clip(
                  item.assetId,
                  asset(item.assetId),
                  item.startSeconds,
                  item.durationSeconds,
                  0,
                ),
              ]
            : [],
        ),
      },
    ];
  }

  /**
   * A faceless video: the B-roll covering the whole video with the narration
   * speaking over it. No presenter track.
   */
  private buildFacelessTracks(
    timeline: LongFormTimeline,
    footage: ReadonlyMap<string, FootageAsset>,
  ): IEditorTrack[] {
    const [, bRoll] = this.buildTracks({ ...timeline, aRoll: [] }, footage);
    return [
      ...(bRoll ? [{ ...bRoll, volume: 100 }] : []),
      this.narrationTrack(timeline, footage),
    ];
  }

  /** The spoken narration chunks, back to back on one audio track. */
  private narrationTrack(
    timeline: LongFormTimeline,
    footage: ReadonlyMap<string, FootageAsset>,
  ): IEditorTrack {
    return {
      id: randomUUID(),
      type: EditorTrackType.AUDIO,
      name: 'Narration',
      isMuted: false,
      isLocked: false,
      volume: 100,
      clips: timeline.aRoll.map((item) => {
        const speech = footage.get(item.assetId);
        if (!speech) throw new ConflictException('Narration is missing.');
        return this.clip(
          item.assetId,
          speech,
          item.startSeconds,
          item.durationSeconds,
          100,
        );
      }),
    };
  }

  /** Word timings of each spoken chunk, where the speech provider reported them. */
  private async readWordTimings(
    organizationId: string,
    brandId: string,
    assetIds: readonly string[],
    chunks: readonly StoryboardARollChunk[],
  ): Promise<Map<string, SpeechWordTiming[]>> {
    const rows = await this.prisma.ingredient.findMany({
      where: scopedWhere(organizationId, {
        brandId,
        id: { in: [...new Set(assetIds)] },
      }),
      select: { id: true, providerData: true },
    });
    const byAsset = new Map<string, SpeechWordTiming[]>();
    for (const row of rows) {
      const data = row.providerData;
      const words =
        data && typeof data === 'object' && !Array.isArray(data)
          ? readSpeechWordTimings(
              (data as Record<string, unknown>)[SPEECH_WORD_TIMINGS_KEY],
            )
          : undefined;
      if (words) byAsset.set(row.id, words);
    }
    const byChunk = new Map<string, SpeechWordTiming[]>();
    for (const chunk of chunks) {
      const words = chunk.assetId ? byAsset.get(chunk.assetId) : undefined;
      if (words) byChunk.set(chunk.id, words);
    }
    return byChunk;
  }

  /**
   * The animatic: the presenter's photo for the whole video, the drafted
   * speech on an audio track, and whatever B-roll is ready above it.
   */
  private buildDraftTracks(
    timeline: LongFormTimeline,
    footage: ReadonlyMap<string, FootageAsset>,
    avatarAssetId: string,
  ): IEditorTrack[] {
    const [, bRoll] = this.buildTracks(
      {
        ...timeline,
        aRoll: [],
        cutaways: timeline.cutaways.filter(
          (item) => item.assetId && footage.has(item.assetId),
        ),
      },
      footage,
    );
    const photo = footage.get(avatarAssetId);
    if (photo?.category !== 'IMAGE')
      throw new ConflictException('The presenter needs an avatar image.');
    return [
      {
        id: randomUUID(),
        type: EditorTrackType.VIDEO,
        name: 'Presenter',
        isMuted: false,
        isLocked: false,
        volume: 100,
        clips: [this.clip(avatarAssetId, photo, 0, timeline.totalSeconds, 100)],
      },
      ...(bRoll ? [bRoll] : []),
      this.narrationTrack(timeline, footage),
    ];
  }
}
