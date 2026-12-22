import { randomUUID } from 'node:crypto';
import type { WorkflowEngineExecutorHelperService } from '@api/collections/workflows/services/workflow-engine-executor-helper.service';
import { readStreamCapped } from '@api/collections/workflows/utils/annotation-image-render.util';
import {
  generateSong,
  radioMix,
} from '@api/collections/workflows/utils/story-audio';
import { pictureBook } from '@api/collections/workflows/utils/story-book';
import { exportStory } from '@api/collections/workflows/utils/story-export';
import type { RenderStory } from '@api/events/event-film-render';
import { renderFilmPoster } from '@api/events/event-film-story';
import type { ByokService } from '@api/services/byok/byok.service';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import type { FileQueueService } from '@api/services/files-microservice/queue/file-queue.service';
import type { FalService } from '@api/services/integrations/fal/services/fal.service';
import {
  ByokProvider,
  FileInputType,
  IngredientCategory,
} from '@genfeedai/contracts';
import { FILM_TIERS, filmSceneCount } from '@genfeedai/contracts/constants';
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
const titleSchema = z.string().min(1).max(320);
const image = [IngredientCategory.IMAGE, IngredientCategory.AVATAR];
const audio = [
  IngredientCategory.AUDIO,
  IngredientCategory.MUSIC,
  IngredientCategory.VOICE,
];
interface Services {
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
  { files, helper, base, queue, byok, fal }: Services,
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
        return asset;
      };
      const read = async (url: unknown, categories: IngredientCategory[]) => {
        const asset = await resolve(url, categories);
        return readStreamCapped(
          await files.getFileFromS3(asset.storageKey, asset.storageType),
          25 * 1024 * 1024,
        );
      };
      const save = async (
        data: Buffer,
        type: string,
        contentType: string,
        ext: string,
      ) => {
        const uploaded = await files.uploadToS3(
          `${randomUUID()}.${ext}`,
          type,
          { type: FileInputType.BUFFER, contentType, data },
        );
        if (!uploaded.s3Key) throw new Error('Story asset not stored');
        return files.getPresignedDownloadUrlForObjectKey(uploaded.s3Key, 3600);
      };
      switch (action) {
        case 'story.poster-overlay': {
          const bytes = await renderFilmPoster(
            files,
            await read(input.imageUrl, image),
            titleSchema.parse(input.title),
          );
          return {
            posterUrl: await save(bytes, 'images', 'image/jpeg', 'jpg'),
          };
        }
        case 'story.picture-book': {
          const pages = scenesSchema.parse(input.scenes).map((s) => ({
            narration: s.narration,
            read: () => read(s.imageUrl, image),
          }));
          const pdf = await pictureBook(
            files,
            titleSchema.parse(input.title),
            pages,
            Number(input.pageCount ?? 12),
          );
          return {
            pdfUrl: await save(pdf, 'documents', 'application/pdf', 'pdf'),
          };
        }
        case 'story.generate-song': {
          const key = await byok?.resolveApiKey(
            organizationId,
            ByokProvider.FAL,
          );
          if (!key?.apiKey || !fal)
            throw new Error('Connect a fal key to generate an original song');
          return {
            songUrl: await save(
              await generateSong(fal, input, key.apiKey),
              'musics',
              'audio/mpeg',
              'mp3',
            ),
          };
        }
        case 'story.radio-mix': {
          const mp3 = await radioMix(
            await read(input.narrationUrl, audio),
            await read(input.musicUrl, audio),
            Number(input.durationSeconds ?? 600),
          );
          return { audioUrl: await save(mp3, 'musics', 'audio/mpeg', 'mp3') };
        }
        default: {
          const scenes = scenesSchema.parse(input.scenes);
          const tier = FILM_TIERS.find(
            (t) => filmSceneCount(t) === scenes.length,
          );
          if (!tier) throw new Error('Unsupported scene count');
          const voices = z
            .array(
              z.object({
                result: z.object({
                  audioUrl: z.string(),
                  duration: z.number().positive().max(60),
                }),
              }),
            )
            .min(scenes.length)
            .max(scenes.length + 1)
            .parse(input.narration);
          const story: RenderStory = {
            tier,
            items: [],
            orderId: context.runId,
            names: [z.string().max(320).parse(input.names)],
            addons: voices.length > scenes.length ? ['letter'] : [],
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
          for (const [i, scene] of scenes.entries())
            await add('still', i, scene.imageUrl, image);
          for (const [i, { result }] of voices.entries())
            await add(
              'speech',
              i,
              result.audioUrl,
              audio,
              Math.ceil(result.duration * 1000),
            );
          const motion = z
            .array(
              z.object({
                sceneIndex: z
                  .number()
                  .int()
                  .min(0)
                  .max(scenes.length - 1),
              }),
            )
            .max(scenes.length)
            .parse(input.motionScenes ?? []);
          const clips = z
            .array(z.object({ result: z.object({ videoUrl: z.string() }) }))
            .length(motion.length)
            .parse(input.clips ?? []);
          for (const [i, { result }] of clips.entries())
            await add(
              'clip',
              motion[i].sceneIndex,
              result.videoUrl,
              [IngredientCategory.VIDEO],
              7000,
            );
          // A workflow installed before the widescreen step has no such pictures.
          const wideScenes = z
            .array(z.object({ result: z.object({ imageUrl: z.string() }) }))
            .length(scenes.length)
            .optional()
            .parse(input.wideScenes);
          for (const [i, { result }] of (wideScenes ?? []).entries())
            await add('wide', i, result.imageUrl, image);
          await add('music', 0, input.musicUrl, audio);
          if (input.songUrl) await add('song', 0, input.songUrl, audio, 30000);
          const render = async (kind: string) => {
            const result = await exportStory(
              queue,
              base,
              context,
              story,
              { kind, id: randomUUID(), attempts: 0, predictionId: null },
              async () => {},
              titleSchema.parse(input.title),
            );
            return files.getPresignedDownloadUrlForObjectKey(
              result.storageKey,
              3600,
            );
          };
          return {
            videoUrl: await render('render'),
            tvVideoUrl: await render('tv'),
          };
        }
      }
    });
  }
}
