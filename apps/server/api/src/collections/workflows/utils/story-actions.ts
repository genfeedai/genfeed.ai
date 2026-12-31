import { randomUUID } from 'node:crypto';
import type { WorkflowEngineExecutorHelperService } from '@api/collections/workflows/services/workflow-engine-executor-helper.service';
import { readStreamCapped } from '@api/collections/workflows/utils/annotation-image-render.util';
import {
  type StoryAssetWrite,
  saveStoryAsset,
} from '@api/collections/workflows/utils/story-asset';
import {
  generateSong,
  radioMix,
} from '@api/collections/workflows/utils/story-audio';
import { pictureBook } from '@api/collections/workflows/utils/story-book';
import { renderStory } from '@api/collections/workflows/utils/story-export';
import {
  FILM_ITEM_KINDS,
  type RenderStory,
} from '@api/events/event-film-render';
import { renderFilmPoster } from '@api/events/event-film-story';
import type { ByokService } from '@api/services/byok/byok.service';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import type { FileQueueService } from '@api/services/files-microservice/queue/file-queue.service';
import type { FalService } from '@api/services/integrations/fal/services/fal.service';
import type { GenerationKindAccessService } from '@api/shared/services/generation-kind-access/generation-kind-access.service';
import {
  ByokProvider,
  FileInputType,
  IngredientCategory,
  MetadataExtension,
} from '@genfeedai/contracts';
import { FILM_ASPECT_RATIOS } from '@genfeedai/contracts/constants';
import {
  buildActionExecutionInput,
  type WorkflowEngine,
} from '@genfeedai/workflows/engine';
import { z } from 'zod';

const scenesSchema = z
  .array(
    z.object({ imageUrl: z.string(), narration: z.string().min(1).max(140) }),
  )
  .min(1)
  .max(24);
/** One result wired to a list arrives on its own, without the list. */
const listOf = <T extends z.ZodType>(entry: T, min: number, max: number) =>
  z.preprocess(
    (value) => (Array.isArray(value) ? value : [value]),
    z.array(entry).min(min).max(max),
  );
const shotsSchema = listOf(z.object({ videoUrl: z.string() }), 1, 24);
/** Upright unless the workflow asks for a wide film. */
const isWideSchema = z
  .enum(FILM_ASPECT_RATIOS)
  .default(FILM_ASPECT_RATIOS.portrait)
  .transform((ratio) => ratio === FILM_ASPECT_RATIOS.landscape);
const titleSchema = z.string().min(1).max(320);
const image = [IngredientCategory.IMAGE, IngredientCategory.AVATAR];
const audio = [
  IngredientCategory.AUDIO,
  IngredientCategory.MUSIC,
  IngredientCategory.VOICE,
];
interface Services {
  generationKinds: GenerationKindAccessService;
  helper: WorkflowEngineExecutorHelperService;
  files: FilesClientService;
  queue: FileQueueService;
  base: string;
  byok?: ByokService;
  fal?: FalService;
}

/** Customer workflows must resolve every input through their own Library.
 * The guest executor has separate authority over its order's private keys. */
export function registerStoryActions(
  engine: WorkflowEngine,
  { files, generationKinds, helper, base, queue, byok, fal }: Services,
) {
  for (const action of [
    'story.poster-overlay',
    'story.picture-book',
    'story.radio-mix',
    'story.generate-song',
    'story.compose-film',
  ]) {
    engine.registerExecutor(action, async (node, inputs, context) => {
      const input = buildActionExecutionInput(node.config, inputs);
      const { organizationId, userId, brandId } = context;
      if (!organizationId || !userId) throw new Error('Sign in to run a story');
      const sources: { id: string; brandId: string }[] = [];
      const resolve = async (
        url: unknown,
        categories: IngredientCategory[],
      ) => {
        const asset = await helper.requireMediaAsset(
          url,
          organizationId,
          categories,
        );
        if (brandId && asset.brandId !== brandId)
          throw new Error('Story asset is outside this brand');
        sources.push(asset);
        return asset;
      };
      const read = async (url: unknown, categories: IngredientCategory[]) => {
        const asset = await resolve(url, categories);
        return readStreamCapped(
          await files.getFileFromS3(asset.storageKey, asset.storageType),
          25 * 1024 * 1024,
        );
      };
      const requireBrand = () => {
        const owner = brandId ?? sources[0]?.brandId;
        if (!owner) throw new Error('Choose a brand to run this story step');
        return owner;
      };
      const keep = (
        category: IngredientCategory,
        extension: MetadataExtension,
        write: StoryAssetWrite,
        label?: string,
      ) =>
        saveStoryAsset(
          helper,
          { organizationId, userId },
          {
            brandId: requireBrand(),
            category,
            extension,
            label,
            sourceIds: sources.map(({ id }) => id),
          },
          write,
        );
      const upload =
        (data: Buffer, type: string, contentType: string): StoryAssetWrite =>
        (ingredientId) =>
          files.uploadToS3(ingredientId, type, {
            type: FileInputType.BUFFER,
            contentType,
            data,
          });
      const keepSound = (mp3: Buffer) =>
        keep(
          IngredientCategory.MUSIC,
          MetadataExtension.MP3,
          upload(mp3, 'musics', 'audio/mpeg'),
        );
      switch (action) {
        case 'story.poster-overlay': {
          const title = titleSchema.parse(input.title);
          const bytes = await renderFilmPoster(
            files,
            await read(input.imageUrl, image),
            title,
          );
          const poster = await keep(
            IngredientCategory.IMAGE,
            MetadataExtension.JPG,
            upload(bytes, 'images', 'image/jpeg'),
            title,
          );
          return {
            ...poster,
            posterUrl: helper.buildImageIngredientUrl(poster.id),
          };
        }
        case 'story.picture-book': {
          const pages = scenesSchema.parse(input.scenes).map((s) => ({
            narration: s.narration,
            read: () => read(s.imageUrl, image),
          }));
          const title = titleSchema.parse(input.title);
          const pdf = await pictureBook(
            files,
            title,
            pages,
            Number(input.pageCount ?? 12),
            isWideSchema.parse(input.aspectRatio),
          );
          const book = await keep(
            IngredientCategory.DOCUMENT,
            MetadataExtension.PDF,
            upload(pdf, 'documents', 'application/pdf'),
            title,
          );
          return {
            ...book,
            pdfUrl: helper.buildIngredientUrl(book.id, 'documents'),
          };
        }
        case 'story.generate-song': {
          await generationKinds.assertGenerationKindAllowed(
            organizationId,
            'music',
          );
          const key = await byok?.resolveApiKey(
            organizationId,
            ByokProvider.FAL,
          );
          if (!key?.apiKey || !fal)
            throw new Error('Connect a fal key to generate an original song');
          requireBrand();
          const song = await keepSound(
            await generateSong(fal, input, key.apiKey),
          );
          return { ...song, songUrl: helper.buildMusicIngredientUrl(song.id) };
        }
        case 'story.radio-mix': {
          const mp3 = await radioMix(
            await read(input.narrationUrl, audio),
            await read(input.musicUrl, audio),
            Number(input.durationSeconds ?? 600),
          );
          const mix = await keepSound(mp3);
          return { ...mix, audioUrl: helper.buildMusicIngredientUrl(mix.id) };
        }
        default: {
          const clips = shotsSchema.parse(input.clips);
          const kinds =
            FILM_ITEM_KINDS[
              isWideSchema.parse(input.aspectRatio) ? 'landscape' : 'portrait'
            ];
          const voices = listOf(
            z.object({
              audioUrl: z.string(),
              duration: z.number().positive().max(60),
            }),
            clips.length,
            clips.length + 1,
          ).parse(input.narration);
          const story: RenderStory = {
            sceneCount: clips.length,
            items: [],
            orderId: context.runId,
            names: [z.string().max(320).parse(input.names)],
            addons: voices.length > clips.length ? ['letter'] : [],
            letter: null,
          };
          const add = async (
            kind: string,
            position: number,
            url: unknown,
            categories: IngredientCategory[],
            durationMs: number | null = null,
          ) => {
            const source = await resolve(url, categories);
            story.items.push({
              id: randomUUID(),
              storageKey:
                source.objectKey ??
                `ingredients/${source.storageType}/${source.storageKey}`,
              position,
              kind,
              durationMs,
            });
          };
          // The model decides the exact length of a shot, so it is measured.
          const shotLength = async (url: string) => {
            const { objectKey, storageKey, storageType } = await resolve(url, [
              IngredientCategory.VIDEO,
            ]);
            const { duration } = await files.extractMetadataFromUrl(
              await files.getPresignedDownloadUrlForObjectKey(
                objectKey ?? `ingredients/${storageType}/${storageKey}`,
                3600,
              ),
            );
            return Math.round((duration ?? 0) * 1000);
          };
          for (const [i, voice] of voices.entries())
            await add(
              'speech',
              i,
              voice.audioUrl,
              audio,
              Math.ceil(voice.duration * 1000),
            );
          for (const [i, clip] of clips.entries())
            await add(
              kinds.clip,
              i,
              clip.videoUrl,
              [IngredientCategory.VIDEO],
              await shotLength(clip.videoUrl),
            );
          await add('music', 0, input.musicUrl, audio);
          if (input.songUrl) await add('song', 0, input.songUrl, audio, 30000);
          const title = titleSchema.parse(input.title);
          const film = await keep(
            IngredientCategory.VIDEO,
            MetadataExtension.MP4,
            async (ingredientId) => {
              const { durationSeconds, height, s3Key, width } =
                await renderStory(
                  queue,
                  base,
                  context,
                  story,
                  {
                    kind: kinds.render,
                    id: randomUUID(),
                    attempts: 0,
                    predictionId: null,
                  },
                  async () => {},
                  title,
                  ingredientId,
                );
              return { duration: durationSeconds, height, s3Key, width };
            },
            title,
          );
          return {
            ...film,
            videoUrl: helper.buildVideoIngredientUrl(film.id),
          };
        }
      }
    });
  }
}
