import { randomUUID } from 'node:crypto';
import { eventEmailLocale } from '@api/events/event-email.copy';
import { musicBox } from '@api/events/event-film-music';
import { type FilmWithItems, filmRender } from '@api/events/event-film-render';
import { renderFilmPoster, storySchema } from '@api/events/event-film-story';
import {
  EVENT_IMAGE_COST_CENTS,
  EventImageGeneratorService,
} from '@api/events/event-image-generator.service';
import { ApiKeyHelperService } from '@api/services/api-key/api-key-helper.service';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { FileQueueService } from '@api/services/files-microservice/queue/file-queue.service';
import { ElevenLabsService } from '@api/services/integrations/elevenlabs/services/elevenlabs.service';
import {
  buildStructuredResponseFormat,
  runStructuredCompletion,
  toStructuredJsonSchema,
} from '@api/services/integrations/llm/structured-output.util';
import { OpenRouterService } from '@api/services/integrations/openrouter/services/openrouter.service';
import { ApiKeyCategory, FileInputType } from '@genfeedai/contracts';
import {
  CHRISTMAS_FILM,
  calculateAgentProviderCostUsd,
  filmTier,
  getAgentChatModel,
  MODEL_KEYS,
} from '@genfeedai/contracts/constants';
import { parseEditorRenderOutputMetadata } from '@genfeedai/contracts/interfaces';
import type { EventFilmItem, EventOrder } from '@genfeedai/prisma';
import { ConfigService } from '@libs/config/config.service';
import { Injectable } from '@nestjs/common';

export type FilmOrder = EventOrder & { film: FilmWithItems };

import {
  EventFilmCheckpointService,
  type FilmStep,
} from '@api/events/event-film-checkpoint.service';
import type { OpenRouterChatCompletionParams } from '@api/services/integrations/openrouter/dto/openrouter.dto';
import { downloadBounded } from '@libs/security/bounded-download';
import sharp from 'sharp';
import { z } from 'zod';

type Submitted = (id: string) => Promise<void>;
export interface FilmResult {
  costCents: number;
  storageKey?: string;
  durationMs?: number;
  narration?: string;
}

@Injectable()
export class EventFilmMediaService {
  constructor(
    private readonly checkpoints: EventFilmCheckpointService,
    private readonly generator: EventImageGeneratorService,
    private readonly files: FilesClientService,
    private readonly llm: OpenRouterService,
    private readonly speech: ElevenLabsService,
    private readonly keys: ApiKeyHelperService,
    private readonly queue: FileQueueService,
    private readonly config: ConfigService,
  ) {}

  async reference(order: FilmOrder) {
    const keys = order.film.sourceKeys;
    if (keys.length <= 1) return keys.length ? this.sign(keys[0]) : undefined;
    const step = {
      workflowKey: 'story-film-poster',
      runId: `${order.id}/poster`,
      nodeId: 'cast',
      position: 0,
      action: 'imageGen',
      values: {},
      input: {},
    };
    const sheet = await this.checkpoints.run(order, step, 'cast', async () => {
      const tiles = [];
      for (const [index, key] of keys.entries()) {
        const raw = await this.read(key);
        tiles.push({
          left: (index % 2) * 768,
          top: Math.floor(index / 2) * 768,
          input: await sharp(raw)
            .rotate()
            .resize(768, 768, { fit: 'contain' })
            .jpeg()
            .toBuffer(),
        });
      }
      const data = await sharp({
        create: {
          width: 1536,
          height: Math.ceil(keys.length / 2) * 768,
          channels: 3,
          background: 'white',
        },
      })
        .composite(tiles)
        .jpeg()
        .toBuffer();
      return {
        storageKey: await this.store(data, 'images', 'image/jpeg', 'jpg'),
        costCents: 0,
      };
    });
    return this.url(sheet);
  }

  async execute(order: FilmOrder, step: FilmStep) {
    const { input, position, action } = step;
    const { film, locale } = order;
    const checkpoint = this.checkpoints.run.bind(this.checkpoints, order, step);
    switch (action) {
      case 'llm': {
        const script = step.workflowKey === 'story-film-script';
        const model = z.string().parse(input.model);
        const prompt = z
          .string()
          .min(1)
          .parse(input.prompt ?? input.text);
        const result = await checkpoint(
          script ? 'script' : step.workflowKey,
          async () => {
            const pricing = getAgentChatModel(model)?.pricing;
            let cost = 0;
            const complete = async (
              messages: OpenRouterChatCompletionParams['messages'],
              response_format?: OpenRouterChatCompletionParams['response_format'],
            ) => {
              const response = await this.llm.chatCompletion({
                model,
                max_tokens: Number(input.maxTokens),
                temperature: Number(input.temperature),
                messages,
                response_format,
              });
              if (response.usage?.cost !== undefined)
                cost += response.usage.cost;
              else if (pricing)
                cost += calculateAgentProviderCostUsd(pricing, {
                  promptTokens: response.usage?.prompt_tokens ?? 0,
                  completionTokens: response.usage?.completion_tokens ?? 0,
                });
              return response.choices[0]?.message.content ?? '';
            };
            const messages = [{ role: 'user' as const, content: prompt }];
            const schema = storySchema(
              CHRISTMAS_FILM.tiers[filmTier(film.tier)].scenes,
            );
            const schemaName = 'christmas_story';
            const narration = script
              ? JSON.stringify(
                  await runStructuredCompletion({
                    schema,
                    schemaName,
                    attempt: (repair) =>
                      complete(
                        repair
                          ? [
                              ...messages,
                              {
                                role: 'assistant',
                                content: repair.previousRaw,
                              },
                              { role: 'user', content: repair.instruction },
                            ]
                          : messages,
                        buildStructuredResponseFormat(
                          schemaName,
                          toStructuredJsonSchema(schema),
                        ),
                      ),
                  }),
                )
              : await complete(messages);
            if (!narration) throw new Error('Empty story');
            return { narration, costCents: Math.ceil(cost * 100) };
          },
        );
        return { content: result.narration, text: result.narration, model };
      }
      case 'imageGen': {
        const scene =
          film.phase === 'scenes' ? this.scene(order, position) : null;
        const model = z.string().parse(input.model);
        const raw = await checkpoint(
          scene ? 'still' : 'cover',
          async (item, onSubmitted) => {
            const result = await this.generator.generate({
              model,
              portrait: true,
              prompt: z.string().min(1).parse(input.prompt),
              sourceUrl: await this.reference(order),
              resumePredictionId: item.predictionId,
              onSubmitted,
            });
            return {
              ...scene,
              costCents:
                model === MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_PRO
                  ? 15
                  : EVENT_IMAGE_COST_CENTS,
              storageKey: await this.store(
                result.data,
                'images',
                'image/jpeg',
                'jpg',
              ),
            };
          },
        );
        return {
          id: raw.id,
          model,
          provider: 'replicate',
          status: 'completed',
          imageUrl: await this.url(raw),
        };
      }
      case 'story.poster-overlay': {
        const printable = Boolean(order.paidAt) && input.printable === 1;
        const poster = await checkpoint(
          printable ? 'print' : 'poster',
          async () => {
            const data = await this.read(this.stored(order, 'cover'));
            const jpg = await renderFilmPoster(
              data,
              z.string().parse(input.title),
              printable,
            );
            return {
              costCents: 0,
              storageKey: await this.store(jpg, 'images', 'image/jpeg', 'jpg'),
            };
          },
        );
        return { posterUrl: await this.url(poster) };
      }
      case 'videoGen': {
        const still = film.items
          .filter((i) => i.kind === 'still' && i.motionPrompt)
          .sort((a, b) => a.position - b.position)[position];
        if (
          !still?.storageKey ||
          input.model !== MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH
        )
          throw new Error('Invalid motion scene');
        const clip = await checkpoint(
          'clip',
          async (item, onSubmitted) => {
            const seconds = z
              .number()
              .int()
              .min(1)
              .max(10)
              .parse(input.duration);
            const data = await this.generator.animate({
              seconds,
              sourceUrl: await this.url(still),
              prompt: z.string().min(1).parse(input.prompt),
              resumePredictionId: item.predictionId,
              onSubmitted,
            });
            return {
              durationMs: seconds * 1000,
              costCents: Math.round(seconds * 9.4),
              storageKey: await this.store(data, 'videos', 'video/mp4', 'mp4'),
            };
          },
          still.position,
        );
        return {
          id: clip.id,
          model: input.model,
          provider: 'replicate',
          status: 'completed',
          videoUrl: await this.url(clip),
        };
      }
      case 'textToSpeech': {
        const text = z.string().trim().min(1).max(10000).parse(input.text);
        const voiceId = z.string().min(1).parse(input.voiceId);
        const speech = await checkpoint(
          step.runId.includes('/story-radio-play/') ? 'radio-speech' : 'speech',
          async () => {
            const response = await this.speech.textToSpeech(
              voiceId,
              text,
              undefined,
              undefined,
              this.keys.getApiKey(ApiKeyCategory.ELEVENLABS),
              {
                languageCode: eventEmailLocale(locale),
                speed: z.number().optional().parse(input.speed),
                modelId: String(input.model).replace(PROVIDER, ''),
              },
            );
            const bytes = Buffer.from(response.audioBase64, 'base64');
            if (!bytes.length) throw new Error('Empty speech');
            // textToSpeech delivers constant bitrate MP3 at 128 kb/s, including trailing silence.
            return {
              durationMs: Math.ceil(bytes.length / 16),
              costCents: Math.ceil(text.length * 0.008),
              storageKey: await this.store(
                bytes,
                'musics',
                'audio/mpeg',
                'mp3',
              ),
            };
          },
        );
        return {
          audioUrl: await this.url(speech),
          duration: (speech.durationMs ?? 0) / 1000,
          id: speech.id,
          status: 'completed',
        };
      }
      case 'musicSource': {
        const music = await checkpoint('music', async () => ({
          costCents: 0,
          storageKey: await this.store(
            musicBox(
              CHRISTMAS_FILM.tiers[filmTier(film.tier)].scenes * 16 + 55,
            ),
            'musics',
            'audio/wav',
            'wav',
          ),
        }));
        return { musicUrl: await this.url(music), sourceType: 'upload' };
      }
      case 'story.compose-film': {
        const title = z.string().parse(input.title);
        const portrait = await checkpoint('render', (item, onSubmitted) =>
          this.render(order, item, onSubmitted, title),
        );
        const landscape = await checkpoint('tv', (item, onSubmitted) =>
          this.render(order, item, onSubmitted, title),
        );
        return {
          videoUrl: await this.url(portrait),
          tvVideoUrl: await this.url(landscape),
        };
      }
      default:
        throw new Error(`Unknown story action ${action}`);
    }
  }

  private scene(order: FilmOrder, position: number) {
    const item = order.film.items.find((row) => row.kind === 'script');
    const count = CHRISTMAS_FILM.tiers[filmTier(order.film.tier)].scenes;
    return storySchema(count).parse(JSON.parse(item?.narration ?? '')).scenes[
      position
    ];
  }
  private stored(order: FilmOrder, kind: string) {
    const key = order.film.items.find((i) => i.kind === kind)?.storageKey;
    if (!key) throw new Error('Missing story media');
    return key;
  }
  private async read(key: string) {
    const { data } = await downloadBounded(await this.sign(key), {
      maxBytes: 25 * 1024 * 1024,
      deadlineMs: 60000,
      destination: { allowedSchemes: ['https:'] },
      createError: () => new Error('Film media unavailable'),
      timeoutError: new Error('Film media timeout'),
    });
    return data;
  }
  private url(item: EventFilmItem) {
    if (!item.storageKey) throw new Error('Missing film asset');
    return this.sign(item.storageKey);
  }
  private async render(
    { film }: FilmOrder,
    item: EventFilmItem,
    onSubmitted: Submitted,
    title: string,
  ) {
    const id = item.predictionId ?? `event-film-${item.id}-${item.attempts}`;
    if (!item.predictionId || !(await this.queue.findJobStatus(id))) {
      const { sourceStorageKeys, ...params } = filmRender(
        film,
        title,
        this.config.ingredientsEndpoint,
        item.kind === 'tv',
      );
      const ingredientId = randomUUID();
      const job = await this.queue.processVideo({
        id,
        type: 'render-editor-composition',
        ingredientId,
        organizationId: '',
        userId: '',
        params: {
          ...params,
          editorSourceStorageKeys: sourceStorageKeys,
          isPersistedOutputOnly: true,
          editorRender: {
            jobId: id,
            projectId: film.orderId,
            ingredientId,
            room: '',
            userId: '',
            metadataId: item.id,
          },
        },
      });
      if (job.jobId !== id) throw new Error('Unexpected film job');
      await onSubmitted(id);
    }
    const result = await this.queue.waitForJob(id, 40 * 60_000);
    return {
      storageKey: parseEditorRenderOutputMetadata(result).s3Key,
      costCents: 0,
    };
  }

  private sign(key: string) {
    return this.files.getPresignedDownloadUrlForObjectKey(key, 3600);
  }
  private async store(
    data: Buffer,
    type: string,
    contentType: string,
    extension: string,
  ) {
    const key = `event-${randomUUID()}.${extension}`;
    const stored = await this.files.uploadToS3(key, type, {
      type: FileInputType.BUFFER,
      contentType,
      data,
    });
    return stored.s3Key ?? `ingredients/${type}/${key}`;
  }
}

const PROVIDER = /^elevenlabs\//;
