import { EventFilmCastService } from '@api/events/event-film-cast.service';
import type { EventFilmCheckpointService } from '@api/events/event-film-checkpoint.service';
import {
  EventFilmMediaService,
  type FilmOrder,
} from '@api/events/event-film-media.service';
import { fakeFilesClient } from '@api/services/files-microservice/client/image-process.fixture';
import { filmSceneCount, MODEL_KEYS } from '@genfeedai/contracts/constants';
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';

const POSTER = 'ingredients/images/poster.jpg';
const PHOTO = 'ingredients/images/photo.jpg';
const scenes = Array.from({ length: filmSceneCount('classic') }, (_, i) => ({
  imagePrompt: `Scene ${i}`,
  motionPrompt: `Shot ${i}`,
  narration: `Line ${i}`,
}));
const stills = scenes.map((_, position) => ({
  id: `still-${position}`,
  kind: 'still',
  position,
  storageKey: `ingredients/images/still-${position}.jpg`,
}));

/** Draws one picture and returns what the image model was asked for. */
async function draw(
  phase: string,
  workflowKey: string,
  position: number,
  sourceKeys: string[],
  {
    items = stills as object[],
    attempts = 0,
    format = 'portrait',
    failure = '',
    judge = async (): Promise<object> => ({ isMatch: true, problem: '' }),
    redrawFailure = '',
    drawings = [] as Buffer[],
  } = {},
) {
  const generateImage = vi.fn(
    async (_request: { input: Record<string, unknown> }) => {
      const isRedraw = generateImage.mock.calls.length > 1;
      if (failure) throw new Error(failure);
      if (isRedraw && redrawFailure) throw new Error(redrawFailure);
      return (
        drawings[generateImage.mock.calls.length - 1] ?? Buffer.from('picture')
      );
    },
  );
  const kinds: string[] = [];
  const stored: object[] = [];
  const completeStructured = vi.fn(
    async (_request: { messages: { content: unknown }[] }) => judge(),
  );
  let uploads = 0;
  const files: Buffer[] = [];
  const service = new EventFilmMediaService(
    {
      run: async (
        _order: unknown,
        _step: unknown,
        kind: string,
        produce: (item: object, submitted: () => void) => Promise<object>,
      ) => {
        kinds.push(kind);
        const result = await produce({}, () => undefined);
        stored.push(result);
        return { id: kind, ...result };
      },
    } as unknown as EventFilmCheckpointService,
    { generateImage } as never,
    {
      getPresignedDownloadUrlForObjectKey: async (key: string) =>
        `https://signed.test/${key}`,
      processImage: fakeFilesClient.processImage,
      uploadToS3: async (
        _key: string,
        _type: string,
        { data }: { data: Buffer },
      ) => {
        files.push(data);
        return { s3Key: `ingredients/images/new-${++uploads}.jpg` };
      },
    } as never,
    {} as never,
    {} as never,
    {} as never,
    new EventFilmCastService(
      { completeStructured } as never,
      { warn: vi.fn() } as never,
    ),
  );
  const output = await service.execute(
    {
      id: 'order',
      film: {
        attempts,
        format,
        phase,
        sourceKeys,
        tier: 'classic',
        items: [
          { id: 'cover', kind: 'cover', position: 0, storageKey: POSTER },
          {
            id: 'script',
            kind: 'script',
            narration: JSON.stringify({ scenes }),
            position: 0,
          },
          ...items,
        ],
      },
    } as unknown as FilmOrder,
    {
      action: 'imageGen',
      input: {
        model: MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_3,
        prompt: 'Draw it',
      },
      nodeId: 'image',
      position,
      runId: 'order/run',
      values: {},
      workflowKey,
    },
  );
  return {
    files,
    compared: completeStructured.mock.calls.map(
      ([{ messages }]) => messages[1].content,
    ),
    input: generateImage.mock.calls[0]?.[0].input,
    kinds,
    output,
    prompts: generateImage.mock.calls.map(([{ input }]) => input.prompt),
    stored: stored[0],
  };
}

describe('the pictures of a story film', () => {
  it('draws the poster from the photo of the buyer', async () => {
    const { input, kinds } = await draw('poster', 'story-film-poster', 0, [
      PHOTO,
    ]);
    expect(kinds).toEqual(['cover']);
    expect(input).toMatchObject({
      aspect_ratio: '9:16',
      image_input: [`https://signed.test/${PHOTO}`],
    });
  });

  it('draws every scene upright from the poster first, with or without a photo', async () => {
    const described = await draw('scenes', 'story-film-scenes', 1, []);
    expect(described.kinds).toEqual(['still']);
    expect(described.input).toMatchObject({
      aspect_ratio: '9:16',
      image_input: [`https://signed.test/${POSTER}`],
    });

    const photographed = await draw('scenes', 'story-film-scenes', 1, [PHOTO]);
    expect(photographed.input?.image_input).toEqual([
      `https://signed.test/${POSTER}`,
      `https://signed.test/${PHOTO}`,
    ]);
  });

  it('draws the scenes of a wide film wide, and its poster upright', async () => {
    const wide = { format: 'landscape' };
    const scene = await draw('scenes', 'story-film-scenes', 1, [], wide);
    expect(scene.input).toMatchObject({ aspect_ratio: '16:9' });
    const poster = await draw('poster', 'story-film-poster', 0, [], wide);
    expect(poster.input).toMatchObject({ aspect_ratio: '9:16' });
  });

  it('never replaces a scene of the film itself after a refusal', async () => {
    await expect(
      draw('scenes', 'story-film-scenes', 1, [], {
        attempts: 5,
        failure: 'flagged as sensitive',
      }),
    ).rejects.toThrow('flagged as sensitive');
  });

  describe('with an empty band in the frame', () => {
    const picture = (height: number) =>
      sharp({
        create: { width: 90, height: 160, channels: 3, background: '#f7f3e8' },
      })
        .composite([
          {
            input: {
              create: {
                width: 90,
                height,
                channels: 3,
                background: '#5b2d31',
              },
            },
            left: 0,
            top: 0,
          },
        ])
        .png()
        .toBuffer();
    const costOf = ({ stored }: { stored: object }) =>
      (stored as { costCents: number }).costCents;

    it('draws the poster again and keeps the one that fills the frame', async () => {
      const [banded, whole] = [await picture(125), await picture(160)];
      const clean = await draw('poster', 'story-film-poster', 0, [], {
        drawings: [whole],
      });
      const poster = await draw('poster', 'story-film-poster', 0, [], {
        drawings: [banded, whole],
      });
      expect(clean.prompts).toEqual(['Draw it']);
      expect(poster.prompts).toHaveLength(2);
      expect(poster.prompts[1]).toMatch(/^Draw it .*empty band/);
      expect(poster.files).toEqual([whole]);
      expect(costOf(poster)).toBe(2 * costOf(clean));
    });

    it('stops after two redraws, and keeps the picture when a redraw fails', async () => {
      const banded = await picture(125);
      const stubborn = await draw('scenes', 'story-film-scenes', 1, [], {
        drawings: [banded, banded, banded, banded],
      });
      expect(stubborn.prompts).toHaveLength(3);
      const refused = await draw('poster', 'story-film-poster', 0, [], {
        drawings: [banded],
        redrawFailure: 'flagged as sensitive',
      });
      expect(refused.files).toEqual([banded]);
    });
  });

  describe('compared with the picture they were drawn from', () => {
    const stranger = async () => ({
      isMatch: false,
      problem: 'The man has fair skin.',
    });
    /** Finds a problem in the first pictures only. */
    const matchesAfter = (wrong: number) => {
      let checks = 0;
      return async () =>
        ++checks > wrong ? { isMatch: true, problem: '' } : stranger();
    };
    const pictures = (...keys: string[]) =>
      keys.map((key) => ({
        image_url: { url: `https://signed.test/${key}` },
        type: 'image_url',
      }));

    it('keeps a scene that shows the people of the poster', async () => {
      const scene = await draw('scenes', 'story-film-scenes', 1, [PHOTO]);
      expect(scene.compared).toEqual([
        pictures(POSTER, 'ingredients/images/new-1.jpg'),
      ]);
      expect(scene.prompts).toEqual(['Draw it']);
      expect(scene.stored).toMatchObject({
        storageKey: 'ingredients/images/new-1.jpg',
      });
    });

    it('redraws a scene that does not match, checks the new one, and pays for both', async () => {
      const kept = await draw('scenes', 'story-film-scenes', 1, []);
      const scene = await draw('scenes', 'story-film-scenes', 1, [], {
        judge: matchesAfter(1),
      });
      expect(scene.compared).toEqual([
        pictures(POSTER, 'ingredients/images/new-1.jpg'),
        pictures(POSTER, 'ingredients/images/new-2.jpg'),
      ]);
      expect(scene.prompts).toHaveLength(2);
      expect(scene.prompts[1]).toMatch(/^Draw it .*The man has fair skin\./);
      expect(scene.stored).toMatchObject({
        narration: 'Line 1',
        storageKey: 'ingredients/images/new-2.jpg',
      });
      const { costCents: once } = kept.stored as { costCents: number };
      const { costCents: twice } = scene.stored as { costCents: number };
      expect(twice).toBe(2 * once);
    });

    it('stops after two redraws and keeps the last picture', async () => {
      const scene = await draw('scenes', 'story-film-scenes', 1, [], {
        judge: stranger,
      });
      expect(scene.prompts).toHaveLength(3);
      expect(scene.stored).toMatchObject({
        storageKey: 'ingredients/images/new-3.jpg',
      });
    });

    it('never holds up the film when the redraw or the check fails', async () => {
      const first = { storageKey: 'ingredients/images/new-1.jpg' };
      const refused = await draw('scenes', 'story-film-scenes', 1, [], {
        judge: stranger,
        redrawFailure: 'flagged as sensitive',
      });
      expect(refused.stored).toMatchObject(first);
      const unchecked = await draw('scenes', 'story-film-scenes', 1, [], {
        judge: async () => {
          throw new Error('model is down');
        },
      });
      expect(unchecked.prompts).toHaveLength(1);
      expect(unchecked.stored).toMatchObject(first);
    });

    it('does not check the poster, which has nothing to match', async () => {
      const poster = await draw('poster', 'story-film-poster', 0, [PHOTO], {
        judge: stranger,
      });
      expect(poster.compared).toEqual([]);
      expect(poster.prompts).toHaveLength(1);
    });
  });
});

describe('the shots of a story film', () => {
  async function shoot(
    workflowKey: string,
    amountCents: number,
    position = 2,
    { aspectRatio = '9:16', format = 'portrait' } = {},
  ) {
    const generateVideo = vi.fn(
      async (_job: { input: Record<string, unknown>; model: string }) =>
        Buffer.from('shot'),
    );
    const kinds: string[] = [];
    const service = new EventFilmMediaService(
      {
        run: async (
          _order: unknown,
          _step: unknown,
          kind: string,
          produce: (item: object, submitted: () => void) => Promise<object>,
        ) => {
          kinds.push(kind);
          return { id: kind, ...(await produce({}, () => undefined)) };
        },
      } as unknown as EventFilmCheckpointService,
      { generateVideo } as never,
      {
        getPresignedDownloadUrlForObjectKey: async (key: string) =>
          `https://signed.test/${key}`,
        uploadToS3: async () => ({ s3Key: 'ingredients/videos/shot.mp4' }),
      } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    await service.execute(
      {
        id: 'order',
        amountCents,
        paidAt: new Date(),
        film: {
          answers: {},
          format,
          phase: 'render',
          tier: 'classic',
          items: stills,
        },
      } as unknown as FilmOrder,
      {
        action: 'videoGen',
        input: {
          aspectRatio,
          duration: 7,
          model: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH,
          prompt: 'Film it',
        },
        nodeId: 'animate',
        position,
        runId: 'order/run',
        values: {},
        workflowKey,
      },
    );
    return { job: generateVideo.mock.calls[0][0], kinds };
  }

  it('films a scene from its own storyboard picture', async () => {
    const { job, kinds } = await shoot('story-film-motion', 100);
    expect(kinds).toEqual(['clip']);
    expect(job).toMatchObject({
      input: {
        duration: 7,
        start_image: 'https://signed.test/ingredients/images/still-2.jpg',
      },
      model: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH,
    });
  });

  it('films a longer opening shot, because the title lies over it', async () => {
    const opening = await shoot('story-film-motion', 100, 0);
    expect(opening.job).toMatchObject({ input: { duration: 10 } });
  });

  it('films a free test order on the cheapest model, in draft', async () => {
    const { job } = await shoot('story-film-motion', 0);
    expect(job).toMatchObject({
      input: {
        draft: true,
        image: 'https://signed.test/ingredients/images/still-2.jpg',
      },
      model: MODEL_KEYS.REPLICATE_PRUNAAI_P_VIDEO,
    });
  });

  it.each([
    ['portrait', '16:9', 'wideClip'],
    ['landscape', '9:16', 'clip'],
  ])(
    'films the other format of a %s film from the same picture, in its own shape',
    async (format, aspectRatio, kind) => {
      for (const amountCents of [100, 0]) {
        const { job, kinds } = await shoot(
          'story-film-motion',
          amountCents,
          2,
          { aspectRatio, format },
        );
        expect(kinds).toEqual([kind]);
        // The cheap model of a test order cannot film a picture in another shape.
        expect(job.model).toBe(MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH);
        expect(job.input).toMatchObject({
          aspect_ratio: aspectRatio,
          reference_images: [
            'https://signed.test/ingredients/images/still-2.jpg',
          ],
        });
        // A first frame would give the shot its own shape.
        expect(job.input).not.toHaveProperty('start_image');
        expect(job.input.prompt).toContain('@image_1');
      }
    },
  );
});
