import { filmInputs, filmStyleKey } from '@api/events/event-film-catalog';
import type { FilmOrder } from '@api/events/event-film-media.service';
import {
  type FilmAction,
  runFilmWorkflow,
} from '@api/events/event-film-workflow';
import { describe, expect, it } from 'vitest';

describe('film style', () => {
  it('creates every Christmas film in the animated style', () => {
    for (const filmType of ['couple', 'two-adults', 'kids']) {
      expect(filmStyleKey('christmas', filmType)).toBe(
        'story-film-style-animated',
      );
    }
  });

  it('keeps rendering an existing film in the style it was created with', () => {
    const order = (styleKey: string) =>
      ({
        slug: 'christmas',
        locale: 'en',
        film: {
          names: ['Noa'],
          filmType: 'kids',
          styleKey,
          recipient: 'kids',
          tier: 'classic',
          answers: { answers: [], descriptions: ['red hair'] },
        },
      }) as unknown as FilmOrder;
    expect(filmInputs(order('story-film-style-paper-cut')).art.style).toContain(
      'fairy-tale book illustration',
    );
    expect(filmInputs(order('story-film-style-animated')).art.style).toContain(
      '3D-animated',
    );
  });
});

describe('film cast', () => {
  it('gives the script writer the looks the buyer described', () => {
    const { answersJson } = filmInputs({
      slug: 'valentines-day',
      locale: 'en',
      film: {
        names: ['Anna', 'Tom'],
        filmType: 'couple',
        styleKey: 'story-film-style-valentines',
        recipient: 'partner',
        tier: 'classic',
        answers: {
          answers: ['partner'],
          descriptions: ['long brown hair', 'black hair'],
        },
      },
    } as unknown as FilmOrder);
    expect(JSON.parse(answersJson).looks).toEqual([
      'long brown hair',
      'black hair',
    ]);
  });
});

describe('test orders', () => {
  const scenes = (amountCents: number, paidAt: Date | null) =>
    filmInputs({
      slug: 'valentines-day',
      locale: 'en',
      amountCents,
      paidAt,
      film: {
        names: ['Anna', 'Tom'],
        filmType: 'couple',
        styleKey: 'story-film-style-valentines',
        recipient: 'partner',
        tier: 'classic',
        answers: { answers: ['partner'] },
      },
    } as unknown as FilmOrder).sceneCount;

  it('films one scene of an order that was paid with a full discount', () => {
    expect(scenes(0, new Date())).toBe(1);
  });

  it('films every scene of an order somebody paid for, and of an unpaid one', () => {
    expect(scenes(3999, new Date())).toBe(12);
    expect(scenes(0, null)).toBe(12);
  });
});

describe('pinned story workflows', () => {
  it.each(['en', 'de', 'fr', 'es'])(
    'renders the %s graph through the review gate, including all child flows',
    async (locale) => {
      const order = {
        slug: 'christmas',
        locale,
        film: {
          names: ['Noa', 'Mia'],
          filmType: 'couple',
          styleKey: 'story-film-style-watercolor',
          recipient: 'partner',
          tier: 'classic',
          answers: {
            answers: ['partner'],
            descriptions: ['red hair', 'blue eyes'],
          },
        },
      } as unknown as FilmOrder;
      const base = filmInputs(order);
      const scenes = Array.from({ length: base.sceneCount }, (_, i) => ({
        imagePrompt: `snow ${i}`,
        narration: `line ${i}`,
        motionPrompt: `falling snow ${i}`,
        imageUrl: `still-${i}`,
      }));
      const scriptJson = JSON.stringify({ scenes });
      const execute: FilmAction = async ({
        action,
        input,
        position,
        workflowKey,
      }) => {
        switch (action) {
          case 'llm':
            expect(input.prompt).toContain(locale);
            return {
              model: input.model,
              content: 'words',
              text: workflowKey === 'story-film-script' ? scriptJson : 'words',
            };
          case 'imageGen':
            if (workflowKey === 'story-film-widescreen') {
              expect(input.prompt).toContain(`snow ${position}`);
              expect(input.prompt).toContain(base.art.style);
              expect(input.brandId).toBe('event');
              return {
                id: 'image',
                provider: 'replicate',
                model: input.model,
                status: 'completed',
                imageUrl: `wide-${position}`,
              };
            }
            expect(input.prompt).toContain('red hair');
            expect(input.prompt).toContain(base.art.style);
            expect(input.brandId).toBe('event');
            return {
              id: 'image',
              provider: 'replicate',
              model: input.model,
              status: 'completed',
              imageUrl: `still-${position}`,
            };
          case 'story.poster-overlay':
            expect(input.title).toContain('Noa');
            expect(input.imageUrl).toBe('still-0');
            return { posterUrl: 'poster' };
          case 'videoGen':
            expect(input.prompt).toContain(`falling snow ${position}`);
            expect(input.duration).toBe(7);
            expect([input.image, input.aspectRatio]).toEqual(
              workflowKey === 'story-film-widescreen'
                ? [`wide-${position}`, '16:9']
                : [`still-${position}`, '9:16'],
            );
            return {
              id: 'movie',
              provider: 'replicate',
              model: input.model,
              status: 'completed',
              videoUrl: `${input.image}-shot`,
            };
          case 'musicSource':
            return { sourceType: 'upload', musicUrl: input.uploadUrl };
          case 'textToSpeech':
            expect(input.voiceId).toBe(base.voice.voiceId);
            expect(typeof input.text).toBe('string');
            return {
              id: 'voice',
              status: 'completed',
              audioUrl: `speech-${position}`,
              duration: 5,
            };
          case 'story.compose-film':
            for (const [shots, frame] of [
              [input.clips, 'still'],
              [input.wideClips, 'wide'],
            ])
              expect(shots).toEqual(
                scenes.map((_, i) =>
                  expect.objectContaining({
                    result: { videoUrl: `${frame}-${i}-shot` },
                  }),
                ),
              );
            expect(input).not.toHaveProperty('scenes');
            expect(input.narration).toHaveLength(13);
            expect(input.musicUrl).toBe('music');
            return { videoUrl: 'movie', tvVideoUrl: 'tv' };
          case 'story.picture-book':
            expect(input.scenes).toEqual(scenes);
            return { pdfUrl: 'book' };
          case 'story.radio-mix':
            expect(input.narrationUrl).toBe('speech-0');
            return { audioUrl: 'radio' };
          case 'story.generate-song':
            expect(input.lyrics).toBe('words');
            return { songUrl: 'song' };
          default:
            throw new Error(action);
        }
      };
      const run = (key: string) =>
        runFilmWorkflow(
          `story-${key}`,
          {
            ...base,
            scriptJson,
            scenes,
            lines: [...scenes.map((s) => s.narration), 'Dear Mia'],
            musicUrl: 'music',
            songUrl: 'song',
            printable: 0,
          },
          'order',
          execute,
        );
      expect(await run('film-poster')).toMatchObject({ posterUrl: 'poster' });
      expect(await run('film-script')).toMatchObject({ scriptJson });
      expect(await run('film-scenes')).toMatchObject({
        reviewGate: 'review',
        scriptJson,
        illustrations: expect.arrayContaining([
          expect.objectContaining({
            index: 11,
            result: { imageUrl: 'still-11' },
          }),
        ]),
      });
      expect(await run('film-render')).toMatchObject({
        videoUrl: 'movie',
        tvVideoUrl: 'tv',
      });
      expect(await run('picture-book')).toMatchObject({ pdfUrl: 'book' });
      expect(await run('radio-play')).toMatchObject({ audioUrl: 'radio' });
      expect(await run('credits-song')).toMatchObject({ songUrl: 'song' });
    },
  );
});
