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
    judge = async (): Promise<object> => ({ isSamePeople: true, problem: '' }),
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

  it('redraws an approved scene wide from that same scene', async () => {
    const { input, kinds } = await draw('render', 'story-film-widescreen', 2, [
      PHOTO,
    ]);
    expect(kinds).toEqual(['wide']);
    expect(input).toMatchObject({
      aspect_ratio: '16:9',
      image_input: ['https://signed.test/ingredients/images/still-2.jpg'],
    });
  });

  it('refuses a wide picture of a scene that was never drawn', async () => {
    await expect(
      draw('render', 'story-film-widescreen', 2, [], {
        items: stills.slice(0, 2),
      }),
    ).rejects.toThrow('Missing approved scene');
  });

  it('keeps the approved scene when its wide picture is refused or an outage lasts', async () => {
    const wide = (failure: string, attempts: number) =>
      draw('render', 'story-film-widescreen', 2, [], { attempts, failure });
    const approved = {
      imageUrl: 'https://signed.test/ingredients/images/still-2.jpg',
    };
    expect((await wide('flagged as sensitive', 0)).output).toMatchObject(
      approved,
    );
    expect((await wide('provider is down', 4)).output).toMatchObject(approved);
    // A short outage is waited out, so the TV film still gets its picture.
    await expect(wide('provider is down', 3)).rejects.toThrow(
      'provider is down',
    );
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
      isSamePeople: false,
      problem: 'The man has fair skin.',
    });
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

    it('redraws a scene once when it shows someone else, and pays for both', async () => {
      const kept = await draw('scenes', 'story-film-scenes', 1, []);
      const scene = await draw('scenes', 'story-film-scenes', 1, [], {
        judge: stranger,
      });
      expect(scene.prompts).toHaveLength(2);
      expect(scene.prompts[1]).toMatch(/^Draw it .*The man has fair skin\./);
      expect(scene.stored).toMatchObject({
        narration: 'Line 1',
        storageKey: 'ingredients/images/new-2.jpg',
      });
      const { costCents: once } = kept.stored as { costCents: number };
      const { costCents: twice } = scene.stored as { costCents: number };
      expect(twice).toBe(2 * once - 1);
    });

    it('compares a wide picture with its approved scene, which a buyer may have chosen', async () => {
      const wide = await draw('render', 'story-film-widescreen', 2, [], {
        judge: stranger,
      });
      expect(wide.compared).toEqual([
        pictures(
          'ingredients/images/still-2.jpg',
          'ingredients/images/new-1.jpg',
        ),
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
