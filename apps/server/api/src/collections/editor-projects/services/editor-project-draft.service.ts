import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { CreateEditorProjectDto } from '@api/collections/editor-projects/dto/create-editor-project.dto';
import { EditorProjectsService } from '@api/collections/editor-projects/editor-projects.service';
import type { EditorProjectDocument } from '@api/collections/editor-projects/schemas/editor-project.schema';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import {
  EditorProjectStatus,
  EditorTrackType,
  IngredientCategory,
  IngredientFormat,
} from '@genfeedai/contracts';
import type {
  IEditorProjectSeed,
  IEditorTrack,
} from '@genfeedai/contracts/interfaces';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';
import { v4 as uuidv4 } from 'uuid';

const DEFAULT_FPS = 30;
const DEFAULT_DURATION_FRAMES = DEFAULT_FPS * 10;

/**
 * Creates an Editor draft. The Editor's New Project button, the Studio
 * "Open in Editor" actions and the agent's `open_in_editor` tool all create
 * through here, so a seeded draft looks the same wherever it was opened from.
 */
@Traced()
@Injectable()
export class EditorProjectDraftService {
  constructor(
    private readonly configService: ConfigService,
    private readonly editorProjectsService: EditorProjectsService,
    private readonly ingredientsService: IngredientsService,
    private readonly loggerService: LoggerService,
    private readonly metadataService: MetadataService,
  ) {}

  async create(
    user: User,
    createDto: CreateEditorProjectDto,
  ): Promise<EditorProjectDocument> {
    const name = createDto.name?.trim() || 'Untitled Project';
    let settings = {
      backgroundColor: createDto.settings?.backgroundColor || '#000000',
      format: createDto.settings?.format || IngredientFormat.LANDSCAPE,
      fps: createDto.settings?.fps || DEFAULT_FPS,
      height: createDto.settings?.height || 1080,
      width: createDto.settings?.width || 1920,
    };
    let totalDurationFrames =
      createDto.totalDurationFrames || DEFAULT_DURATION_FRAMES;
    let tracks: unknown[] = Array.isArray(createDto.tracks)
      ? createDto.tracks
      : [];

    // Seed videos become ordered clips on one video track, back to back, so a
    // Generate result, a Clips result or a storyboard's shots open ready to
    // finish. Each clip keeps its source ingredient as lineage.
    const sourceVideoIds = createDto.sourceVideoIds ?? [];
    if (sourceVideoIds.length > 0) {
      const seeded = await this.buildSeededVideoTrack(user, sourceVideoIds);
      settings = seeded.settings;
      totalDurationFrames = seeded.totalDurationFrames;
      tracks = [seeded.track];
    }

    // Prisma columns: organizationId/userId/brandId + tracks Json + config Json.
    // Domain fields (name/settings/status/duration) live under config and are
    // flattened on read via BaseService.normalizeDocument.
    return this.editorProjectsService.create({
      ...(user.brandId ? { brandId: user.brandId } : {}),
      config: {
        name,
        settings,
        status: EditorProjectStatus.DRAFT,
        totalDurationFrames,
        ...(sourceVideoIds.length > 0 ? { sourceVideoIds } : {}),
      },
      organizationId: user.organizationId,
      tracks,
      userId: user.userId ?? user.id,
    } as CreateEditorProjectDto);
  }

  /**
   * Resolves every seed video in the caller's organization and brand, skipping
   * nothing: a missing, deleted or foreign video fails the whole create rather
   * than silently dropping a shot from the sequence.
   */
  private async buildSeededVideoTrack(
    user: User,
    sourceVideoIds: readonly string[],
  ): Promise<IEditorProjectSeed> {
    const fps = DEFAULT_FPS;
    const sources = await Promise.all(
      sourceVideoIds.map(async (videoId) => {
        const video = await this.ingredientsService.findOne({
          ...(user.brandId ? { brandId: user.brandId } : {}),
          category: IngredientCategory.VIDEO,
          id: videoId,
          isDeleted: false,
          organizationId: user.organizationId,
        });

        if (!video) {
          throw new NotFoundException('Source video', videoId);
        }

        const metadata = await this.metadataService.findOne({
          ingredients: { some: { id: videoId } },
        });

        if (!metadata) {
          this.loggerService.warn(
            `Metadata missing for video ${videoId}, using defaults`,
          );
        }

        return { metadata, video, videoId };
      }),
    );

    const [first] = sources;
    const width = first.metadata?.width || 1920;
    const height = first.metadata?.height || 1080;
    let startFrame = 0;
    const clips: IEditorTrack['clips'] = sources.map(
      ({ metadata, video, videoId }) => {
        const durationFrames = Math.round((metadata?.duration || 10) * fps);
        const clip = {
          durationFrames,
          effects: [],
          id: uuidv4(),
          ingredientId: videoId,
          ingredientUrl: `${this.configService.ingredientsEndpoint}/videos/${videoId}`,
          sourceEndFrame: durationFrames,
          sourceStartFrame: 0,
          startFrame,
          thumbnailUrl:
            typeof video.thumbnailUrl === 'string'
              ? video.thumbnailUrl
              : undefined,
        };
        startFrame += durationFrames;
        return clip;
      },
    );

    return {
      settings: {
        backgroundColor: '#000000',
        format:
          height > width
            ? IngredientFormat.PORTRAIT
            : IngredientFormat.LANDSCAPE,
        fps,
        height,
        width,
      },
      totalDurationFrames: startFrame,
      track: {
        clips,
        id: uuidv4(),
        isLocked: false,
        isMuted: false,
        name: 'Video 1',
        type: EditorTrackType.VIDEO,
        volume: 100,
      },
    };
  }
}
