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
  const shoot = (
    sceneCount: number,
    { voiceMs = 3500, shotMs = 7000, extra = {} } = {},
  ) =>
    ({
      ...film,
      sceneCount,
      items: [
        ...Array.from({ length: sceneCount }, (_, position) =>
          ['speech', 'still', 'wide', 'clip', 'wideClip'].map((kind) => ({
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
      for (const [tv, shot] of [
        [false, 'clip'],
        [true, 'wideClip'],
      ] as const) {
        const { snapshot } = filmRender(order, 'A & B', 'https://cdn.test', tv);
        const { fps, width } = snapshot.settings;
        const [pictures, voices] = snapshot.tracks;
        expect(width).toBe(tv ? 1920 : 1080);
        // Only shots of this film's own format, never a picture.
        expect(pictures.clips.map(({ id }) => id)).toEqual(
          Array.from({ length: scenes }, (_, i) => `${shot}${i}`),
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
  it('makes no film when a shot of its own format is missing', () => {
    const order = shoot(3);
    order.items = order.items.filter(({ id }) => id !== 'wideClip1');
    expect(() => filmRender(order, 'A & B', 'https://cdn.test', true)).toThrow(
      'Missing film shot',
    );
    expect(() => filmRender(order, 'A & B', 'https://cdn.test')).not.toThrow();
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
