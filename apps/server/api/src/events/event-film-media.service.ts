import { randomUUID } from 'node:crypto';
import {
  fitScore,
  radioMix,
} from '@api/collections/workflows/utils/story-audio';
import { pictureBook } from '@api/collections/workflows/utils/story-book';
import { exportStory } from '@api/collections/workflows/utils/story-export';
import { eventEmailLocale } from '@api/events/event-email.copy';
import { EventFilmCastService } from '@api/events/event-film-cast.service';
import {
  filmScore,
  filmScoreCredit,
  isTestOrder,
  orderSceneCount,
} from '@api/events/event-film-catalog';
import { filmMotionPrompt } from '@api/events/event-film-pets';
import {
  FILM_ITEM_KINDS,
  type FilmWithItems,
  filmEdition,
} from '@api/events/event-film-render';
import {
  embeddedImage,
  pageSvg,
  renderFilmPoster,
  storyImage,
  storySchema,
} from '@api/events/event-film-story';
import {
  EVENT_IMAGE_COST_CENTS,
  eventImageInput,
} from '@api/events/event-look-generation';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { FileQueueService } from '@api/services/files-microservice/queue/file-queue.service';
import { LlmDispatcherService } from '@api/services/integrations/llm/llm-dispatcher.service';
import {
  buildStructuredResponseFormat,
  runStructuredCompletion,
  toStructuredJsonSchema,
} from '@api/services/integrations/llm/structured-output.util';
import { MediaGenerationService } from '@api/services/media-generation/media-generation.service';
import { FileInputType } from '@genfeedai/contracts';
import {
  calculateAgentProviderCostUsd,
  FILM_ASPECT_RATIOS,
  FILM_FORMATS,
  filmFormat,
  getAgentChatModel,
  LOWEST_COST_VIDEO_MODEL_KEY,
  MODEL_KEYS,
} from '@genfeedai/contracts/constants';
import type { EventFilmItem, EventOrder } from '@genfeedai/prisma';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

export type FilmOrder = EventOrder & { film: FilmWithItems };

import {
  EventFilmCheckpointService,
  type FilmStep,
} from '@api/events/event-film-checkpoint.service';
import type { OpenRouterChatCompletionParams } from '@api/services/integrations/openrouter/dto/openrouter.dto';
import { downloadBounded } from '@libs/security/bounded-download';

import { z } from 'zod';

/** What a shot costs us, in cents per second. */
const SHOT_CENTS = 9.4;
const TEST_SHOT_CENTS = 0.5;

/** The title takes the first seconds of the opening shot, so it runs longer. */
const OPENING_SECONDS = 10;

/**
 * The model gives a shot the shape of its first frame. The other format is
 * therefore filmed from the same picture as a reference, in its own shape.
 */
const OTHER_FORMAT_RULE =
  '@image_1 is the supplied picture, drawn for a frame of another shape. Open on the same moment, composed anew for this frame: the same people, faces, poses, clothing, props, place, light and drawn style, with everyone whole and in view. The place continues naturally to every edge, with no blurred, mirrored, plain or empty bands and no picture inside the picture.';

/** The format a workflow step asks for by its aspect ratio. */
function stepFormat(aspectRatio: unknown) {
  const format = FILM_FORMATS.find(
    (key) => FILM_ASPECT_RATIOS[key] === aspectRatio,
  );
  if (!format) throw new Error('Unknown film format');
  return format;
}

type Submitted = (id: string) => Promise<void>;
export interface FilmResult {
  costCents: number;
  storageKey?: string;
  durationMs?: number;
  narration?: string;
}

@Traced()
@Injectable()
export class EventFilmMediaService {
  constructor(
    private readonly checkpoints: EventFilmCheckpointService,
    private readonly media: MediaGenerationService,
    private readonly files: FilesClientService,
    private readonly llm: LlmDispatcherService,
    private readonly queue: FileQueueService,
    private readonly config: ConfigService,
    private readonly cast: EventFilmCastService,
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
        const tile = await storyImage(this.files, raw, 768, 768);
        tiles.push(
          embeddedImage(
            tile,
            (index % 2) * 768,
            Math.floor(index / 2) * 768,
            768,
            768,
          ),
        );
      }
      const height = Math.ceil(keys.length / 2) * 768;
      const data = await storyImage(
        this.files,
        pageSvg(1536, height, tiles.join('')),
        1536,
        height,
      );
      return {
        storageKey: await this.store(data, 'images', 'image/jpeg', 'jpg'),
        costCents: 0,
      };
    });
    return this.url(sheet);
  }

  private async writeStory(order: FilmOrder, step: FilmStep) {
    const { input } = step;
    const checkpoint = this.checkpoints.run.bind(this.checkpoints, order, step);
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
          if (response.usage?.cost !== undefined) cost += response.usage.cost;
          else if (pricing)
            cost += calculateAgentProviderCostUsd(pricing, {
              promptTokens: response.usage?.prompt_tokens ?? 0,
              completionTokens: response.usage?.completion_tokens ?? 0,
            });
          return response.choices[0]?.message.content ?? '';
        };
        const messages = [{ role: 'user' as const, content: prompt }];
        const schema = storySchema(orderSceneCount(order));
        const schemaName = 'film_story';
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

  /**
   * What a picture is drawn from. The poster starts from the buyer's photos. A
   * scene copies the characters of that poster, so the film shows the people the
   * buyer paid for.
   */
  private async sources(order: FilmOrder, kind: string) {
    const photos = await this.reference(order);
    return [
      ...(kind === 'still'
        ? [await this.sign(this.stored(order, 'cover'))]
        : []),
      ...(photos ? [photos] : []),
    ];
  }

  private async illustrate(order: FilmOrder, step: FilmStep) {
    const { film } = order;
    const { input, position } = step;
    const checkpoint = this.checkpoints.run.bind(this.checkpoints, order, step);
    switch (step.action) {
      case 'imageGen': {
        const scene =
          film.phase === 'scenes' ? this.scene(order, position) : null;
        const kind = scene ? 'still' : 'cover';
        const model = isTestOrder(order)
          ? MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_3
          : z.string().parse(input.model);
        const raw = await checkpoint(kind, async (item, onSubmitted) => {
          const prompt = z.string().min(1).parse(input.prompt);
          const sourceUrls = await this.sources(order, kind);
          const generate = (text: string, resumeExternalId: string | null) =>
            this.media.generateImage({
              input: eventImageInput({
                // A scene has the shape of the film, whose shot it opens.
                aspectRatio: scene
                  ? FILM_ASPECT_RATIOS[filmFormat(film.format)]
                  : '9:16',
                prompt: text,
                sourceUrls,
              }),
              model,
              onSubmitted,
              requestId: order.id,
              resumeExternalId,
            });
          const draw = async (
            text: string,
            resumeExternalId: string | null,
          ) => {
            const { data, drawings } = await this.cast.fillFrame(
              this.files,
              await generate(text, resumeExternalId),
              (correction) => generate(`${text} ${correction}`, null),
            );
            return {
              costCents:
                drawings *
                (model === MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_PRO
                  ? 15
                  : EVENT_IMAGE_COST_CENTS),
              storageKey: await this.store(data, 'images', 'image/jpeg', 'jpg'),
            };
          };
          const picture = await draw(prompt, item.predictionId);
          if (kind === 'cover') return { ...scene, ...picture };
          return {
            ...scene,
            ...(await this.cast.keep(
              await this.sign(this.stored(order, 'cover')),
              picture,
              (key) => this.sign(key),
              (correction) => draw(`${prompt} ${correction}`, null),
            )),
          };
        });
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
              this.files,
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
      default:
        throw new Error('Unsupported illustration');
    }
  }

  async execute(order: FilmOrder, step: FilmStep) {
    const { input, position, action } = step;
    const { film, locale } = order;
    const checkpoint = this.checkpoints.run.bind(this.checkpoints, order, step);
    switch (action) {
      case 'story.generate-song':
      case 'story.picture-book':
      case 'story.radio-mix':
        return this.extra(order, step);
      case 'llm':
        return this.writeStory(order, step);
      case 'imageGen':
      case 'story.poster-overlay':
        return this.illustrate(order, step);
      case 'videoGen': {
        // The storyboard picture that opens the shot.
        const frame = film.items.find(
          (i) => i.kind === 'still' && i.position === position,
        );
        if (
          !frame?.storageKey ||
          input.model !== MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH
        )
          throw new Error('Invalid motion scene');
        const format = stepFormat(input.aspectRatio);
        const isOwnFormat = format === film.format;
        // The cheap model cannot film a picture in another shape.
        const isTest = isOwnFormat && isTestOrder(order);
        const model = isTest ? LOWEST_COST_VIDEO_MODEL_KEY : input.model;
        const clip = await checkpoint(
          FILM_ITEM_KINDS[format].clip,
          async (item, onSubmitted) => {
            const seconds =
              position === 0
                ? OPENING_SECONDS
                : z.number().int().min(1).max(10).parse(input.duration);
            const prompt = filmMotionPrompt(
              film.answers,
              z.string().min(1).parse(input.prompt),
            );
            const picture = await this.url(frame);
            const source = isOwnFormat
              ? isTest
                ? { draft: true, image: picture }
                : { start_image: picture }
              : {
                  aspect_ratio: FILM_ASPECT_RATIOS[format],
                  reference_images: [picture],
                };
            const data = await this.media.generateVideo({
              input: {
                duration: seconds,
                prompt: isOwnFormat ? prompt : `${prompt} ${OTHER_FORMAT_RULE}`,
                ...source,
              },
              model,
              onSubmitted,
              requestId: order.id,
              resumeExternalId: item.predictionId,
            });
            return {
              durationMs: seconds * 1000,
              costCents: Math.ceil(
                seconds * (isTest ? TEST_SHOT_CENTS : SHOT_CENTS),
              ),
              storageKey: await this.store(data, 'videos', 'video/mp4', 'mp4'),
            };
          },
        );
        return {
          id: clip.id,
          model,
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
            const bytes = await this.media.generateSpeech({
              languageCode: eventEmailLocale(locale),
              model: String(input.model).replace(PROVIDER, ''),
              speed: z.number().optional().parse(input.speed),
              text,
              voiceId,
            });
            // The speech is constant bitrate MP3 at 128 kb/s, including trailing silence.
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
        const music = await checkpoint('music', async () => {
          const score = filmScore(order);
          const { data } = await downloadBounded(score.url, {
            destination: { allowedSchemes: ['https:'] },
            deadlineMs: 60000,
            maxBytes: 25 * 1024 * 1024,
            createError: () => new Error('Score download failed'),
            timeoutError: new Error('Score download expired'),
          });
          return {
            costCents: 0,
            // The licence credit rides with the recording, so a resumed render credits what was recorded.
            narration: score.credit,
            storageKey: await this.store(
              await fitScore(data, orderSceneCount(order) * 16 + 55),
              'musics',
              'audio/mpeg',
              'mp3',
            ),
          };
        });
        return { musicUrl: await this.url(music), sourceType: 'upload' };
      }
      case 'story.compose-film': {
        const title = z.string().parse(input.title);
        const movie = await checkpoint(
          FILM_ITEM_KINDS[stepFormat(input.aspectRatio)].render,
          (item, onSubmitted) => this.render(order, item, onSubmitted, title),
          filmEdition(film.addons),
        );
        return { videoUrl: await this.url(movie) };
      }
      default:
        throw new Error(`Unknown story action ${action}`);
    }
  }

  private async extra(order: FilmOrder, step: FilmStep) {
    const { film } = order;
    const checkpoint = this.checkpoints.run.bind(this.checkpoints, order, step);
    if (!order.paidAt || !film.approvedAt) throw new Error('Unapproved story');
    if (step.action === 'story.generate-song' && film.addons.includes('song')) {
      const row = await checkpoint('song', async () => ({
        durationMs: 30000,
        costCents: 60,
        storageKey: await this.store(
          await this.media.generateSong(step.input),
          'musics',
          'audio/mpeg',
          'mp3',
        ),
      }));
      return { songUrl: await this.url(row) };
    }
    if (step.action === 'story.picture-book' && film.addons.includes('book')) {
      const row = await checkpoint('book', async () => {
        const pages = film.items
          .filter((i) => i.kind === 'still')
          .sort((a, b) => a.position - b.position)
          .map((row) => ({
            narration: row.narration ?? '',
            read: () => this.read(row.storageKey ?? ''),
          }));
        const data = await pictureBook(
          this.files,
          z.string().parse(step.input.title),
          pages,
          z.literal(12).parse(step.input.pageCount),
          film.format === 'landscape',
        );
        return {
          costCents: 0,
          storageKey: await this.store(
            data,
            'documents',
            'application/pdf',
            'pdf',
          ),
        };
      });
      return { pdfUrl: await this.url(row) };
    }
    if (
      step.action === 'story.radio-mix' &&
      film.filmType === 'kids' &&
      film.addons.includes('radio')
    ) {
      const row = await checkpoint('radio', async () => {
        const data = await radioMix(
          await this.read(this.stored(order, 'radio-speech')),
          await this.read(this.stored(order, 'music')),
          z.literal(600).parse(step.input.durationSeconds),
          filmScoreCredit(film),
        );
        return {
          costCents: 0,
          storageKey: await this.store(data, 'musics', 'audio/mpeg', 'mp3'),
        };
      });
      return { audioUrl: await this.url(row) };
    }
    throw new Error('Unpurchased story extra');
  }
  private scene(order: FilmOrder, position: number) {
    const item = order.film.items.find((row) => row.kind === 'script');
    return storySchema(orderSceneCount(order)).parse(
      JSON.parse(item?.narration ?? ''),
    ).scenes[position];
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
    order: FilmOrder,
    item: EventFilmItem,
    onSubmitted: Submitted,
    title: string,
  ) {
    return exportStory(
      this.queue,
      this.config.ingredientsEndpoint,
      { organizationId: '', userId: '' },
      {
        ...order.film,
        musicCredit: filmScoreCredit(order.film),
        sceneCount: orderSceneCount(order),
      },
      item,
      onSubmitted,
      title,
    );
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
