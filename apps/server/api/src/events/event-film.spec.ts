import { filmQuote } from '@api/events/event-film-pricing';
import { type FilmWithItems, filmRender } from '@api/events/event-film-render';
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
    const scene = { imagePrompt: 'snow', narration: 'Snow fell.' };
    expect(storySchema(1).parse({ scenes: [scene] }).scenes).toEqual([scene]);
    expect(() => storySchema(2).parse({ scenes: [scene] })).toThrow();
    expect(() =>
      storySchema(1).parse({ scenes: [{ ...scene, narration: ' ' }] }),
    ).toThrow();
  });
  it('accepts a scene without movement, however the writer leaves it out', () => {
    const scene = { imagePrompt: 'snow', narration: 'Snow fell.' };
    for (const motionPrompt of ['', '  ', null, undefined]) {
      const [parsed] = storySchema(1).parse({
        scenes: [{ ...scene, motionPrompt }],
      }).scenes;
      expect(parsed.motionPrompt || null).toBeNull();
    }
    expect(() =>
      storySchema(1).parse({
        scenes: [{ ...scene, motionPrompt: 'a'.repeat(301) }],
      }),
    ).toThrow();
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
  it.each(FILM_TIERS)(
    'renders %s with complete narration, silent clips and a landscape copy',
    (tier) => {
      const { scenes, seconds } = CHRISTMAS_FILM.tiers[tier];
      const items = Array.from({ length: scenes }, (_, position) =>
        ['speech', 'still', ...(position % 3 === 2 ? ['clip'] : [])].map(
          (kind) => ({
            id: `${kind}${position}`,
            position,
            kind,
            storageKey: 'ingredients/videos/stored',
            durationMs: 3500,
          }),
        ),
      ).flat();
      const order = {
        ...film,
        answers: {
          pets: [{ name: 'Bruno', species: 'dog', appearance: 'brown' }],
        },
        tier,
        items: [
          ...items,
          {
            kind: 'music',
            storageKey: 'ingredients/musics/score',
            id: 'score',
          },
        ],
      } as unknown as FilmWithItems;
      for (const tv of [false, true]) {
        const { snapshot, assetManifest } = filmRender(
          order,
          'A & B',
          'https://cdn.test',
          tv,
        );
        expect(snapshot.settings.width).toBe(tv ? 1920 : 1080);
        expect(snapshot.totalDurationFrames).toBe(
          seconds * snapshot.settings.fps,
        );
        expect(snapshot.tracks[0].volume).toBe(0);
        expect(JSON.stringify(snapshot)).toContain('A · B · C · D · Bruno');
        expect(snapshot.tracks[1].clips).toHaveLength(scenes);
        expect(
          assetManifest.filter((item) => item.clipId.startsWith('clip')),
        ).toHaveLength(Math.floor(scenes / 3));
      }
    },
  );
  it('fills the TV film with the widescreen pictures and the phone film with the vertical ones', () => {
    const { scenes } = CHRISTMAS_FILM.tiers.classic;
    const items = Array.from({ length: scenes }, (_, position) =>
      ['speech', 'still', 'wide', ...(position % 3 === 2 ? ['clip'] : [])].map(
        (kind) => ({
          id: `${kind}${position}`,
          position,
          kind,
          storageKey: `ingredients/images/${kind}${position}`,
          durationMs: 3500,
        }),
      ),
    ).flat();
    const order = {
      ...film,
      tier: 'classic',
      items: [
        ...items,
        { kind: 'music', storageKey: 'ingredients/musics/score', id: 'score' },
      ],
    } as unknown as FilmWithItems;
    const pictures = (tv: boolean) =>
      filmRender(order, 'A & B', 'https://cdn.test', tv).snapshot.tracks[0]
        .clips;
    expect(pictures(true).map(({ id }) => id)).toEqual(
      Array.from({ length: scenes }, (_, i) => `wide${i}`),
    );
    expect(pictures(true).every((c) => c.stillMotion === 'cover')).toBe(true);
    expect(pictures(false).some(({ id }) => id.startsWith('wide'))).toBe(false);
    expect(pictures(false).some(({ id }) => id.startsWith('clip'))).toBe(true);

    // A scene that could not be redrawn holds its approved picture, uncropped.
    const undrawn = items.find(({ id }) => id === 'wide0');
    if (undrawn) undrawn.storageKey = 'ingredients/images/still0';
    expect(pictures(true)[0]).toMatchObject({
      id: 'still0',
      stillMotion: 'contain',
    });
    expect(pictures(true)[1].id).toBe('wide1');
  });
  it('credits an attribution-licensed score under the closing names', () => {
    const { scenes } = CHRISTMAS_FILM.tiers.classic;
    const items = Array.from({ length: scenes }, (_, position) =>
      ['speech', 'still'].map((kind) => ({
        id: `${kind}${position}`,
        position,
        kind,
        storageKey: 'ingredients/videos/stored',
        durationMs: 3500,
      })),
    ).flat();
    const order = {
      ...film,
      tier: 'classic',
      items: [
        ...items,
        { kind: 'music', storageKey: 'ingredients/musics/score', id: 'score' },
      ],
    } as unknown as FilmWithItems;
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
    const { scenes } = CHRISTMAS_FILM.tiers.classic;
    const items = Array.from({ length: scenes }, (_, position) =>
      ['speech', 'still'].map((kind) => ({
        id: `${kind}${position}`,
        position,
        kind,
        storageKey: 'ingredients/videos/stored',
        durationMs: 3500,
      })),
    ).flat();
    const { snapshot } = filmRender(
      {
        ...film,
        tier: 'classic',
        answers: {
          pets: [{ name: 'Bruno', species: 'dog', appearance: 'brown' }],
        },
        musicCredit: 'Music: Jul by Scott Buckley, CC BY 4.0',
        items: [
          ...items,
          {
            kind: 'music',
            storageKey: 'ingredients/musics/score',
            id: 'score',
          },
        ],
      } as unknown as FilmWithItems,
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
