import { ProviderGenerationFailedError } from '@api/collections/ingredients/errors/provider-generation-failed.error';
import { EventFilmCastService } from '@api/events/event-film-cast.service';
import type { EventFilmCheckpointService } from '@api/events/event-film-checkpoint.service';
import {
  EventFilmMediaService,
  type FilmOrder,
} from '@api/events/event-film-media.service';
import { filmSceneCount, MODEL_KEYS } from '@genfeedai/contracts/constants';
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
    failure = '',
    judge = async (): Promise<object> => ({ isMatch: true, problem: '' }),
    redrawFailure = '',
  } = {},
) {
  const generateImage = vi.fn(
    async (_request: { input: Record<string, unknown> }) => {
      const isRedraw = generateImage.mock.calls.length > 1;
      if (failure) throw new Error(failure);
      if (isRedraw && redrawFailure) throw new Error(redrawFailure);
      return Buffer.from('picture');
    },
  );
  const kinds: string[] = [];
  const stored: object[] = [];
  const completeStructured = vi.fn(
    async (_request: { messages: { content: unknown }[] }) => judge(),
  );
  let uploads = 0;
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
      uploadToS3: async () => ({
        s3Key: `ingredients/images/new-${++uploads}.jpg`,
      }),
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

  it('draws every scene from the poster first, with or without a photo', async () => {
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

  it('redraws an approved scene wide from that same scene and the cast of the poster', async () => {
    const { input, kinds } = await draw('render', 'story-film-widescreen', 2, [
      PHOTO,
    ]);
    expect(kinds).toEqual(['wide']);
    expect(input).toMatchObject({
      aspect_ratio: '16:9',
      image_input: [
        'https://signed.test/ingredients/images/still-2.jpg',
        `https://signed.test/${POSTER}`,
      ],
    });
  });

  it('refuses a wide picture of a scene that was never drawn', async () => {
    await expect(
      draw('render', 'story-film-widescreen', 2, [], {
        items: stills.slice(0, 2),
      }),
    ).rejects.toThrow('Missing approved scene');
  });

  it('never puts the upright scene in the TV film, however long an outage lasts', async () => {
    for (const attempts of [0, 5])
      await expect(
        draw('render', 'story-film-widescreen', 2, [], {
          attempts,
          failure: 'insufficient credit',
        }),
      ).rejects.toThrow('insufficient credit');
    // A refusal must not read as one: that would end the paid film for good.
    const refused = draw('render', 'story-film-widescreen', 2, [], {
      failure: 'flagged as sensitive',
    });
    // Nor may the refused job be resumed: the next try has to be a new one.
    await expect(refused).rejects.toThrow(ProviderGenerationFailedError);
    await expect(refused).rejects.toThrow('Widescreen frame was not drawn');
  });

  it('never replaces a scene of the film itself after a refusal', async () => {
    await expect(
      draw('scenes', 'story-film-scenes', 1, [], {
        attempts: 5,
        failure: 'flagged as sensitive',
      }),
    ).rejects.toThrow('flagged as sensitive');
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

    it('compares a wide picture with the poster, not with its own scene', async () => {
      const wide = await draw('render', 'story-film-widescreen', 2, [], {
        judge: matchesAfter(1),
      });
      expect(wide.compared).toEqual([
        pictures(POSTER, 'ingredients/images/new-1.jpg'),
        pictures(POSTER, 'ingredients/images/new-2.jpg'),
      ]);
      expect(wide.stored).toMatchObject({
        storageKey: 'ingredients/images/new-2.jpg',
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
  async function shoot(workflowKey: string, amountCents: number, position = 2) {
    const generateVideo = vi.fn(async (_job: object) => Buffer.from('shot'));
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
          phase: 'render',
          tier: 'classic',
          items: [
            ...stills,
            {
              kind: 'wide',
              position: 2,
              storageKey: 'ingredients/images/w.jpg',
            },
          ],
        },
      } as unknown as FilmOrder,
      {
        action: 'videoGen',
        input: {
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

  it('films each format from its own storyboard picture', async () => {
    const phone = await shoot('story-film-motion', 100);
    expect(phone.kinds).toEqual(['clip']);
    expect(phone.job).toMatchObject({
      input: {
        duration: 7,
        start_image: 'https://signed.test/ingredients/images/still-2.jpg',
      },
      model: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH,
    });
    const tv = await shoot('story-film-widescreen', 100);
    expect(tv.kinds).toEqual(['wideClip']);
    expect(tv.job).toMatchObject({
      input: { start_image: 'https://signed.test/ingredients/images/w.jpg' },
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
});
