import type {
  IEditorClip,
  IEditorEffect,
  IEditorRenderStyle,
  IEditorTextOverlay,
  IEditorTextOverlaySegment,
  IEditorTextOverlayStyle,
  IEditorTransition,
} from '@genfeedai/contracts/interfaces';

const CSS_FILTER_BUILDERS: Partial<
  Record<IEditorEffect['type'], (intensity: number) => string>
> = {
  blur: (intensity) => `blur(${(intensity / 100) * 20}px)`,
  brightness: (intensity) => `brightness(${(intensity / 50) * 100}%)`,
  contrast: (intensity) => `contrast(${(intensity / 50) * 100}%)`,
  grayscale: (intensity) => `grayscale(${intensity}%)`,
  saturation: (intensity) => `saturate(${(intensity / 50) * 100}%)`,
  sepia: (intensity) => `sepia(${intensity}%)`,
};

function clamp(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function transitionProgress(
  frame: number,
  transition: IEditorTransition | undefined,
  direction: 'in' | 'out',
  durationInFrames: number,
): number {
  if (!transition || transition.type === 'none' || transition.duration === 0) {
    return direction === 'in' ? 1 : 0;
  }

  if (direction === 'in') {
    return clamp(frame / transition.duration);
  }

  return clamp(
    (frame - (durationInFrames - transition.duration)) / transition.duration,
  );
}

export function buildEditorCssFilter(effects: IEditorEffect[]): string {
  const filters = effects.flatMap((effect) => {
    const builder = CSS_FILTER_BUILDERS[effect.type];
    return builder ? [builder(effect.intensity)] : [];
  });

  return filters.length === 0 ? 'none' : filters.join(' ');
}

const placements = {
  top: { height: '50%' },
  bottom: { top: '50%', height: '50%' },
  corner: {
    left: '61%',
    top: '64%',
    width: '34%',
    height: '30%',
    borderRadius: '8%',
  },
  fill: {},
};

export function buildEditorRenderStyle(
  frame: number,
  clip: IEditorClip,
): IEditorRenderStyle {
  const transitions = [
    {
      direction: 'in' as const,
      progress: transitionProgress(
        frame,
        clip.transitionIn,
        'in',
        clip.durationFrames,
      ),
      transition: clip.transitionIn,
    },
    {
      direction: 'out' as const,
      progress: transitionProgress(
        frame,
        clip.transitionOut,
        'out',
        clip.durationFrames,
      ),
      transition: clip.transitionOut,
    },
  ];
  let opacity = 1;
  let wipeLeft = 0;
  let wipeRight = 0;
  const transforms: string[] = [];

  for (const { direction, progress, transition } of transitions) {
    if (!transition || transition.type === 'none') {
      continue;
    }

    const visibleProgress = direction === 'in' ? progress : 1 - progress;
    if (transition.type === 'fade' || transition.type === 'dissolve') {
      opacity = Math.min(opacity, visibleProgress);
    } else if (transition.type === 'slide') {
      const offset =
        direction === 'in' ? (1 - progress) * 100 : -progress * 100;
      transforms.push(`translateX(${offset}%)`);
    } else if (transition.type === 'wipe') {
      if (direction === 'in') {
        wipeRight = Math.max(wipeRight, (1 - progress) * 100);
      } else {
        wipeLeft = Math.max(wipeLeft, progress * 100);
      }
    }
  }

  if (clip.zoom !== undefined && clip.zoom !== 1) {
    transforms.push(`scale(${clip.zoom})`);
  }

  return {
    ...(clip.placement
      ? { ...placements[clip.placement], overflow: 'hidden' as const }
      : {}),
    filter: buildEditorCssFilter(clip.effects),
    ...(opacity < 1 ? { opacity } : {}),
    ...(transforms.length > 0 ? { transform: transforms.join(' ') } : {}),
    ...(wipeLeft > 0 || wipeRight > 0
      ? { clipPath: `inset(0 ${wipeRight}% 0 ${wipeLeft}%)` }
      : {}),
  };
}

/** How far a still pushes in over its clip: 1 at the first frame. */
export const EDITOR_STILL_PUSH_IN = 0.08;

/** Scale of a still at `frame` of a clip `durationFrames` long (Ken Burns). */
export function editorStillScale(
  frame: number,
  durationFrames: number,
): number {
  const progress = durationFrames > 1 ? clamp(frame / (durationFrames - 1)) : 0;
  return 1 + EDITOR_STILL_PUSH_IN * progress;
}

const TEXT_SHADOW = '2px 2px 4px rgba(0,0,0,0.5)';
/** A large title without a box has to stay readable over a bright shot. */
const TITLE_SHADOW =
  '0 2px 5px rgba(0,0,0,0.85), 0 0 28px rgba(0,0,0,0.8), 0 0 70px rgba(0,0,0,0.6)';

/** The box a text overlay is drawn in. */
export function buildEditorTextOverlayStyle(
  overlay: IEditorTextOverlay,
): IEditorTextOverlayStyle {
  const isCaption = overlay.layout === 'caption';
  const padding = overlay.padding ?? 8;
  const bareShadow =
    overlay.layout === 'card' && !overlay.backgroundColor
      ? TITLE_SHADOW
      : TEXT_SHADOW;

  return {
    backgroundColor: overlay.backgroundColor,
    borderRadius: overlay.borderRadius,
    color: overlay.color,
    fontFamily: overlay.fontFamily ?? 'Arial',
    fontSize: overlay.fontSize,
    fontWeight: overlay.fontWeight ?? 700,
    left: `${overlay.position.x}%`,
    // A caption pill is wider than it is tall.
    padding: isCaption ? `${padding}px ${padding * 2}px` : padding,
    position: 'absolute',
    // Dark text on a pill smears under a shadow; bare text needs one.
    textShadow: isCaption && overlay.backgroundColor ? undefined : bareShadow,
    top: `${overlay.position.y}%`,
    transform: 'translate(-50%, -50%)',
    whiteSpace: 'pre-wrap',
    ...(overlay.layout === 'card'
      ? {
          lineHeight: 1.28,
          overflowWrap: 'anywhere',
          textAlign: 'center',
          whiteSpace: 'normal',
          width: '82%',
        }
      : {}),
    ...(isCaption
      ? {
          lineHeight: 1.2,
          maxWidth: '88%',
          overflowWrap: 'anywhere',
          textAlign: 'center',
          width: 'max-content',
        }
      : {}),
  };
}

/**
 * The overlay text at `frame` of its clip, split around the word being spoken.
 * A word stays lit until the next one starts, so pauses do not flicker.
 */
export function editorTextOverlaySegments(
  overlay: IEditorTextOverlay,
  frame: number,
): IEditorTextOverlaySegment[] {
  const { highlightColor, text, wordStartFrames } = overlay;
  const words = [...text.matchAll(/\S+/gu)];
  if (
    !highlightColor ||
    !wordStartFrames ||
    wordStartFrames.length !== words.length
  ) {
    return [{ text }];
  }

  const active =
    words[wordStartFrames.filter((start) => start <= frame).length - 1];
  if (!active) {
    return [{ text }];
  }

  const end = active.index + active[0].length;
  return [
    { text: text.slice(0, active.index) },
    { color: highlightColor, text: active[0] },
    { text: text.slice(end) },
  ].filter((segment) => segment.text.length > 0);
}
