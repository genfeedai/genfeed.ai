import { randomUUID } from 'node:crypto';
import { ProviderGenerationFailedError } from '@api/collections/ingredients/errors/provider-generation-failed.error';
import {
  fitScore,
  radioMix,
} from '@api/collections/workflows/utils/story-audio';
import { pictureBook } from '@api/collections/workflows/utils/story-book';
import { exportStory } from '@api/collections/workflows/utils/story-export';
import { eventEmailLocale } from '@api/events/event-email.copy';
import { classifyEventFailure } from '@api/events/event-failure-kind.util';
import { EventFilmCastService } from '@api/events/event-film-cast.service';
import { filmScore, filmScoreCredit } from '@api/events/event-film-catalog';
import { filmMotionPrompt } from '@api/events/event-film-pets';
import { type FilmWithItems, filmEdition } from '@api/events/event-film-render';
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
  filmSceneCount,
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

/**
 * An order paid with a full discount is one of our own tests: only we issue
 * those codes. It runs every step, on the cheapest models that can do the work.
 */
const isTestOrder = (order: FilmOrder) =>
  Boolean(order.paidAt) && order.amountCents === 0;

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
    const { film } = order;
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
        const schema = storySchema(filmSceneCount(film.tier));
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
   * buyer paid for. A widescreen frame redraws its own approved scene, with the
   * poster for whoever the wider view brings into the picture.
   */
  private async sources(order: FilmOrder, kind: string, position: number) {
    if (kind === 'wide')
      return [
        await this.sign(this.approvedScene(order, position)),
        await this.sign(this.stored(order, 'cover')),
      ];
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
        const isWide = step.workflowKey === 'story-film-widescreen';
        const scene =
          film.phase === 'scenes' ? this.scene(order, position) : null;
        const kind = isWide ? 'wide' : scene ? 'still' : 'cover';
        const model = isTestOrder(order)
          ? MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_3
          : z.string().parse(input.model);
        const paint: Parameters<typeof checkpoint>[1] = async (
          item,
          onSubmitted,
        ) => {
          const prompt = z.string().min(1).parse(input.prompt);
          const sourceUrls = await this.sources(order, kind, position);
          const draw = async (
            text: string,
            resumeExternalId: string | null,
          ) => ({
            costCents:
              model === MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_PRO
                ? 15
                : EVENT_IMAGE_COST_CENTS,
            storageKey: await this.store(
              await this.media.generateImage({
                input: eventImageInput({
                  aspectRatio: isWide ? '16:9' : '9:16',
                  prompt: text,
                  sourceUrls,
                }),
                model,
                onSubmitted,
                requestId: order.id,
                resumeExternalId,
              }),
              'images',
              'image/jpeg',
              'jpg',
            ),
          });
          const picture = await draw(prompt, item.predictionId);
          if (kind === 'cover') return { ...scene, ...picture };
          return {
            ...scene,
            ...(await this.cast.keep(
              await this.sign(this.stored(order, 'cover')),
              await this.sign(picture.storageKey),
              picture,
              (correction) => draw(`${prompt} ${correction}`, null),
            )),
          };
        };
        const raw = await checkpoint(kind, async (item, onSubmitted) => {
          try {
            return await paint(item, onSubmitted);
          } catch (error) {
            const isRefused =
              classifyEventFailure(
                error instanceof Error ? error.message : String(error),
              ) === 'photo';
            // The buyer cannot change a widescreen frame, and the scene it
            // redraws was accepted before, so a refusal is tried again.
            if (isWide && isRefused)
              throw new ProviderGenerationFailedError(
                item.predictionId ?? '',
                'Widescreen frame was not drawn',
              );
            throw error;
          }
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
        // The storyboard picture that opens the shot, in the format of the film.
        const isWide = step.workflowKey === 'story-film-widescreen';
        const frame = film.items.find(
          (i) =>
            i.kind === (isWide ? 'wide' : 'still') && i.position === position,
        );
        if (
          !frame?.storageKey ||
          input.model !== MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH
        )
          throw new Error('Invalid motion scene');
        const isTest = isTestOrder(order);
        const model = isTest ? LOWEST_COST_VIDEO_MODEL_KEY : input.model;
        const clip = await checkpoint(
          isWide ? 'wideClip' : 'clip',
          async (item, onSubmitted) => {
            const seconds = z
              .number()
              .int()
              .min(1)
              .max(10)
              .parse(input.duration);
            const data = await this.media.generateVideo({
              input: {
                duration: seconds,
                prompt: filmMotionPrompt(
                  film.answers,
                  z.string().min(1).parse(input.prompt),
                ),
                ...(isTest
                  ? { draft: true, image: await this.url(frame) }
                  : { start_image: await this.url(frame) }),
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
              await fitScore(data, filmSceneCount(film.tier) * 16 + 55),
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
        const edition = filmEdition(film.addons);
        const portrait = await checkpoint(
          'render',
          (item, onSubmitted) => this.render(order, item, onSubmitted, title),
          edition,
        );
        const landscape = await checkpoint(
          'tv',
          (item, onSubmitted) => this.render(order, item, onSubmitted, title),
          edition,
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
    const count = filmSceneCount(order.film.tier);
    return storySchema(count).parse(JSON.parse(item?.narration ?? '')).scenes[
      position
    ];
  }
  private approvedScene(order: FilmOrder, position: number) {
    const key = order.film.items.find(
      (item) => item.kind === 'still' && item.position === position,
    )?.storageKey;
    if (!key) throw new Error('Missing approved scene');
    return key;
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
        sceneCount: filmSceneCount(order.film.tier),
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
