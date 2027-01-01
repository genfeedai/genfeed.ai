import { randomUUID } from 'node:crypto';
import { ProviderGenerationFailedError } from '@api/collections/ingredients/errors/provider-generation-failed.error';
import { EventCheckoutService } from '@api/events/event-checkout.service';
import { EventFilmCheckpointService } from '@api/events/event-film-checkpoint.service';
import { EventFilmDiscountService } from '@api/events/event-film-discount.service';
import { EventFilmEmailService } from '@api/events/event-film-email.service';
import { EventFilmFulfilmentService } from '@api/events/event-film-fulfilment.service';
import {
  EventFilmMediaService,
  type FilmOrder,
} from '@api/events/event-film-media.service';
import {
  EventFilmRemindersService,
  nextFilmReminder,
} from '@api/events/event-film-reminders.service';
import {
  EventFilmsService,
  FREE_PREVIEWS_PER_DAY,
} from '@api/events/event-films.service';
import { EventFulfilmentService } from '@api/events/event-fulfilment.service';
import { EventOrderLinkService } from '@api/events/event-order-link.service';
import { fakeFilesClient } from '@api/services/files-microservice/client/image-process.fixture';
import { createMediaGenerationService } from '@api/services/media-generation/media-generation.testing';
import { createReplicateServiceMock } from '@api/services/media-generation/replicate-service.testing';
import {
  CHRISTMAS_FILM,
  EVENT_PAGES,
  EVENT_SLUGS,
  FILM_TIERS,
  MODEL_KEYS,
} from '@genfeedai/contracts/constants';
import { EDITOR_RENDERER_VERSION } from '@genfeedai/contracts/interfaces';
import { PrismaClient } from '@genfeedai/prisma';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';
import sharp from 'sharp';
import { afterAll, describe, expect, it, onTestFinished, vi } from 'vitest';

const mediaStore = new Map<string, Buffer>();
vi.mock('@libs/security/bounded-download', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@libs/security/bounded-download')>()),
  downloadBounded: async (url: string) => {
    const { hostname, pathname } = new URL(url);
    return {
      data: mediaStore.get(
        hostname === 'media.test' ? 'provider-output' : pathname.slice(1),
      ),
    };
  },
}));
vi.mock('@api/collections/workflows/utils/story-audio', () => ({
  fitScore: async () => Buffer.from('score'),
  generateSong: async () => Buffer.from('song'),
  radioMix: async (voice: Buffer, music: Buffer, _s: number, credit = '') =>
    Buffer.concat([voice, music.subarray(0, 4), Buffer.from(credit)]),
}));
vi.mock('@api/events/event-film-catalog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@api/events/event-film-catalog')>()),
  filmScore: () => ({
    key: 'carol',
    mood: 'tender',
    title: 'Carol',
    url: 'https://cdn.genfeed.ai/score.mp3',
    credit: 'Music: Carol, CC BY 4.0',
  }),
}));
vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;
if (connectionString) {
  const url = new URL(connectionString);
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    !/test/i.test(url.pathname)
  )
    throw new Error('Film proof needs a disposable local database');
}

const openAtFullPrice = (
  _discount: unknown,
  _buyer: unknown,
  open: (applied: undefined) => Promise<string>,
) => open(undefined);

/** A check that finds the right people, and no empty band, in every picture. */
const sameCast = {
  fillFrame: async (_files: unknown, data: Buffer) => ({ data, drawings: 1 }),
  keep: async (_reference: string, drawn: object) => drawn,
} as never;

describe.skipIf(!connectionString)('anonymous film orders', () => {
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
  });
  const db = asPrismaService(prisma);
  const email = `film-${randomUUID()}@example.com`;
  const links = new EventOrderLinkService({
    get: () => 'event-test-secret',
  } as never);
  const files = {
    getPresignedDownloadUrlForObjectKey: async (key: string) =>
      `https://test.invalid/${key}`,
  };
  const logError = vi.fn();
  const service = new EventFilmsService(
    db,
    {} as never,
    links,
    files as never,
    { start: vi.fn() } as never,
    { error: logError } as never,
  );
  const dto = {
    slug: 'christmas',
    email,
    names: ['Lou'],
    locale: 'de',
    recipient: 'kids',
    filmType: 'kids',
    format: 'portrait',
    tier: 'classic',
    answers: ['toy'],
    descriptions: ['round glasses'],
  } as const;
  const preview = (address = email) =>
    service.preview({
      ...dto,
      email: address,
      names: [...dto.names],
      answers: [...dto.answers],
      descriptions: [...dto.descriptions],
    });
  afterAll(async () => {
    await prisma.eventOrder.deleteMany({
      where: { email: { endsWith: email } },
    });
    await prisma.$disconnect();
  });
  it('limits concurrent requests by email even across different IPs and requires an appearance', async () => {
    await expect(
      service.preview({
        ...dto,
        names: ['Joe'],
        answers: ['fun'],
        descriptions: [],
      }),
    ).rejects.toMatchObject({ status: 400 });
    const attempts = await Promise.allSettled(
      Array.from({ length: 5 }, () => preview()),
    );
    expect(attempts.filter((r) => r.status === 'fulfilled')).toHaveLength(3);
    expect(
      attempts
        .filter((r) => r.status === 'rejected')
        .map((r) => r.reason.status),
    ).toEqual([429, 429]);
  });
  it('caps free previews across all visitors, without counting or blocking paid buyers', async () => {
    const suffix = `cap${email}`;
    // Later specs sweep every order in the table.
    onTestFinished(async () => {
      await prisma.eventOrder.deleteMany({
        where: { email: { endsWith: suffix } },
      });
    });
    const seed = (count: number, over: object = {}) => {
      const ids = Array.from({ length: count }, () => randomUUID());
      return prisma.$transaction([
        prisma.eventOrder.createMany({
          data: ids.map((id) => ({
            id,
            email: `${id}${suffix}`,
            expiresAt: new Date(Date.now() + 86_400_000),
            slug: 'christmas',
            sourceKey: '',
            tokenHash: id,
            ...over,
          })),
        }),
        prisma.eventFilm.createMany({
          data: ids.map((orderId) => ({
            answers: {},
            catalogCommit: 'test',
            filmType: 'kids',
            names: ['Lou'],
            orderId,
            recipient: 'kids',
            sourceKeys: [],
            tier: 'classic',
          })),
        }),
      ]);
    };
    const used = await prisma.eventOrder.count({
      where: {
        createdAt: { gt: new Date(Date.now() - 86_400_000) },
        film: { isNot: null },
        paidAt: null,
      },
    });
    await seed(FREE_PREVIEWS_PER_DAY - used - 1);
    await seed(5, { paidAt: new Date() });
    await seed(5, { createdAt: new Date(Date.now() - 90_000_000) });

    const attempts = await Promise.allSettled(
      ['a', 'b', 'c', 'd'].map((name) => preview(`${name}${suffix}`)),
    );
    expect(attempts.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(
      attempts
        .filter((r) => r.status === 'rejected')
        .map((r) => r.reason.status),
    ).toEqual([429, 429, 429]);
    expect(logError).toHaveBeenCalledWith(
      expect.stringContaining('daily cap'),
      expect.anything(),
    );

    const photoOrderId = randomUUID();
    await prisma.eventOrder.create({
      data: {
        id: photoOrderId,
        email: `buyer${suffix}`,
        expiresAt: new Date(Date.now() + 86_400_000),
        paidAt: new Date(),
        slug: 'christmas',
        sourceKey: 'images/paid',
        tokenHash: links.tokenHashFor(photoOrderId),
      },
    });
    await expect(
      service.preview({
        ...dto,
        answers: [...dto.answers],
        descriptions: undefined,
        email: undefined,
        names: [...dto.names],
        photoOrderToken: links.tokenFor(photoOrderId),
      }),
    ).resolves.toHaveProperty('token');
  });
  it("orders a Valentine's film under its own link and refuses what it does not sell", async () => {
    const valentines = (over: object = {}) =>
      service.preview({
        ...dto,
        slug: 'valentines-day',
        email: `valentine${email}`,
        names: ['Noa', 'Mia'],
        filmType: 'couple',
        recipient: 'partner',
        answers: ['kitchen'],
        descriptions: ['red hair', 'blue eyes'],
        ...over,
      });
    for (const over of [
      { filmType: 'kids', names: ['Noa'], descriptions: ['red hair'] },
      { recipient: 'grandparents' },
    ]) {
      await expect(valentines(over)).rejects.toMatchObject({ status: 400 });
    }
    const { token } = await valentines();
    expect((await service.view(token)).slug).toBe('valentines-day');
    const order = await prisma.eventOrder.findFirstOrThrow({
      where: { tokenHash: links.hashToken(token) },
      include: { film: true },
    });
    expect(order.slug).toBe('valentines-day');
    expect(order.film?.styleKey).toBe('story-film-style-valentines');
    expect(links.filmUrl(order.slug, order.id, 'de')).toContain(
      `/de/valentines-day/film/${token}`,
    );
  });
  it('resumes a submitted clip, retries a failure and reuses the result on replay', async () => {
    const { token } = await preview(`retry${email}`);
    const order = (await prisma.eventOrder.findFirstOrThrow({
      where: { tokenHash: links.hashToken(token) },
      include: { film: { include: { items: true } } },
    })) as FilmOrder;
    expect(order.film.styleKey).toBe('story-film-style-animated');
    const step = {
      workflowKey: 'story-film-motion',
      runId: randomUUID(),
      nodeId: 'motion',
      position: 0,
      action: 'videoGen',
      input: {},
      values: {},
    };
    const row = await prisma.eventFilmItem.create({
      data: {
        kind: 'clip',
        orderId: order.id,
        position: 0,
        nodeId: step.nodeId,
        runId: step.runId,
        workflowKey: step.workflowKey,
        predictionId: 'in-flight',
      },
    });
    const checkpoint = new EventFilmCheckpointService(db);
    const result = await checkpoint.run(
      order,
      step,
      'clip',
      async (item, onSubmitted) => {
        if (item.predictionId === 'in-flight')
          throw new ProviderGenerationFailedError('in-flight', 'it failed');
        expect(item.attempts).toBe(1);
        expect(item.predictionId).toBeNull();
        await onSubmitted('second');
        return { costCents: 47, storageKey: 'videos/complete' };
      },
    );
    expect(result).toMatchObject({
      id: row.id,
      predictionId: 'second',
      costCents: 47,
    });
    const replay = await new EventFilmCheckpointService(db).run(
      order,
      step,
      'clip',
      async () => {
        throw new Error('already complete');
      },
    );
    expect(replay.storageKey).toBe('videos/complete');
    expect(
      (await prisma.eventOrder.findUniqueOrThrow({ where: { id: order.id } }))
        .costCents,
    ).toBe(47);
  });
  it.each(EVENT_SLUGS)(
    'makes the %s film preview through the shared generation service',
    async (slug) => {
      const { film } = EVENT_PAGES[slug];
      const order = await prisma.eventOrder.create({
        data: {
          email: `${slug}${email}`,
          expiresAt: new Date(Date.now() + 86_400_000),
          sourceKey: '',
          film: {
            create: {
              answers: { answers: [], descriptions: ['red hair', 'blue eyes'] },
              catalogCommit: 'test',
              filmType: film.types[0],
              names: ['Noa', 'Mia'],
              recipient: film.recipients[0],
              sourceKeys: [],
              tier: 'classic',
            },
          },
          slug,
          status: 'draft',
          tokenHash: randomUUID(),
        },
      });
      mediaStore.set(
        'provider-output',
        await sharp({
          create: { width: 50, height: 60, channels: 3, background: 'blue' },
        })
          .jpeg()
          .toBuffer(),
      );
      const replicate = createReplicateServiceMock();
      const storage = {
        ...files,
        ...fakeFilesClient,
        uploadToS3: async (
          key: string,
          type: string,
          { data }: { data: Buffer },
        ) => {
          const s3Key = `ingredients/${type}/${key}`;
          mediaStore.set(s3Key, data);
          return { s3Key };
        },
      };
      await new EventFilmFulfilmentService(
        db,
        new EventFilmMediaService(
          new EventFilmCheckpointService(db),
          createMediaGenerationService(replicate.service),
          storage as never,
          {} as never,
          {} as never,
          { ingredientsEndpoint: 'https://test.invalid' } as never,
          sameCast,
        ),
        { send: async () => undefined } as never,
        storage as never,
        {
          error: (_msg: string, err: unknown) => {
            throw err;
          },
        } as never,
      ).advance(order.id);

      const cover = await prisma.eventFilmItem.findFirstOrThrow({
        where: { kind: 'cover', orderId: order.id },
      });
      expect(cover.storageKey).toContain('.jpg');
      expect(replicate.state.submissions).toMatchObject([
        { isCompletionWebhookEnabled: false, predictionId: cover.predictionId },
      ]);
      // Later specs sweep every order in the table.
      await prisma.eventOrder.delete({ where: { id: order.id } });
    },
  );
  it('auto-approves a paid review only after its deadline and blocks edits afterward', async () => {
    const { token } = await preview(`approval${email}`);
    const order = await prisma.eventOrder.findFirstOrThrow({
      where: { tokenHash: links.hashToken(token) },
    });
    const worker = new EventFilmFulfilmentService(
      db,
      {} as never,
      {} as never,
      files as never,
      {} as never,
    );
    const due = new Date(Date.now() - 1000);
    await prisma.eventOrder.update({
      where: { id: order.id },
      data: {
        paidAt: due,
        status: 'generating',
        film: { update: { phase: 'review', reviewUntil: due, nextRunAt: due } },
      },
    });
    await Promise.all([worker.advance(order.id), worker.advance(order.id)]);
    const film = await prisma.eventFilm.findUniqueOrThrow({
      where: { orderId: order.id },
    });
    expect(film.phase).toBe('render');
    expect(film.approvedAt?.getTime()).toBeGreaterThan(due.getTime());
    await expect(
      service.review(links.tokenFor(order.id), { lines: ['late'] }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it.each([
    {
      error: 'Service is temporarily unavailable. Please try again later.',
      outcome: 'waits out a provider outage, then finishes the paid film',
      isFinal: false,
    },
    {
      error: 'The input was flagged as sensitive',
      outcome: 'fails at once when the provider refuses the picture',
      isFinal: true,
    },
  ])('$outcome', async ({ error, isFinal }) => {
    const { token } = await preview(
      `${isFinal ? 'refused' : 'outage'}${email}`,
    );
    const { id } = await prisma.eventOrder.findFirstOrThrow({
      where: { tokenHash: links.hashToken(token) },
    });
    const count = CHRISTMAS_FILM.tiers.classic.scenes;
    const scenes = Array.from({ length: count }, (_, i) => ({
      narration: 'Snow falls.',
      imagePrompt: `snow ${i}`,
      motionPrompt: 'Snowing',
    }));
    await prisma.eventOrder.update({
      where: { id },
      data: {
        amountCents: 3999,
        paidAt: new Date(),
        status: 'generating',
        film: {
          update: {
            phase: 'scenes',
            nextRunAt: new Date(),
            items: {
              create: [
                {
                  kind: 'cover',
                  storageKey: 'ingredients/images/cover.jpg',
                  completedAt: new Date(),
                  workflowKey: 'story-film-poster',
                  runId: 'poster',
                  nodeId: 'draw',
                },
                {
                  kind: 'script',
                  narration: JSON.stringify({ scenes }),
                  completedAt: new Date(),
                  workflowKey: 'story-film-script',
                  runId: 'script',
                  nodeId: 'script',
                },
              ],
            },
          },
        },
      },
    });
    mediaStore.set(
      'provider-output',
      await sharp({
        create: { width: 50, height: 60, channels: 3, background: 'blue' },
      })
        .jpeg()
        .toBuffer(),
    );
    const replicate = createReplicateServiceMock();
    const failing = new Set<string>();
    let isDown = true;
    replicate.state.failWith = ({ input, predictionId }) => {
      if (!isDown || !JSON.stringify(input).includes('snow 8')) return null;
      failing.add(predictionId);
      return error;
    };
    const storage = {
      ...files,
      ...fakeFilesClient,
      uploadToS3: async (
        key: string,
        type: string,
        { data }: { data: Buffer },
      ) => {
        const s3Key = `ingredients/${type}/${key}`;
        mediaStore.set(s3Key, data);
        return { s3Key };
      },
    };
    const worker = new EventFilmFulfilmentService(
      db,
      new EventFilmMediaService(
        new EventFilmCheckpointService(db),
        createMediaGenerationService(replicate.service),
        storage as never,
        {} as never,
        {} as never,
        { ingredientsEndpoint: 'https://test.invalid' } as never,
        sameCast,
      ),
      { send: async () => undefined } as never,
      storage as never,
      { error: vi.fn() } as never,
    );
    const read = () =>
      prisma.eventFilm.findUniqueOrThrow({
        where: { orderId: id },
        include: { order: true },
      });
    /** Runs the film now, and returns how long it then waits, in minutes. */
    const run = async () => {
      await prisma.eventFilm.update({
        where: { orderId: id },
        data: { nextRunAt: new Date() },
      });
      await worker.advance(id).catch(() => undefined);
      const { nextRunAt } = await read();
      return Math.round(((nextRunAt?.getTime() ?? 0) - Date.now()) / 60_000);
    };

    if (isFinal) {
      await run();
      expect(await read()).toMatchObject({
        phase: 'failed',
        order: { status: 'failed' },
      });
      expect((await service.view(token)).failureKind).toBe('photo');
      expect(failing.size).toBe(1);
      return;
    }
    expect([await run(), await run(), await run()]).toEqual([1, 5, 15]);
    expect(await read()).toMatchObject({
      phase: 'scenes',
      order: { status: 'generating' },
    });

    isDown = false;
    await run();
    expect(await read()).toMatchObject({ phase: 'review', attempts: 0 });
    // Every scene was paid for once, whatever failed around it.
    expect(replicate.state.submissions.length - failing.size).toBe(count);

    isDown = true;
    await prisma.eventFilmItem.deleteMany({
      where: { orderId: id, kind: 'still', position: 8 },
    });
    await prisma.eventFilm.update({
      where: { orderId: id },
      data: { phase: 'scenes' },
    });
    for (const minutes of [1, 5, 15, 30, 60]) {
      expect(await run()).toBe(minutes);
    }
    await run();
    expect(await read()).toMatchObject({
      phase: 'failed',
      order: { status: 'failed' },
    });
  });

  it.each(FILM_TIERS)(
    'resumes the %s workflow through review, approved extras and the other format',
    async (tier) => {
      const kids = tier === 'classic';
      const format = tier === 'extended' ? 'landscape' : 'portrait';
      const { token } = await service.preview({
        ...dto,
        format,
        tier,
        email: tier + email,
        names: ['Lou', 'Noa', 'Ari'],
        descriptions: ['short', 'tall', 'curly'],
        answers: ['toy'],
        filmType: kids ? 'kids' : tier === 'extended' ? 'two-adults' : 'couple',
        letter: kids ? undefined : 'Dear Lou',
      });
      const { id } = await prisma.eventOrder.findFirstOrThrow({
        where: { tokenHash: links.hashToken(token) },
      });
      const image = await sharp({
        create: { width: 50, height: 60, channels: 3, background: 'blue' },
      })
        .jpeg()
        .toBuffer();
      mediaStore.set('provider-output', image);
      const replicate = createReplicateServiceMock();
      const seen: string[] = [];
      const count = CHRISTMAS_FILM.tiers[tier].scenes;
      const script = JSON.stringify({
        scenes: Array.from({ length: count }, (_, i) => ({
          narration: 'Snow falls.',
          imagePrompt: 'snow',
          motionPrompt: `Snowing ${i}`,
        })),
      });
      const storage = {
        ...files,
        ...fakeFilesClient,
        uploadToS3: async (
          key: string,
          type: string,
          { data }: { data: Buffer },
        ) => {
          const s3Key = `ingredients/${type}/${key}`;
          mediaStore.set(s3Key, data);
          return { s3Key };
        },
      };
      const media = new EventFilmMediaService(
        new EventFilmCheckpointService(db),
        createMediaGenerationService(replicate.service, {
          textToSpeech: async (_voice: string, text: string) => {
            seen.push(text);
            return { audioBase64: Buffer.alloc(32000).toString('base64') };
          },
        } as never),
        storage as never,
        {
          chatCompletion: async ({
            response_format,
          }: {
            response_format: unknown;
          }) => ({
            choices: [
              {
                message: {
                  content: response_format ? script : 'The story of Lou.',
                },
              },
            ],
          }),
        } as never,
        {
          processVideo: async ({ id }: { id: string }) => ({ jobId: id }),
          waitForJob: async (id: string) => ({
            s3Key: `ingredients/videos/${id}.mp4`,
            fps: 24,
            width: 1080,
            height: 1920,
            durationFrames: 2160,
            durationSeconds: 90,
            size: 100,
            url: 'https://test.invalid/video',
            rendererVersion: EDITOR_RENDERER_VERSION,
          }),
        } as never,
        { ingredientsEndpoint: 'https://test.invalid' } as never,
        sameCast,
      );
      const sent: string[] = [];
      const worker = () =>
        new EventFilmFulfilmentService(
          db,
          media,
          {
            send: async (_order: unknown, phase: string) => sent.push(phase),
          } as never,
          storage as never,
          {
            error: (_msg: string, err: unknown) => {
              throw err;
            },
          } as never,
        );
      const advance = () => worker().advance(id);
      await advance();
      expect((await service.view(token)).posterUrl).toContain('.jpg');
      await advance();
      const addons = [
        'extraPerson',
        ...(kids ? ['radio', 'book', 'song'] : ['letter']),
      ];
      await prisma.eventOrder.update({
        where: { id },
        data: {
          amountCents: 3999,
          paidAt: new Date(
            Date.parse(CHRISTMAS_FILM.cutoff) + (kids ? 1000 : -13 * 3600_000),
          ),
          status: 'generating',
          film: { update: { addons, phase: 'script', nextRunAt: new Date() } },
        },
      });
      await advance();
      await advance();
      await advance();
      const review = await service.view(token);
      const editHours =
        (Date.parse(review.reviewUntil ?? '') - Date.now()) / 3600_000;
      expect(Math.round(editHours)).toBe(kids ? 2 : 12);
      if (kids) expect(review.files.print).toContain('.jpg');
      else expect(review.files.print).toBeUndefined();
      expect(review.scenes).toHaveLength(count);
      expect(review.videoUrl).toBeUndefined();
      await service.review(token, {
        lines: Array.from({ length: count }, (_, i) => `Edited line ${i}`),
      });
      await advance();
      await advance();
      const ready = await service.view(token);
      expect(ready.phase).toBe('ready');
      expect(ready.videoUrl).toContain('.mp4');
      expect(ready.format).toBe(format);
      // Only the format the buyer chose was filmed.
      expect(ready.otherVideoUrl).toBeUndefined();
      expect(ready.musicCredit).toBe('Music: Carol, CC BY 4.0');
      expect(seen).toContain('Edited line 0');
      expect(sent).toEqual(['preview', 'review', 'ready']);
      if (kids) {
        expect(ready.files.book).toContain('.pdf');
        expect(ready.files.radio).toContain('.mp3');
        const radio = [...mediaStore.values()].find((data) =>
          data.includes('Music: Carol'),
        );
        expect(radio).toBeDefined();
        expect(ready.files.song).toContain('.mp3');
        expect(seen).toContain('The story of Lou.');
      } else {
        expect(seen).toContain('Dear Lou');
        expect(ready.files.song).toBeUndefined();
      }
      const rows = await prisma.eventFilmItem.findMany({
        where: { orderId: id },
      });
      const isWide = format === 'landscape';
      const [own, other] = isWide ? ['wideClip', 'clip'] : ['clip', 'wideClip'];
      const clips = rows.filter((row) => row.kind === own);
      expect(clips).toHaveLength(count);
      expect(rows.some((row) => row.kind === other)).toBe(false);
      // Scenes copy the poster's characters.
      const cover = rows.find((row) => row.kind === 'cover')?.storageKey;
      const drawings = replicate.state.submissions
        .filter(
          ({ model }) => model === MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_PRO,
        )
        .map(({ input }) => input as Record<string, unknown>);
      const drawn = (ratio: string) =>
        drawings.filter((input) => input.aspect_ratio === ratio);
      // The poster is upright; the scenes have the shape of the film.
      expect(drawn('9:16')).toHaveLength(isWide ? 1 : count + 1);
      expect(drawn('16:9')).toHaveLength(isWide ? count : 0);
      expect(drawings).toHaveLength(count + 1);
      expect(
        drawings.filter((input) =>
          String((input.image_input as string[])?.[0]).endsWith(String(cover)),
        ),
      ).toHaveLength(count);
      // Every still and clip came from the shared service; stills one at a time.
      expect(
        replicate.state.submissions.filter(
          ({ model }) => model === MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH,
        ),
      ).toHaveLength(clips.length);
      expect(
        replicate.state.peakInFlight[
          MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_PRO
        ],
      ).toBe(1);
      expect(
        replicate.state.submissions.some(
          ({ isCompletionWebhookEnabled }) => isCompletionWebhookEnabled,
        ),
      ).toBe(false);
      expect(
        (await prisma.eventOrder.findUniqueOrThrow({ where: { id } }))
          .costCents,
      ).toBe(rows.reduce((total, row) => total + row.costCents, 0));

      // The buyer adds the other format to the finished film.
      const before = replicate.state.submissions.length;
      await prisma.eventFilm.update({
        where: { orderId: id },
        data: {
          addons: { push: 'format' },
          phase: 'render',
          nextRunAt: new Date(),
        },
      });
      const during = await service.view(token);
      expect(during.videoUrl).toEqual(ready.videoUrl);
      expect(during.otherVideoUrl).toBeUndefined();
      await advance();
      const both = await service.view(token);
      expect(both.phase).toBe('ready');
      expect(both.videoUrl).toEqual(ready.videoUrl);
      expect(both.otherVideoUrl).toContain('.mp4');
      expect(both.otherVideoUrl).not.toEqual(both.videoUrl);
      // It is filmed from the pictures the buyer approved: nothing is redrawn,
      // and nothing of the first film is made again.
      const added = replicate.state.submissions.slice(before);
      expect(added).toHaveLength(count);
      for (const { input, model } of added) {
        expect(model).toBe(MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH);
        expect(input).toMatchObject({ aspect_ratio: isWide ? '9:16' : '16:9' });
      }
    },
    60000,
  );

  it('sends three reminders and a deadline once across restarts, then honours address-wide opt-out', async () => {
    const address = `reminder${email}`;
    const { token } = await preview(address);
    const order = await prisma.eventOrder.findFirstOrThrow({
      where: { tokenHash: links.hashToken(token) },
    });
    const day = 86400_000;
    const cutoff = Date.parse(CHRISTMAS_FILM.cutoff);
    const start = new Date(cutoff - 12 * day);
    const messages: { idempotencyKey: string; text: string; html: string }[] =
      [];
    const send = new EventFilmEmailService(
      links,
      {
        deliverEmail: async (message: (typeof messages)[number]) =>
          messages.push(message),
      } as never,
      {} as never,
    );
    const make = () =>
      new EventFilmRemindersService(
        db,
        send,
        {} as never,
        {
          error: (_msg: string, err: unknown) => {
            throw err;
          },
        } as never,
      );
    await prisma.eventFilm.update({
      where: { orderId: order.id },
      data: {
        phase: 'preview',
        reminderAt: nextFilmReminder('christmas', start, 0),
      },
    });
    for (const n of [1, 3, 7, 10, 11, 12]) {
      const date = new Date(start.getTime() + n * day);
      await Promise.all([make().sweep(date), make().sweep(date)]);
    }
    expect(messages.map((m) => m.idempotencyKey.split('/').at(-1))).toEqual([
      'reminder-0',
      'reminder-1',
      'reminder-2',
      'deadline',
    ]);
    for (const message of messages) {
      expect(message.text).toContain(`${token}#unsubscribe`);
      expect(message.html).toContain('abbestellen');
    }
    await service.unsubscribe(token);
    const next = await preview(address);
    expect((await service.view(next.token)).unsubscribed).toBe(true);
    expect(nextFilmReminder('christmas', new Date(cutoff), 0)).toBeNull();
  });
  it('waits for a later deadline once the three reminders are spent', async () => {
    const { token } = await preview(`moved${email}`);
    const order = await prisma.eventOrder.findFirstOrThrow({
      where: { tokenHash: links.hashToken(token) },
    });
    const cutoff = Date.parse(CHRISTMAS_FILM.cutoff);
    // Scheduled against an earlier cutoff, so it falls due before this deadline.
    const due = new Date(cutoff - 36 * 3600_000);
    await prisma.eventFilm.update({
      where: { orderId: order.id },
      data: { phase: 'preview', reminderAt: due, reminderCount: 3 },
    });
    const send = vi.fn();
    await new EventFilmRemindersService(
      db,
      { send } as never,
      {} as never,
      { error: vi.fn() } as never,
    ).sweep(due);
    expect(
      send.mock.calls.filter(([sent]) => sent.id === order.id),
    ).toHaveLength(0);
    const film = await prisma.eventFilm.findUniqueOrThrow({
      where: { orderId: order.id },
    });
    expect(film.reminderCount).toBe(3);
    expect(film.reminderAt?.getTime()).toBe(cutoff - 86400_000);
  });
  it('purges expired unpaid art and answers while retaining a shared original', async () => {
    const { token } = await preview(`expire${email}`);
    const order = await prisma.eventOrder.findFirstOrThrow({
      where: { tokenHash: links.hashToken(token) },
    });
    const photo = `shared-${email}`;
    const other = await preview(`retain${email}`);
    await prisma.eventOrder.update({
      where: { tokenHash: links.hashToken(other.token) },
      data: { sourceKey: photo },
    });
    await prisma.eventOrder.update({
      where: { id: order.id },
      data: {
        expiresAt: new Date(0),
        film: {
          update: {
            sourceKeys: [photo],
            items: {
              create: {
                kind: 'cover',
                nodeId: 'cover',
                workflowKey: 'story-film-poster',
                runId: order.id,
                storageKey: 'expired.jpg',
              },
            },
          },
        },
      },
    });
    const removed: string[] = [];
    const cleanup = new EventFilmRemindersService(
      db,
      {} as never,
      { deleteStoredObject: async (key: string) => removed.push(key) } as never,
      {
        error: (_msg: string, err: unknown) => {
          throw err;
        },
      } as never,
    );
    // Just after this order expired and before any reminder other tests left
    // is due, so the result does not depend on today's date.
    await cleanup.sweep(new Date(1));
    expect(removed).toEqual(['expired.jpg']);
    expect(
      await prisma.eventOrder.findUnique({ where: { id: order.id } }),
    ).toBeNull();
    expect(await prisma.eventFilm.count({ where: { orderId: order.id } })).toBe(
      0,
    );
  });

  it('stores pets and bills each one as an extra cast member at checkout', async () => {
    const pet = {
      name: 'Bruno',
      species: 'dog' as const,
      appearance: 'brown beagle',
    };
    const { token } = await service.preview({
      ...dto,
      email: `pet${email}`,
      names: ['Lou'],
      answers: [...dto.answers],
      descriptions: [...dto.descriptions],
      pets: [
        pet,
        { name: 'Miso', species: 'cat', appearance: 'black, white paws' },
      ],
    });
    expect(await service.view(token)).toMatchObject({
      extraPeople: 0,
      pets: ['Bruno', 'Miso'],
    });
    await prisma.eventFilm.updateMany({
      where: { order: { is: { tokenHash: links.hashToken(token) } } },
      data: { phase: 'preview' },
    });
    const create = vi.fn(async (_params: unknown) => ({
      id: randomUUID(),
      url: 'https://checkout.test',
    }));
    const checkout = new EventCheckoutService(
      db,
      {
        stripe: {
          products: { retrieve: vi.fn() },
          checkout: { sessions: { create } },
        },
      } as never,
      { get: () => 'sk_test_local' } as never,
      links,
      {} as never,
      { log: vi.fn(), error: vi.fn(), warn: vi.fn() } as never,
      { readSessionUserId: async () => null } as never,
      { find: async () => undefined, redeem: openAtFullPrice } as never,
    );
    await checkout.filmCheckout(
      token,
      { tier: 'classic', addons: [] },
      { granted: true },
    );
    expect(create.mock.calls[0][0]).toMatchObject({
      line_items: [
        { price_data: { unit_amount: 3990 }, quantity: 1 },
        { price_data: { unit_amount: 490 }, quantity: 2 },
      ],
    });
  });

  it.each([
    ['signed-in', true, { promotion_code: 'promo_film' }],
    ['signed-out', false, { coupon: 'coupon_film' }],
  ])(
    'applies only a film discount issued to a %s buyer and fulfils the discounted payment',
    async (kind, signedIn, applied) => {
      const buyerEmail = `discount-${kind}-${email}`;
      const { token } = await preview(buyerEmail);
      const order = await prisma.eventOrder.findFirstOrThrow({
        where: { tokenHash: links.hashToken(token) },
      });
      await prisma.eventFilm.update({
        where: { orderId: order.id },
        data: { phase: 'preview' },
      });
      const log = { log: vi.fn(), error: vi.fn(), warn: vi.fn() } as never;
      const code = (id: string, metadata: Record<string, string>) => ({
        id,
        metadata,
        expires_at: null,
        max_redemptions: null,
        promotion: {
          coupon: {
            id: 'coupon_film',
            max_redemptions: null,
            redeem_by: null,
            valid: true,
          },
        },
        restrictions: { first_time_transaction: false, minimum_amount: null },
        times_redeemed: 0,
      });
      let codes = [code('promo_other', {})];
      let sessionId = '';
      const create = vi.fn(async (_params: unknown) => {
        sessionId = randomUUID();
        return { id: sessionId, url: 'https://checkout.test' };
      });
      const buyer = await prisma.user.create({
        data: {
          email: buyerEmail,
          emailVerified: true,
          handle: `film-buyer-${randomUUID().slice(0, 8)}`,
        },
      });
      onTestFinished(async () => {
        await prisma.user.deleteMany({ where: { id: buyer.id } });
      });
      const stripe = {
        stripe: {
          products: { retrieve: vi.fn() },
          customers: { search: async () => ({ data: [{ id: 'buyer' }] }) },
          promotionCodes: {
            list: async (query: { customer: string; active: boolean }) => ({
              data: query.customer === 'buyer' && query.active ? codes : [],
            }),
          },
          checkout: {
            sessions: {
              create,
              retrieve: async () => ({ status: 'expired' }),
            },
          },
        },
      } as never;
      const checkout = new EventCheckoutService(
        db,
        stripe,
        { get: () => 'sk_test_local' } as never,
        links,
        {} as never,
        log,
        {
          readSessionUserId: async () => (signedIn ? buyer.id : null),
        } as never,
        new EventFilmDiscountService(db, stripe, {} as never, log),
      );
      const start = () =>
        checkout.filmCheckout(
          token,
          { tier: 'classic', addons: [] },
          { granted: true },
        );

      await start();
      expect(create.mock.calls[0][0]).toMatchObject({
        allow_promotion_codes: false,
      });
      expect(create.mock.calls[0][0]).not.toHaveProperty('discounts');

      codes = [...codes, code('promo_film', { filmEvent: 'christmas' })];
      await start();
      expect(create.mock.calls[1][0]).toMatchObject({
        discounts: [applied],
      });
      expect(create.mock.calls[1][0]).not.toHaveProperty(
        'allow_promotion_codes',
      );

      const row = await prisma.eventOrderCheckout.findUniqueOrThrow({
        where: { stripeSessionId: sessionId },
      });
      const purchases: unknown[] = [];
      const worker = new EventFulfilmentService(
        db,
        files as never,
        {} as never,
        {} as never,
        {} as never,
        { capture: vi.fn() } as never,
        log,
        {
          enqueue: async (job: unknown) => {
            purchases.push(job);
          },
        } as never,
      );
      const session = {
        id: sessionId,
        payment_status: 'paid',
        payment_intent: randomUUID(),
        currency: 'eur',
        amount_total: 100,
        metadata: { orderId: order.id, checkoutId: row.id },
      };
      // An amount that no discount explains is still refused.
      await expect(
        worker.handleCheckoutCompleted(session as never),
      ).rejects.toThrow('Film payment mismatch');
      expect((await service.view(token)).paid).toBe(false);

      await worker.handleCheckoutCompleted({
        ...session,
        total_details: { amount_discount: row.amountCents - 100 },
      } as never);
      expect(await service.view(token)).toMatchObject({
        paid: true,
        amountCents: 100,
        phase: 'script',
      });
      expect(purchases).toEqual([
        { checkoutId: row.id, orderId: order.id, amountCents: 100 },
      ]);
      expect(
        await prisma.eventOrderCheckout.findUniqueOrThrow({
          where: { id: row.id },
        }),
      ).toMatchObject({ amountCents: 100, status: 'paid' });
    },
  );

  it('makes the film of an order whose discount covers the whole price', async () => {
    const { token } = await preview(`free${email}`);
    const order = await prisma.eventOrder.findFirstOrThrow({
      where: { tokenHash: links.hashToken(token) },
    });
    const id = randomUUID();
    const row = await prisma.eventOrderCheckout.create({
      data: {
        amountCents: 3990,
        filmTier: 'classic',
        metaConsent: { granted: true },
        orderId: order.id,
        stripeSessionId: id,
      },
    });
    const log = { log: vi.fn(), error: vi.fn(), warn: vi.fn() } as never;
    const enqueue = vi.fn();
    const worker = new EventFulfilmentService(
      db,
      files as never,
      {} as never,
      {} as never,
      {} as never,
      { capture: vi.fn() } as never,
      log,
      { enqueue } as never,
    );
    const session = {
      id,
      amount_total: 0,
      currency: order.currency,
      metadata: { checkoutId: row.id, orderId: order.id },
      payment_intent: null,
      total_details: { amount_discount: 3990 },
    };
    // Unpaid is never free.
    await worker.handleCheckoutCompleted({
      ...session,
      payment_status: 'unpaid',
    } as never);
    expect((await service.view(token)).paid).toBe(false);

    await worker.handleCheckoutCompleted({
      ...session,
      payment_status: 'no_payment_required',
    } as never);
    expect(await service.view(token)).toMatchObject({
      amountCents: 0,
      paid: true,
      phase: 'script',
    });
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('fulfils only the Stripe-confirmed SKU once and disables the film page after a refund', async () => {
    const { token } = await preview(`payment${email}`);
    const order = await prisma.eventOrder.findFirstOrThrow({
      where: { tokenHash: links.hashToken(token) },
    });
    await prisma.eventFilm.update({
      where: { orderId: order.id },
      data: { phase: 'preview' },
    });
    const id = randomUUID();
    const create = vi.fn(async (_params: unknown) => ({
      id,
      url: 'https://checkout.test',
    }));
    const stripe = {
      stripe: {
        products: { retrieve: vi.fn() },
        checkout: { sessions: { create } },
      },
    };
    const log = { log: vi.fn(), error: vi.fn(), warn: vi.fn() } as never;
    const checkout = new EventCheckoutService(
      db,
      stripe as never,
      { get: () => 'sk_test_local' } as never,
      links,
      {} as never,
      log,
      { readSessionUserId: async () => null } as never,
      { find: async () => undefined, redeem: openAtFullPrice } as never,
    );
    await checkout.filmCheckout(
      token,
      { tier: 'keepsake', addons: ['book'] },
      { granted: true },
    );
    expect(create.mock.calls[0][0]).toMatchObject({
      locale: 'de',
      line_items: [
        { price_data: { unit_amount: 5990, currency: 'eur' } },
        { price_data: { unit_amount: 1490, currency: 'eur' } },
      ],
    });
    const row = await prisma.eventOrderCheckout.findUniqueOrThrow({
      where: { stripeSessionId: id },
    });
    const payment_intent = randomUUID();
    const session = {
      id,
      payment_status: 'paid',
      payment_intent,
      currency: 'eur',
      amount_total: 7480,
      metadata: { orderId: order.id, checkoutId: row.id },
    };
    const purchases: unknown[] = [];
    const worker = new EventFulfilmentService(
      db,
      files as never,
      {} as never,
      {} as never,
      {} as never,
      { capture: vi.fn() } as never,
      log,
      {
        enqueue: async (job: unknown) => {
          purchases.push(job);
        },
      } as never,
    );
    await worker.handleCheckoutCompleted({
      ...session,
      payment_status: 'unpaid',
    } as never);
    expect((await service.view(token)).paid).toBe(false);
    expect(purchases).toEqual([]);
    await worker.handleCheckoutCompleted(session as never);
    await worker.handleCheckoutCompleted(session as never);
    expect(purchases).toEqual([
      { checkoutId: row.id, orderId: order.id, amountCents: 7480 },
    ]);
    expect(await service.view(token)).toMatchObject({
      paid: true,
      amountCents: 7480,
      tier: 'keepsake',
      addons: ['book'],
      phase: 'script',
    });
    const extraId = randomUUID();
    await prisma.eventFilm.update({
      where: { orderId: order.id },
      data: { phase: 'ready', approvedAt: new Date(), nextRunAt: null },
    });
    const extra = await prisma.eventOrderCheckout.create({
      data: {
        orderId: order.id,
        amountCents: 2390,
        filmTier: 'keepsake',
        filmAddons: ['song'],
        stripeSessionId: extraId,
      },
    });
    await worker.handleCheckoutCompleted({
      ...session,
      id: extraId,
      metadata: { orderId: order.id, checkoutId: extra.id },
      payment_intent: randomUUID(),
      amount_total: 2390,
    } as never);
    expect(await service.view(token)).toMatchObject({
      phase: 'render',
      addons: ['book', 'song'],
      amountCents: 9870,
    });
    expect(purchases).toEqual([
      { checkoutId: row.id, orderId: order.id, amountCents: 7480 },
    ]);
    await worker.revokeFilm({ payment_intent, refunded: true } as never);
    await expect(service.view(token)).rejects.toMatchObject({ status: 404 });
  });
});
