import { renderStory } from '@api/collections/workflows/utils/story-export';
import { filmQuote } from '@api/events/event-film-pricing';
import { filmRender, type RenderStory } from '@api/events/event-film-render';
import { renderFilmPoster, storySchema } from '@api/events/event-film-story';
import { fakeFilesClient } from '@api/services/files-microservice/client/image-process.fixture';
import {
  CHRISTMAS_FILM,
  FILM_TIERS,
  getEventCurrency,
} from '@genfeedai/contracts/constants';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

describe('story film contracts', () => {
  const film = {
    names: ['A', 'B', 'C', 'D'],
    answers: {},
    filmType: 'couple',
    addons: [],
    phase: 'preview',
    tier: 'classic',
    letter: 'Thank you!',
  };
  it('prices extra people on the server and excludes them from subsequent purchases', () => {
    expect(
      filmQuote(
        CHRISTMAS_FILM,
        film,
        { tier: 'classic', addons: ['book', 'letter'] },
        getEventCurrency('de'),
        false,
      ),
    ).toEqual({ amountCents: 7450, addons: ['book', 'letter', 'extraPerson'] });
    expect(
      filmQuote(
        CHRISTMAS_FILM,
        film,
        { tier: 'classic', addons: ['song'] },
        'usd',
        true,
      ).amountCents,
    ).toBe(2399);
    expect(() =>
      filmQuote(
        CHRISTMAS_FILM,
        film,
        { tier: 'classic', addons: ['radio'] },
        'eur',
        false,
      ),
    ).toThrow();
    expect(() =>
      filmQuote(
        CHRISTMAS_FILM,
        { ...film, filmType: 'kids' },
        { tier: 'classic', addons: ['letter'] },
        'eur',
        false,
      ),
    ).toThrow();
  });
  it.each([
    ['classic', 1990, 1999],
    ['extended', 2490, 2499],
    ['keepsake', 3490, 3499],
  ] as const)(
    'sells the other format of a finished %s film by its length',
    (tier, eur, usd) => {
      const finished = { ...film, tier, phase: 'ready' };
      const quote = (
        order: Parameters<typeof filmQuote>[1],
        currency: 'eur' | 'usd',
        paidFor: (typeof FILM_TIERS)[number] = tier,
      ) =>
        filmQuote(
          CHRISTMAS_FILM,
          order,
          { tier: paidFor, addons: ['format'] },
          currency,
          true,
        );
      expect(quote(finished, 'eur')).toEqual({
        amountCents: eur,
        addons: ['format'],
      });
      expect(quote(finished, 'usd').amountCents).toBe(usd);
      // Not before the buyer has seen the film, not twice, and not at the
      // price of another length.
      expect(() => quote({ ...finished, phase: 'review' }, 'eur')).toThrow();
      expect(() => quote({ ...finished, addons: ['format'] }, 'eur')).toThrow();
      for (const other of FILM_TIERS.filter((key) => key !== tier))
        expect(() => quote(finished, 'eur', other)).toThrow();
    },
  );
  it('sells nothing that goes into the film once it is finished', () => {
    for (const key of ['book', 'song', 'letter'] as const)
      expect(() =>
        filmQuote(
          CHRISTMAS_FILM,
          { ...film, phase: 'ready' },
          { tier: 'classic', addons: [key] },
          'eur',
          true,
        ),
      ).toThrow();
  });
  it('rejects unusable scripts, including wrong scene count and blank narration', () => {
    const scene = {
      imagePrompt: 'snow',
      motionPrompt: 'Snow swirls.',
      narration: 'Snow fell.',
    };
    expect(storySchema(1).parse({ scenes: [scene] }).scenes).toEqual([scene]);
    expect(() => storySchema(2).parse({ scenes: [scene] })).toThrow();
    expect(() =>
      storySchema(1).parse({ scenes: [{ ...scene, narration: ' ' }] }),
    ).toThrow();
  });
  it('refuses a scene without a directed shot, because every scene is filmed', () => {
    const scene = { imagePrompt: 'snow', narration: 'Snow fell.' };
    for (const motionPrompt of ['', '  ', null, undefined, 'a'.repeat(301)]) {
      expect(() =>
        storySchema(1).parse({ scenes: [{ ...scene, motionPrompt }] }),
      ).toThrow();
    }
  });
  it('flattens the watermark and safely typesets buyer text', async () => {
    const raw = await sharp({
      create: { width: 300, height: 500, channels: 3, background: 'black' },
    })
      .jpeg()
      .toBuffer();
    const data = await renderFilmPoster(fakeFilesClient, raw, 'A & B <title>');
    expect(await sharp(data).metadata()).toMatchObject({
      width: 900,
      height: 1600,
      format: 'jpeg',
    });
    const mark = await sharp(data)
      .extract({ left: 200, top: 650, width: 500, height: 300 })
      .raw()
      .toBuffer();
    expect(mark.some((value) => value > 70)).toBe(true);
  });
  it('names the fonts the files service has installed', async () => {
    let overlay = '';
    await renderFilmPoster(
      {
        processImage: async (input, request) => {
          for (const step of request.outputs[0].steps)
            if (step.op === 'compositeSvg')
              overlay = Buffer.from(step.inputBase64, 'base64').toString();
          return fakeFilesClient.processImage(input, request);
        },
      },
      await sharp({
        create: { width: 90, height: 160, channels: 3, background: '#234' },
      })
        .png()
        .toBuffer(),
      'A & B',
    );
    const fonts = [...overlay.matchAll(/font-family="([^"]+)"/g)];
    expect(fonts.map(([, font]) => font.split(',')[0])).toEqual([
      'Liberation Serif',
      'Liberation Sans',
      'Liberation Sans',
    ]);
  });
  const shoot = (
    sceneCount: number,
    { voiceMs = 3500, shotMs = 7000, extra = {} } = {},
  ) =>
    ({
      ...film,
      sceneCount,
      items: [
        ...Array.from({ length: sceneCount }, (_, position) =>
          ['speech', 'still', 'clip', 'wideClip'].map((kind) => ({
            id: `${kind}${position}`,
            position,
            kind,
            storageKey: `ingredients/videos/${kind}${position}`,
            // The opening shot is longer: the title lies over it.
            durationMs:
              kind === 'speech' ? voiceMs : shotMs + (position ? 0 : 3000),
          })),
        ).flat(),
        { kind: 'music', storageKey: 'ingredients/musics/score', id: 'score' },
      ],
      ...extra,
    }) as unknown as RenderStory;
  it('asks for a level soundtrack that keeps the score under the voice', async () => {
    const params: Record<string, unknown>[] = [];
    const queue = {
      processVideo: async (job: { params: Record<string, unknown> }) => {
        params.push(job.params);
        // The render itself is not under test.
        throw new Error('stop');
      },
    };
    await expect(
      renderStory(
        queue as never,
        'https://cdn.test',
        { organizationId: 'org', userId: 'user' },
        shoot(1),
        { id: 'render', kind: 'render', attempts: 0, predictionId: null },
        async () => undefined,
        'A & B',
      ),
    ).rejects.toThrow('stop');
    expect(params).toEqual([
      expect.objectContaining({
        isLoudnormEnabled: true,
        isMixPreserved: true,
      }),
    ]);
  });
  it.each(FILM_TIERS)(
    'plays %s as video from the first scene to the last, in both formats',
    (tier) => {
      const { scenes, seconds } = CHRISTMAS_FILM.tiers[tier];
      const order = shoot(scenes, {
        extra: {
          answers: {
            pets: [{ name: 'Bruno', species: 'dog', appearance: 'brown' }],
          },
        },
      });
      for (const tv of [false, true]) {
        const { snapshot } = filmRender(order, 'A & B', 'https://cdn.test', tv);
        const { fps, width } = snapshot.settings;
        const [pictures, voices] = snapshot.tracks;
        expect(width).toBe(tv ? 1920 : 1080);
        // Each film plays the shots filmed in its own format, never a picture.
        expect(pictures.clips.map(({ id }) => id)).toEqual(
          Array.from(
            { length: scenes },
            (_, i) => `${tv ? 'wideClip' : 'clip'}${i}`,
          ),
        );
        expect(pictures.clips.every((clip) => clip.placement === 'fill')).toBe(
          true,
        );
        expect(pictures.clips.some((clip) => clip.mediaType === 'image')).toBe(
          false,
        );
        // They follow each other without a gap, up to the closing names.
        pictures.clips.forEach((clip, i) => {
          expect(clip.durationFrames).toBe((i ? 7 : 10) * fps);
          expect(clip.startFrame).toBe(i ? (3 + 7 * i) * fps : 0);
        });
        // The title lies over the moving opening shot, below the faces, and the
        // narrator waits for it.
        const title = snapshot.tracks[3].clips.find(({ id }) => id === 'title');
        expect(title).toMatchObject({ durationFrames: 3 * fps, startFrame: 0 });
        expect(title?.textOverlay?.position.y).toBeGreaterThan(70);
        expect(voices.clips[0].startFrame).toBeGreaterThanOrEqual(3 * fps);
        expect(voices.clips).toHaveLength(scenes);
        expect(pictures.volume).toBe(0);
        expect(
          Math.abs(snapshot.totalDurationFrames / fps - seconds),
        ).toBeLessThanOrEqual(4);
        expect(JSON.stringify(snapshot)).toContain('A · B · C · D · Bruno');
      }
    },
  );
  it('lets a long line run into the next shot and never talks over it', () => {
    const { snapshot } = filmRender(
      shoot(3, { voiceMs: 9000 }),
      'A & B',
      'https://cdn.test',
    );
    const [pictures, voices, , titles] = snapshot.tracks;
    voices.clips.slice(1).forEach((line, i) => {
      const before = voices.clips[i];
      expect(line.startFrame).toBeGreaterThan(
        before.startFrame + before.durationFrames - 1,
      );
    });
    expect(pictures.clips.map((clip) => clip.durationFrames)).toEqual([
      240, 168, 168,
    ]);
    const last = voices.clips[2];
    const credits = titles.clips.find(({ id }) => id === 'credits');
    expect(credits?.startFrame).toBeGreaterThanOrEqual(
      last.startFrame + last.durationFrames,
    );
  });
  it('makes no film when a shot is missing', () => {
    const order = shoot(3);
    order.items = order.items.filter(
      ({ id }) => id !== 'clip1' && id !== 'wideClip1',
    );
    for (const tv of [false, true])
      expect(() => filmRender(order, 'A & B', 'https://cdn.test', tv)).toThrow(
        'Missing film shot',
      );
  });
  it('credits an attribution-licensed score under the closing names', () => {
    const order = shoot(12);
    const plain = filmRender(order, 'A & B', 'https://cdn.test').snapshot;
    expect(plain.tracks.map((t) => t.id)).not.toContain('credit');
    const { snapshot } = filmRender(
      { ...order, musicCredit: 'Music: Jul by Scott Buckley, CC BY 4.0' },
      'A & B',
      'https://cdn.test',
    );
    const names = snapshot.tracks
      .find((t) => t.id === 'text')
      ?.clips.find((clip) => clip.id === 'credits');
    const credit = snapshot.tracks.find((t) => t.id === 'credit')?.clips[0];
    expect(credit?.textOverlay?.text).toBe(
      'Music: Jul by Scott Buckley, CC BY 4.0',
    );
    expect(credit?.startFrame).toBe(names?.startFrame);
    expect(credit?.durationFrames).toBe(names?.durationFrames);
    expect(credit?.textOverlay?.position.y).toBeGreaterThan(50);
  });
  it('credits the pets and the score together in a film with both', () => {
    const { snapshot } = filmRender(
      shoot(12, {
        extra: {
          answers: {
            pets: [{ name: 'Bruno', species: 'dog', appearance: 'brown' }],
          },
          musicCredit: 'Music: Jul by Scott Buckley, CC BY 4.0',
        },
      }),
      'A & B',
      'https://cdn.test',
    );
    const names = snapshot.tracks
      .find((t) => t.id === 'text')
      ?.clips.find((clip) => clip.id === 'credits');
    const credit = snapshot.tracks.find((t) => t.id === 'credit')?.clips[0];
    expect(names?.textOverlay?.text).toBe('A · B · C · D · Bruno');
    expect(credit?.textOverlay?.text).toBe(
      'Music: Jul by Scott Buckley, CC BY 4.0',
    );
    expect(credit?.startFrame).toBe(names?.startFrame);
  });
});
