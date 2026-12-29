import { EditorEffectType, EditorTransitionType } from '@genfeedai/contracts';
import type {
  IEditorClip,
  IEditorTextOverlay,
} from '@genfeedai/contracts/interfaces';
import {
  buildEditorCssFilter,
  buildEditorRenderStyle,
  buildEditorTextOverlayStyle,
  EDITOR_STILL_PUSH_IN,
  editorStillScale,
  editorTextOverlaySegments,
} from '@utils/media/editor-render-style.util';

function makeClip(overrides: Partial<IEditorClip> = {}): IEditorClip {
  return {
    durationFrames: 100,
    effects: [],
    id: 'clip-1',
    ingredientId: 'ingredient-1',
    ingredientUrl: 'https://cdn.example.com/videos/ingredient-1',
    sourceEndFrame: 100,
    sourceStartFrame: 0,
    startFrame: 0,
    ...overrides,
  };
}

describe('editor render styles', () => {
  it('uses one effect mapping for preview and export', () => {
    expect(
      buildEditorCssFilter([
        { intensity: 50, type: EditorEffectType.BRIGHTNESS },
        { intensity: 25, type: EditorEffectType.SEPIA },
      ]),
    ).toBe('brightness(100%) sepia(25%)');
  });

  it('composes overlapping entry and exit transitions at the same frame', () => {
    expect(
      buildEditorRenderStyle(
        50,
        makeClip({
          transitionIn: { duration: 80, type: EditorTransitionType.SLIDE },
          transitionOut: { duration: 80, type: EditorTransitionType.WIPE },
        }),
      ),
    ).toMatchObject({
      clipPath: 'inset(0 0% 0 37.5%)',
      transform: 'translateX(37.5%)',
    });
  });

  it('pushes a still in from full frame to its last frame', () => {
    expect(editorStillScale(0, 90)).toBe(1);
    expect(editorStillScale(89, 90)).toBeCloseTo(1 + EDITOR_STILL_PUSH_IN);
    expect(editorStillScale(0, 1)).toBe(1);
  });

  it('zooms a clip in without moving its slide', () => {
    expect(
      buildEditorRenderStyle(
        40,
        makeClip({
          transitionIn: { duration: 80, type: EditorTransitionType.SLIDE },
          zoom: 1.25,
        }),
      ).transform,
    ).toBe('translateX(50%) scale(1.25)');
    expect(
      buildEditorRenderStyle(40, makeClip({ zoom: 1 })),
    ).not.toHaveProperty('transform');
  });
});

describe('editor text overlays', () => {
  const caption: IEditorTextOverlay = {
    color: '#111111',
    fontSize: 64,
    highlightColor: '#7c3aed',
    layout: 'caption',
    position: { x: 50, y: 83 },
    text: 'Getting people\nto care',
    wordStartFrames: [3, 10, 20, 24],
  };
  const spokenAt = (frame: number, overlay = caption) =>
    editorTextOverlaySegments(overlay, frame).find(({ color }) => color)?.text;

  it('lights the word being spoken and keeps it lit until the next', () => {
    expect(spokenAt(0)).toBeUndefined();
    expect(spokenAt(3)).toBe('Getting');
    expect(spokenAt(19)).toBe('people');
    expect(spokenAt(20)).toBe('to');
    expect(spokenAt(500)).toBe('care');
  });

  it('never drops or reorders text around the spoken word', () => {
    for (const frame of [0, 3, 10, 20, 24]) {
      expect(
        editorTextOverlaySegments(caption, frame)
          .map(({ text }) => text)
          .join(''),
      ).toBe(caption.text);
    }
  });

  it('turns the highlight off once the words no longer match the timing', () => {
    expect(spokenAt(10, { ...caption, text: 'Getting people' })).toBe(
      undefined,
    );
  });

  it('shadows bare text but not dark text on a pill', () => {
    expect(buildEditorTextOverlayStyle(caption).textShadow).toBeDefined();
    expect(
      buildEditorTextOverlayStyle({ ...caption, backgroundColor: '#ffffff' })
        .textShadow,
    ).toBeUndefined();
  });

  it('gives a title without a box a deeper shadow than a boxed card', () => {
    const { backgroundColor: _, ...bare } = {
      ...caption,
      layout: 'card' as const,
    };
    const title = buildEditorTextOverlayStyle(bare).textShadow;
    const boxed = buildEditorTextOverlayStyle({
      ...bare,
      backgroundColor: '#161429',
    }).textShadow;
    expect(title).toBeDefined();
    expect(title).not.toBe(boxed);
  });
});
