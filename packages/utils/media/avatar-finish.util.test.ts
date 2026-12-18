import {
  EditorTrackType,
  FontFamily,
  IngredientFormat,
} from '@genfeedai/contracts';
import type {
  AvatarFinishInput,
  AvatarFinishProject,
  SpeechWord,
} from '@genfeedai/contracts/interfaces';
import { describe, expect, it } from 'vitest';
import {
  buildAvatarFinishProject,
  buildAvatarHookOptions,
} from './avatar-finish.util';

function speak(text: string, secondsPerWord = 0.4, from = 0): SpeechWord[] {
  return text.split(' ').map((word, index) => ({
    endSeconds: from + (index + 1) * secondsPerWord,
    startSeconds: from + index * secondsPerWord,
    text: word,
  }));
}

const VIDEO = {
  durationSeconds: 10,
  height: 1920,
  id: 'avatar-1',
  url: 'https://cdn.test/avatar-1.mp4',
  width: 1080,
};

function build(input: Partial<AvatarFinishInput>): AvatarFinishProject {
  return buildAvatarFinishProject({
    style: 'clean',
    video: VIDEO,
    words: speak('Building the product was the easy part.'),
    ...input,
  });
}

function clips(project: AvatarFinishProject, trackId: string) {
  return project.tracks.find(({ id }) => id === trackId)?.clips ?? [];
}

describe('buildAvatarFinishProject', () => {
  it('keeps the raw take as it is in the original style', () => {
    const project = build({ style: 'original' });

    expect(project.settings).toMatchObject({
      format: IngredientFormat.PORTRAIT,
      fps: 30,
      height: 1920,
      width: 1080,
    });
    expect(project.totalDurationFrames).toBe(300);
    expect(project.tracks).toHaveLength(1);
    expect(project.tracks[0]?.clips[0]).toMatchObject({
      durationFrames: 300,
      ingredientId: 'avatar-1',
      sourceEndFrame: 300,
    });
    expect(project.tracks[0]?.clips[0]).not.toHaveProperty('zoom');
  });

  it('times each caption and each of its words to the speech', () => {
    const [first, second] = clips(build({}), 'captions');

    expect(first?.textOverlay).toMatchObject({
      layout: 'caption',
      text: 'Building the product was',
      wordStartFrames: [0, 12, 24, 36],
    });
    expect(first).toMatchObject({ durationFrames: 48, startFrame: 0 });
    expect(second?.textOverlay?.text).toBe('the easy part.');
    expect(second).toMatchObject({ durationFrames: 36, startFrame: 48 });
  });

  it('starts a new caption after a sentence and after a pause', () => {
    const words = [
      ...speak('Ship it.'),
      ...speak('Then', 0.4, 0.8),
      ...speak('wait', 0.4, 3),
    ];
    const captions = clips(build({ words }), 'captions');

    expect(captions.map((clip) => clip.textOverlay?.text)).toEqual([
      'Ship it.',
      'Then',
      'wait',
    ]);
    // A long pause clears the caption; it does not hang until the next one.
    expect(captions[1]).toMatchObject({ durationFrames: 12, startFrame: 24 });
  });

  it('keeps every clip inside the video and never overlaps two', () => {
    const words = [
      { endSeconds: 0, startSeconds: 0, text: 'One' },
      { endSeconds: 0, startSeconds: 0, text: 'two' },
      { endSeconds: 12, startSeconds: 9.9, text: 'three' },
      { endSeconds: 13, startSeconds: 12.5, text: 'late' },
    ];
    for (const style of ['clean', 'punch'] as const) {
      const project = build({ style, words });
      const captions = clips(project, 'captions');
      expect(captions.length).toBeGreaterThan(0);
      let end = 0;
      for (const clip of captions) {
        expect(clip.startFrame).toBeGreaterThanOrEqual(end);
        expect(clip.durationFrames).toBeGreaterThan(0);
        end = clip.startFrame + clip.durationFrames;
      }
      expect(end).toBeLessThanOrEqual(project.totalDurationFrames);
    }
  });

  it.each([
    ['#2563EB', '#FFFFFF', '#111111', '#2563EB'],
    ['#000000', '#FFFFFF', '#737373', '#000000'],
    ['#FFE600', '#111111', '#FFFFFF', '#FFE600'],
    ['#FFFFFF', '#FFFFFF', '#737373', '#111111'],
    ['not a colour', '#FFFFFF', '#737373', '#111111'],
  ])(
    'keeps a %s spoken word readable',
    (primaryColor, background, text, highlight) => {
      const [caption] = clips(build({ brand: { primaryColor } }), 'captions');

      expect(caption?.textOverlay).toMatchObject({
        backgroundColor: background,
        color: text,
        highlightColor: highlight,
      });
    },
  );

  it('uses the caption font of the brand before its main font', () => {
    const font = (brand: AvatarFinishInput['brand']) =>
      clips(build({ brand }), 'captions')[0]?.textOverlay?.fontFamily;

    expect(
      font({
        fontFamily: 'ANTON',
        fontRoles: {
          caption: { fontFamily: FontFamily.POPPINS_BOLD, source: 'preset' },
        },
      }),
    ).toBe('Poppins');
    expect(font({ fontFamily: 'ANTON' })).toBe('Anton');
    expect(font({ fontFamily: 'unknown' })).toBe('Montserrat');
    expect(font(undefined)).toBe('Montserrat');
  });

  it('shows one bare uppercase word at a time in the punch style', () => {
    const project = build({
      brand: { fontFamily: FontFamily.MONTSERRAT_BLACK },
      style: 'punch',
      words: speak('Nobody cares — about internationalization!'),
    });
    const overlays = clips(project, 'captions').map((clip) => clip.textOverlay);

    expect(overlays.map((overlay) => overlay?.text)).toEqual([
      'NOBODY',
      'CARES',
      'ABOUT',
      'INTERNATIONALIZATION',
    ]);
    expect(overlays[3]?.fontSize).toBeLessThan(overlays[0]?.fontSize ?? 0);
    expect(overlays[0]?.fontFamily).toBe('Anton');
    expect(clips(project, 'video')[0]?.zoom).toBe(1.25);
  });

  it('puts the hook on its own track, above the face, for four seconds', () => {
    const project = build({
      brand: { primaryColor: '#FFE600' },
      hook: 'Building the product was the easy part.',
      style: 'hook',
    });
    const [hook] = clips(project, 'hook');

    expect(project.tracks.map(({ type }) => type)).toEqual([
      EditorTrackType.VIDEO,
      EditorTrackType.TEXT,
      EditorTrackType.TEXT,
    ]);
    expect(hook).toMatchObject({ durationFrames: 120, startFrame: 0 });
    expect(hook?.textOverlay).toMatchObject({
      backgroundColor: '#FFE600',
      color: '#111111',
      layout: 'card',
      text: 'Building the product was the easy part.',
    });
    expect(hook?.textOverlay?.position.y).toBeLessThan(12);
    expect(clips(project, 'captions')).not.toHaveLength(0);
    expect(clips(build({ hook: ' ', style: 'hook' }), 'hook')).toHaveLength(0);
  });

  it('scales the text with the canvas', () => {
    const size = (width: number, height: number) =>
      clips(build({ video: { ...VIDEO, height, width } }), 'captions')[0]
        ?.textOverlay?.fontSize;

    expect(size(1080, 1920)).toBe(60);
    expect(size(1440, 2560)).toBe(80);
    expect(size(1920, 1080)).toBe(60);
  });
});

describe('buildAvatarHookOptions', () => {
  it('offers the short sentences of the script once each, in order', () => {
    expect(
      buildAvatarHookOptions(
        speak(
          'Stop. Building was the easy part. Nobody cares about it! Building was the easy part.',
        ),
      ),
    ).toEqual(['Building was the easy part.', 'Nobody cares about it!']);
  });

  it('falls back to the first words, and to nothing without speech', () => {
    expect(
      buildAvatarHookOptions(
        speak(
          'one two three four five six seven eight nine ten eleven twelve thirteen',
        ),
      ),
    ).toEqual(['one two three four five six seven eight']);
    expect(buildAvatarHookOptions([])).toEqual([]);
  });
});

it.each(['split', 'showcase'] as const)(
  'builds a complete muted %s cutaway track behind the presenter',
  (style) => {
    const project = build({
      style,
      shots: [
        { id: 'one', url: 'one.mp4', durationSeconds: 2 },
        { id: 'two', url: 'two.png' },
      ],
    });
    const shots = clips(project, 'b-roll');
    expect(
      shots.map((clip) => [clip.startFrame, clip.durationFrames, clip.volume]),
    ).toEqual([
      [0, 60, 0],
      [60, 120, 0],
      [180, 60, 0],
      [240, 60, 0],
    ]);
    expect(shots[1]?.mediaType).toBe('image');
    expect(shots[0]?.placement).toBe(style === 'split' ? 'top' : 'fill');
    expect(clips(project, 'video')[0]).toMatchObject({
      volume: 100,
      placement: style === 'split' ? 'bottom' : 'corner',
    });
    expect(clips(project, 'captions')[0]?.textOverlay?.position.y).toBe(
      style === 'split' ? 50 : 55,
    );
  },
);
